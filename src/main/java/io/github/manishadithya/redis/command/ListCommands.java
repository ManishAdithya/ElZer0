package io.github.manishadithya.redis.command;

import io.github.manishadithya.redis.RedisException;
import io.github.manishadithya.redis.server.Client;
import io.github.manishadithya.redis.store.ByteString;
import io.github.manishadithya.redis.store.Database;
import io.github.manishadithya.redis.store.RedisList;

import java.util.Iterator;

import static io.github.manishadithya.redis.command.CommandFlag.WRITE;
import static io.github.manishadithya.redis.command.StringCommands.key;

/** LPUSH, RPUSH, LPOP, RPOP, LRANGE, LLEN. */
final class ListCommands {

    private ListCommands() {
    }

    static void register(CommandRegistry r) {
        r.register("lpush", -3, (c, a) -> push(c, a, true), WRITE);
        r.register("rpush", -3, (c, a) -> push(c, a, false), WRITE);
        r.register("lpop", -2, (c, a) -> pop(c, a, true), WRITE);
        r.register("rpop", -2, (c, a) -> pop(c, a, false), WRITE);
        r.register("llen", 2, (c, a) -> {
            RedisList list = c.db().getList(key(a[1]));
            c.addInteger(list == null ? 0 : list.size());
        });
        r.register("lrange", 4, ListCommands::lrange);
        r.register("blpop", -3, (c, a) -> blockingPop(c, a, true), WRITE);
        r.register("brpop", -3, (c, a) -> blockingPop(c, a, false), WRITE);
    }

    /**
     * BLPOP key [key ...] timeout. If any of the lists has an element, behaves like LPOP on the
     * first non-empty one. Otherwise the client is parked (see BlockingManager) and no reply is
     * sent now: the reply comes later, when another client pushes or the timeout fires.
     */
    private static void blockingPop(Client c, byte[][] a, boolean left) {
        double timeoutSec = Args.parseDouble(a[a.length - 1], "ERR timeout is not a float or out of range");
        if (timeoutSec < 0) {
            throw new RedisException("ERR timeout is negative");
        }
        Database db = c.db();
        ByteString[] keys = new ByteString[a.length - 2];
        for (int i = 1; i < a.length - 1; i++) {
            keys[i - 1] = key(a[i]);
        }
        for (ByteString key : keys) {
            RedisList list = db.getList(key); // WRONGTYPE if it holds something else
            if (list != null && !list.isEmpty()) {
                byte[] element = left ? list.pollFirst() : list.pollLast();
                db.deleteIfEmpty(key, list);
                c.addArrayHeader(2);
                c.addBulk(key.bytes());
                c.addBulk(element);
                // Replaying "BLPOP" from the AOF could block forever; log what actually happened.
                c.propagateAs(new byte[][] {Args.bytes(left ? "LPOP" : "RPOP"), key.bytes()});
                return;
            }
        }
        c.suppressPropagation();
        if (c.isExecutingTransaction()) {
            // Blocking inside a transaction would stall it forever: behave like a timeout.
            c.addNullArray();
            return;
        }
        long deadline = timeoutSec == 0 ? 0 : db.now() + Math.max(1, (long) (timeoutSec * 1000));
        c.server().blocking().block(c, keys, deadline, left);
    }

    private static void push(Client c, byte[][] a, boolean left) {
        ByteString key = key(a[1]);
        RedisList list = c.db().getOrCreateList(key);
        for (int i = 2; i < a.length; i++) {
            if (left) {
                list.addFirst(a[i]); // LPUSH a b c leaves the list as c b a
            } else {
                list.addLast(a[i]);
            }
        }
        c.addInteger(list.size());
        // Wake up BLPOP/BRPOP waiters (served after this command completes).
        c.server().blocking().signalKeyAsReady(key);
    }

    /** LPOP key [count]: without count replies a bulk string, with count an array. */
    private static void pop(Client c, byte[][] a, boolean left) {
        if (a.length > 3) {
            throw new RedisException("ERR wrong number of arguments for '" + (left ? "lpop" : "rpop") + "' command");
        }
        boolean withCount = a.length == 3;
        long count = 1;
        if (withCount) {
            count = Args.parseLong(a[2]);
            if (count < 0) {
                throw new RedisException("ERR value is out of range, must be positive");
            }
        }
        Database db = c.db();
        ByteString key = key(a[1]);
        RedisList list = db.getList(key);
        if (list == null) {
            c.suppressPropagation();
            if (withCount) {
                c.addNullArray();
            } else {
                c.addNullBulk();
            }
            return;
        }
        if (!withCount) {
            c.addBulk(left ? list.pollFirst() : list.pollLast());
        } else {
            int n = (int) Math.min(count, list.size());
            c.addArrayHeader(n);
            for (int i = 0; i < n; i++) {
                c.addBulk(left ? list.pollFirst() : list.pollLast());
            }
        }
        db.deleteIfEmpty(key, list);
    }

    /** LRANGE key start stop, with Python-style negative indexes (-1 = last element). */
    private static void lrange(Client c, byte[][] a) {
        long start = Args.parseLong(a[2]);
        long stop = Args.parseLong(a[3]);
        RedisList list = c.db().getList(key(a[1]));
        if (list == null) {
            c.addArrayHeader(0);
            return;
        }
        int size = list.size();
        if (start < 0) {
            start = Math.max(0, start + size);
        }
        if (stop < 0) {
            stop += size;
        }
        if (stop >= size) {
            stop = size - 1;
        }
        if (start > stop || start >= size) {
            c.addArrayHeader(0);
            return;
        }
        int count = (int) (stop - start + 1);
        c.addArrayHeader(count);
        // Walk from whichever end is closer to the range.
        if (start <= size - 1 - stop) {
            Iterator<byte[]> it = list.iterator();
            for (long i = 0; i < start; i++) {
                it.next();
            }
            for (int i = 0; i < count; i++) {
                c.addBulk(it.next());
            }
        } else {
            byte[][] tmp = new byte[count][];
            Iterator<byte[]> it = list.descendingIterator();
            for (long i = size - 1; i > stop; i--) {
                it.next();
            }
            for (int i = count - 1; i >= 0; i--) {
                tmp[i] = it.next();
            }
            for (byte[] v : tmp) {
                c.addBulk(v);
            }
        }
    }
}
