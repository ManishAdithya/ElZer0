package io.github.manishadithya.redis.integration;

import org.junit.jupiter.api.Test;
import redis.clients.jedis.Jedis;
import redis.clients.jedis.exceptions.JedisDataException;

import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class BlockingIT extends ServerTestBase {

    /** Runs BLPOP on its own connection in a background thread. */
    private CompletableFuture<List<String>> blpopAsync(int timeoutSeconds, String... keys) {
        return CompletableFuture.supplyAsync(() -> {
            try (Jedis j = newJedis()) {
                return j.blpop(timeoutSeconds, keys);
            }
        });
    }

    private void awaitBlockedClients(int n) throws InterruptedException {
        long deadline = System.currentTimeMillis() + 5000;
        while (System.currentTimeMillis() < deadline) {
            if (jedis.info("clients").contains("blocked_clients:" + n + "\r\n")) {
                return;
            }
            Thread.sleep(5);
        }
        throw new AssertionError("expected " + n + " blocked clients: " + jedis.info("clients"));
    }

    @Test
    void returnsImmediatelyWhenListHasData() {
        jedis.rpush("q", "a", "b");
        assertEquals(List.of("q", "a"), jedis.blpop(1, "q"));
        assertEquals(List.of("q", "b"), jedis.brpop(1, "q"));
        assertFalse(jedis.exists("q"));
    }

    @Test
    void blocksUntilAnotherClientPushes() throws Exception {
        CompletableFuture<List<String>> waiter = blpopAsync(0, "q");
        awaitBlockedClients(1);
        assertFalse(waiter.isDone());

        assertEquals(1, jedis.lpush("q", "job-1"), "LPUSH reports the length before the waiter is served");
        assertEquals(List.of("q", "job-1"), waiter.get(5, TimeUnit.SECONDS));
        assertEquals(0, jedis.llen("q"), "the element was handed to the waiter");
        awaitBlockedClients(0);
    }

    @Test
    void timesOutWithNilReply() throws Exception {
        long start = System.nanoTime();
        Object reply = jedis.sendCommand(() -> "BLPOP".getBytes(), "empty", "0.2");
        long elapsedMs = (System.nanoTime() - start) / 1_000_000;
        assertNull(reply);
        assertTrue(elapsedMs >= 180 && elapsedMs < 2000, "elapsed " + elapsedMs);
        awaitBlockedClients(0);
    }

    @Test
    void waitersAreServedInFifoOrder() throws Exception {
        CompletableFuture<List<String>> first = blpopAsync(0, "q");
        awaitBlockedClients(1);
        CompletableFuture<List<String>> second = blpopAsync(0, "q");
        awaitBlockedClients(2);

        jedis.rpush("q", "A", "B", "C");
        assertEquals(List.of("q", "A"), first.get(5, TimeUnit.SECONDS));
        assertEquals(List.of("q", "B"), second.get(5, TimeUnit.SECONDS));
        assertEquals(List.of("C"), jedis.lrange("q", 0, -1), "leftover stays in the list");
    }

    @Test
    void blocksOnMultipleKeys() throws Exception {
        CompletableFuture<List<String>> waiter = blpopAsync(0, "a", "b", "c");
        awaitBlockedClients(1);
        jedis.rpush("b", "from-b");
        assertEquals(List.of("b", "from-b"), waiter.get(5, TimeUnit.SECONDS));
        jedis.rpush("a", "x"); // the client is no longer waiting on "a"
        assertEquals(1, jedis.llen("a"));
    }

    @Test
    void eventLoopKeepsServingOthersWhileAClientIsBlocked() throws Exception {
        CompletableFuture<List<String>> waiter = blpopAsync(0, "never");
        awaitBlockedClients(1);
        for (int i = 0; i < 100; i++) {
            assertEquals("PONG", jedis.ping());
        }
        jedis.rpush("never", "finally");
        assertEquals(List.of("never", "finally"), waiter.get(5, TimeUnit.SECONDS));
    }

    @Test
    void pipelinedCommandsAfterBlpopWaitTheirTurn() throws Exception {
        try (RawConnection conn = new RawConnection(server.port())) {
            conn.send("BLPOP q 0\r\nPING\r\n");
            awaitBlockedClients(1);
            assertEquals(0, conn.in.available(), "no reply while blocked, not even for PING");
            jedis.rpush("q", "v");
            String expected = "*2\r\n$1\r\nq\r\n$1\r\nv\r\n+PONG\r\n";
            assertEquals(expected, conn.expect(expected));
        }
    }

    @Test
    void disconnectedWaiterDoesNotSwallowElements() throws Exception {
        RawConnection conn = new RawConnection(server.port());
        conn.send("BLPOP q 0\r\n");
        awaitBlockedClients(1);
        conn.close();
        awaitBlockedClients(0);
        jedis.rpush("q", "kept");
        assertEquals(List.of("kept"), jedis.lrange("q", 0, -1));
    }

    @Test
    void errors() {
        jedis.set("str", "v");
        JedisDataException e = assertThrows(JedisDataException.class, () -> jedis.blpop(1, "str"));
        assertTrue(e.getMessage().startsWith("WRONGTYPE"));
        e = assertThrows(JedisDataException.class, () -> jedis.sendCommand(() -> "BLPOP".getBytes(), "q", "-1"));
        assertEquals("ERR timeout is negative", e.getMessage());
        e = assertThrows(JedisDataException.class, () -> jedis.sendCommand(() -> "BLPOP".getBytes(), "q", "abc"));
        assertEquals("ERR timeout is not a float or out of range", e.getMessage());
    }
}
