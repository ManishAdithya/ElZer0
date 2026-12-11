package io.github.manishadithya.redis.command;

import io.github.manishadithya.redis.RedisException;
import io.github.manishadithya.redis.server.Client;
import io.github.manishadithya.redis.store.ByteString;
import io.github.manishadithya.redis.store.Database;

import java.util.List;

import static io.github.manishadithya.redis.command.CommandFlag.WRITE;
import static io.github.manishadithya.redis.command.StringCommands.key;

/** DEL, EXISTS, KEYS, FLUSHALL, DBSIZE and the TTL family. */
final class KeyCommands {

    private KeyCommands() {
    }

    static void register(CommandRegistry r) {
        r.register("del", -2, (c, a) -> {
            int deleted = 0;
            for (int i = 1; i < a.length; i++) {
                if (c.db().delete(key(a[i]))) {
                    deleted++;
                }
            }
            if (deleted == 0) {
                c.suppressPropagation();
            }
            c.addInteger(deleted);
        }, WRITE);

        r.register("exists", -2, (c, a) -> {
            int count = 0;
            for (int i = 1; i < a.length; i++) {
                if (c.db().exists(key(a[i]))) {
                    count++; // EXISTS k k counts k twice, like Redis
                }
            }
            c.addInteger(count);
        });

        r.register("keys", 2, (c, a) -> {
            List<ByteString> keys = c.db().keys(a[1]);
            c.addArrayHeader(keys.size());
            for (ByteString k : keys) {
                c.addBulk(k.bytes());
            }
        });

        r.register("type", 2, (c, a) -> c.addSimple(Database.typeName(c.db().get(key(a[1])))));

        r.register("dbsize", 1, (c, a) -> c.addInteger(c.db().size()));

        r.register("flushall", -1, (c, a) -> {
            if (a.length > 2 || (a.length == 2 && !Args.is(a[1], "SYNC") && !Args.is(a[1], "ASYNC"))) {
                throw RedisException.syntax();
            }
            c.db().clear();
            c.propagateAs(new byte[][] {Args.bytes("FLUSHALL")});
            c.addOk();
        }, WRITE);

        r.register("ttl", 2, (c, a) -> ttl(c, a, false));
        r.register("pttl", 2, (c, a) -> ttl(c, a, true));

        r.register("expire", -3, (c, a) -> expire(c, a, "EX", "expire"), WRITE);
        r.register("pexpire", -3, (c, a) -> expire(c, a, "PX", "pexpire"), WRITE);
        r.register("expireat", -3, (c, a) -> expire(c, a, "EXAT", "expireat"), WRITE);
        r.register("pexpireat", -3, (c, a) -> expire(c, a, "PXAT", "pexpireat"), WRITE);

        r.register("persist", 2, (c, a) -> {
            boolean removed = c.db().persist(key(a[1]));
            if (!removed) {
                c.suppressPropagation();
            }
            c.addInteger(removed ? 1 : 0);
        }, WRITE);
    }

    private static void ttl(Client c, byte[][] a, boolean millis) {
        Database db = c.db();
        ByteString key = key(a[1]);
        if (!db.exists(key)) {
            c.addInteger(-2);
            return;
        }
        long when = db.getExpireAt(key);
        if (when < 0) {
            c.addInteger(-1);
            return;
        }
        long remaining = Math.max(0, when - db.now());
        c.addInteger(millis ? remaining : (remaining + 500) / 1000);
    }

    /** EXPIRE key seconds [NX | XX | GT | LT] and its PEXPIRE / EXPIREAT / PEXPIREAT siblings. */
    private static void expire(Client c, byte[][] a, String unit, String name) {
        boolean nx = false;
        boolean xx = false;
        boolean gt = false;
        boolean lt = false;
        for (int i = 3; i < a.length; i++) {
            if (Args.is(a[i], "NX")) {
                nx = true;
            } else if (Args.is(a[i], "XX")) {
                xx = true;
            } else if (Args.is(a[i], "GT")) {
                gt = true;
            } else if (Args.is(a[i], "LT")) {
                lt = true;
            } else {
                throw new RedisException("ERR Unsupported option " + Args.str(a[i]));
            }
        }
        if (nx && (xx || gt || lt)) {
            throw new RedisException("ERR NX and XX, GT or LT options at the same time are not compatible");
        }
        if (gt && lt) {
            throw new RedisException("ERR GT and LT options at the same time are not compatible");
        }

        Database db = c.db();
        long value = Args.parseLong(a[2]);
        long now = db.now();
        long when;
        try {
            when = switch (unit) {
                case "EX" -> Math.addExact(now, Math.multiplyExact(value, 1000L));
                case "PX" -> Math.addExact(now, value);
                case "EXAT" -> Math.multiplyExact(value, 1000L);
                default -> value;
            };
        } catch (ArithmeticException e) {
            throw StringCommands.invalidExpire(name);
        }

        ByteString key = key(a[1]);
        if (!db.exists(key)) {
            c.suppressPropagation();
            c.addInteger(0);
            return;
        }
        long current = db.getExpireAt(key); // -1 = no TTL, which GT/LT treat as "infinite"
        boolean skip = (nx && current >= 0)
                || (xx && current < 0)
                || (gt && (current < 0 || when <= current))
                || (lt && current >= 0 && when >= current);
        if (skip) {
            c.suppressPropagation();
            c.addInteger(0);
            return;
        }
        db.setExpireAt(key, when);
        // Always log the absolute form so replaying the AOF later gives the same deadline.
        c.propagateAs(new byte[][] {Args.bytes("PEXPIREAT"), a[1], Args.fromLong(when)});
        c.addInteger(1);
    }
}
