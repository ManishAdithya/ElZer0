package io.github.manishadithya.redis.server;

import io.github.manishadithya.redis.store.ByteString;
import io.github.manishadithya.redis.store.Database;
import io.github.manishadithya.redis.store.RedisList;
import io.github.manishadithya.redis.store.WrongTypeException;

import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.TreeSet;

/**
 * Clients blocked in BLPOP / BRPOP.
 *
 * <h2>How can a single thread "block"?</h2>
 * It can't, and it must not: if the event-loop thread waited for a list to get an element,
 * nobody could ever push one. So "blocked" is only a state of the <em>client</em>, not of a
 * thread. BLPOP on an empty list records the client in {@link #waiters} under each key it is
 * waiting for, sends no reply, and returns immediately. The event loop moves on to other clients.
 * While blocked, the client's further pipelined commands stay unparsed in its query buffer.
 *
 * <h2>Waking up</h2>
 * <ol>
 *   <li>LPUSH/RPUSH on a key that has waiters calls {@link #signalKeyAsReady}. It does not
 *       serve anyone yet: in the middle of a command (or a MULTI) the list may still change.</li>
 *   <li>After the whole top-level command finishes, the dispatcher calls {@link #handleReadyKeys}.
 *       For each ready key, waiters are served in FIFO order (whoever blocked first is served
 *       first) for as long as the list has elements. Each gets its [key, element] reply, and the
 *       pop is logged to the AOF as LPOP/RPOP so a replay produces the same state.</li>
 *   <li>A served client is unblocked: removed from every key it waited on, and queued so the
 *       event loop resumes executing whatever commands it had pipelined behind the BLPOP.</li>
 * </ol>
 *
 * <h2>Timeouts</h2>
 * Clients with a timeout are also kept in a {@link TreeSet} ordered by deadline. The event loop
 * sleeps in select() no longer than the earliest deadline, then expires overdue clients with a
 * null reply. Finding the earliest deadline is O(log n), with no scanning of all blocked clients.
 */
public final class BlockingManager {

    private static final byte[] LPOP = "LPOP".getBytes(StandardCharsets.US_ASCII);
    private static final byte[] RPOP = "RPOP".getBytes(StandardCharsets.US_ASCII);

    private final RedisServer server;
    private final Map<ByteString, ArrayDeque<Client>> waiters = new HashMap<>();
    private final TreeSet<Client> byDeadline = new TreeSet<>(
            Comparator.comparingLong((Client c) -> c.blockDeadline).thenComparingLong(c -> c.id));
    private ArrayList<ByteString> readyKeys = new ArrayList<>();
    private final HashSet<ByteString> readySet = new HashSet<>();
    private final ArrayDeque<Client> unblocked = new ArrayDeque<>();
    private int blockedClients;

    BlockingManager(RedisServer server) {
        this.server = server;
    }

    /**
     * Puts the client to sleep on {@code keys}.
     *
     * @param deadline absolute ms, or 0 to wait forever
     * @param left     true for BLPOP, false for BRPOP
     */
    public void block(Client c, ByteString[] keys, long deadline, boolean left) {
        c.blockedKeys = keys;
        c.blockDeadline = deadline;
        c.blockLeft = left;
        for (ByteString key : keys) {
            waiters.computeIfAbsent(key, k -> new ArrayDeque<>()).addLast(c);
        }
        if (deadline > 0) {
            byDeadline.add(c);
        }
        blockedClients++;
    }

    /** Called by LPUSH/RPUSH. Cheap when nobody is waiting (one hash lookup). */
    public void signalKeyAsReady(ByteString key) {
        if (waiters.containsKey(key) && readySet.add(key)) {
            readyKeys.add(key);
        }
    }

    /** Serves waiters of keys that received elements. Runs after each top-level command. */
    void handleReadyKeys() {
        while (!readyKeys.isEmpty()) {
            // Serving a key can't make new keys ready (it only pops), but swap anyway so the
            // loop is safe if that ever changes.
            ArrayList<ByteString> keys = readyKeys;
            readyKeys = new ArrayList<>();
            for (ByteString key : keys) {
                readySet.remove(key);
                serve(key);
            }
        }
    }

    private void serve(ByteString key) {
        ArrayDeque<Client> queue = waiters.get(key);
        Database db = server.db();
        while (queue != null && !queue.isEmpty()) {
            RedisList list;
            try {
                list = db.getList(key);
            } catch (WrongTypeException e) {
                return; // key was overwritten with another type: keep waiting
            }
            if (list == null || list.isEmpty()) {
                return;
            }
            Client c = queue.peekFirst();
            byte[] element = c.blockLeft ? list.pollFirst() : list.pollLast();
            db.deleteIfEmpty(key, list);
            c.addArrayHeader(2);
            c.addBulk(key.bytes());
            c.addBulk(element);
            server.propagate(new byte[][] {c.blockLeft ? LPOP : RPOP, key.bytes()});
            unblock(c);
            unblocked.addLast(c);
            queue = waiters.get(key); // unblock() may have removed the now-empty queue
        }
    }

    /** Replies nil to every client whose timeout has passed. */
    void expireTimeouts(long now) {
        while (!byDeadline.isEmpty() && byDeadline.first().blockDeadline <= now) {
            Client c = byDeadline.first();
            c.addNullArray();
            unblock(c);
            unblocked.addLast(c);
        }
    }

    /** Earliest deadline among blocked clients, or Long.MAX_VALUE. Bounds the select() timeout. */
    long nextDeadline() {
        return byDeadline.isEmpty() ? Long.MAX_VALUE : byDeadline.first().blockDeadline;
    }

    /** Next client whose pipelined input should be processed now that it's unblocked, or null. */
    Client pollUnblocked() {
        return unblocked.pollFirst();
    }

    /** Disconnect cleanup. */
    void removeClient(Client c) {
        if (c.blockedKeys != null) {
            unblock(c);
        }
    }

    private void unblock(Client c) {
        for (ByteString key : c.blockedKeys) {
            ArrayDeque<Client> q = waiters.get(key);
            if (q != null) {
                q.remove(c);
                if (q.isEmpty()) {
                    waiters.remove(key);
                }
            }
        }
        if (c.blockDeadline > 0) {
            byDeadline.remove(c); // must happen before blockDeadline changes: it's the sort key
        }
        c.blockedKeys = null;
        c.blockDeadline = 0;
        blockedClients--;
    }

    public int blockedClientCount() {
        return blockedClients;
    }
}
