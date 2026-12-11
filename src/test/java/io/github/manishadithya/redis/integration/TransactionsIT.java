package io.github.manishadithya.redis.integration;

import org.junit.jupiter.api.Test;
import redis.clients.jedis.Jedis;
import redis.clients.jedis.Transaction;
import redis.clients.jedis.exceptions.JedisDataException;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class TransactionsIT extends ServerTestBase {

    @Test
    void execRunsQueuedCommandsInOrder() {
        Transaction t = jedis.multi();
        t.set("k", "v");
        t.incr("n");
        t.incr("n");
        t.get("k");
        List<Object> results = t.exec();
        assertEquals(List.of("OK", 1L, 2L, "v"), results);
    }

    @Test
    void commandsAreQueuedNotExecuted() throws Exception {
        try (RawConnection conn = new RawConnection(server.port())) {
            conn.send("MULTI\r\nSET k v\r\nGET k\r\n");
            String queued = "+OK\r\n+QUEUED\r\n+QUEUED\r\n";
            assertEquals(queued, conn.expect(queued));
            assertNull(jedis.get("k"), "nothing runs before EXEC");
            conn.send("EXEC\r\n");
            String exec = "*2\r\n+OK\r\n$1\r\nv\r\n";
            assertEquals(exec, conn.expect(exec));
        }
    }

    @Test
    void discardDropsTheQueue() {
        Transaction t = jedis.multi();
        t.set("k", "v");
        assertEquals("OK", t.discard());
        assertFalse(jedis.exists("k"));
    }

    @Test
    void queueingErrorAbortsTheWholeTransaction() throws Exception {
        try (RawConnection conn = new RawConnection(server.port())) {
            conn.send("MULTI\r\nSET a 1\r\nNOSUCHCMD\r\nGET\r\nEXEC\r\n");
            String expected = "+OK\r\n+QUEUED\r\n"
                    + "-ERR unknown command 'NOSUCHCMD', with args beginning with: \r\n"
                    + "-ERR wrong number of arguments for 'get' command\r\n"
                    + "-EXECABORT Transaction discarded because of previous errors.\r\n";
            assertEquals(expected, conn.expect(expected));
        }
        assertFalse(jedis.exists("a"), "nothing from an aborted transaction is applied");
    }

    @Test
    void runtimeErrorsDoNotRollBack() {
        Transaction t = jedis.multi();
        t.set("str", "v");
        t.lpush("str", "x"); // WRONGTYPE at runtime
        t.set("after", "ok");
        List<Object> results = t.exec();
        assertEquals("OK", results.get(0));
        JedisDataException err = assertInstanceOf(JedisDataException.class, results.get(1));
        assertTrue(err.getMessage().startsWith("WRONGTYPE"));
        assertEquals("OK", results.get(2));
        assertEquals("ok", jedis.get("after"));
    }

    @Test
    void controlCommandErrors() {
        JedisDataException e = assertThrows(JedisDataException.class, () -> jedis.sendCommand(() -> "EXEC".getBytes()));
        assertEquals("ERR EXEC without MULTI", e.getMessage());
        e = assertThrows(JedisDataException.class, () -> jedis.sendCommand(() -> "DISCARD".getBytes()));
        assertEquals("ERR DISCARD without MULTI", e.getMessage());
    }

    @Test
    void nestedMultiIsAnErrorButTransactionSurvives() throws Exception {
        try (RawConnection conn = new RawConnection(server.port())) {
            conn.send("MULTI\r\nMULTI\r\nSET k v\r\nEXEC\r\n");
            String expected = "+OK\r\n-ERR MULTI calls can not be nested\r\n+QUEUED\r\n*1\r\n+OK\r\n";
            assertEquals(expected, conn.expect(expected));
        }
    }

    @Test
    void blpopInsideTransactionDoesNotBlock() {
        Transaction t = jedis.multi();
        t.blpop(0, "empty");
        t.set("k", "v");
        List<Object> results = t.exec();
        assertNull(results.get(0));
        assertEquals("OK", results.get(1));
    }

    @Test
    void transactionsAreIsolatedFromConcurrentClients() throws Exception {
        // Writers bump a and b in the same transaction; a reader checks they are never seen apart.
        AtomicBoolean stop = new AtomicBoolean();
        AtomicReference<String> violation = new AtomicReference<>();
        List<Thread> writers = new ArrayList<>();
        for (int w = 0; w < 4; w++) {
            Thread t = new Thread(() -> {
                try (Jedis j = newJedis()) {
                    for (int i = 0; i < 300; i++) {
                        Transaction tx = j.multi();
                        tx.incr("a");
                        tx.incr("b");
                        tx.exec();
                    }
                }
            });
            writers.add(t);
            t.start();
        }
        Thread reader = new Thread(() -> {
            try (Jedis j = newJedis()) {
                while (!stop.get()) {
                    Transaction tx = j.multi();
                    tx.get("a");
                    tx.get("b");
                    List<Object> r = tx.exec();
                    if (!java.util.Objects.equals(r.get(0), r.get(1))) {
                        violation.set(r.toString());
                    }
                }
            }
        });
        reader.start();
        for (Thread t : writers) {
            t.join();
        }
        stop.set(true);
        reader.join();
        assertNull(violation.get(), "saw a half-applied transaction: " + violation.get());
        assertEquals("1200", jedis.get("a"));
        assertEquals("1200", jedis.get("b"));
    }
}
