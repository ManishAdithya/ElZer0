package io.github.manishadithya.redis.integration;

import org.junit.jupiter.api.Test;
import redis.clients.jedis.exceptions.JedisDataException;
import redis.clients.jedis.params.SetParams;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class StringsIT extends ServerTestBase {

    @Test
    void setAndGet() {
        assertEquals("OK", jedis.set("k", "v"));
        assertEquals("v", jedis.get("k"));
        assertNull(jedis.get("missing"));
        assertEquals("OK", jedis.set("k", "v2"));
        assertEquals("v2", jedis.get("k"));
        assertEquals(2, jedis.strlen("k"));
    }

    @Test
    void binarySafeValues() {
        byte[] key = {0, 1, 2, (byte) 0xff};
        byte[] value = {'\r', '\n', 0, (byte) 0x80};
        jedis.set(key, value);
        assertTrue(Arrays.equals(value, jedis.get(key)));
    }

    @Test
    void setNxAndXx() {
        assertEquals("OK", jedis.set("k", "1", SetParams.setParams().nx()));
        assertNull(jedis.set("k", "2", SetParams.setParams().nx()));
        assertEquals("1", jedis.get("k"));
        assertNull(jedis.set("other", "x", SetParams.setParams().xx()));
        assertFalse(jedis.exists("other"));
        assertEquals("OK", jedis.set("k", "3", SetParams.setParams().xx()));
        assertEquals("3", jedis.get("k"));
    }

    @Test
    void setWithExAndPx() {
        jedis.set("ex", "v", SetParams.setParams().ex(100));
        long ttl = jedis.ttl("ex");
        assertTrue(ttl > 98 && ttl <= 100, "ttl=" + ttl);
        jedis.set("px", "v", SetParams.setParams().px(5000));
        long pttl = jedis.pttl("px");
        assertTrue(pttl > 4000 && pttl <= 5000, "pttl=" + pttl);
        jedis.set("px", "v2"); // plain SET clears the TTL
        assertEquals(-1, jedis.ttl("px"));
    }

    @Test
    void setRejectsBadOptions() {
        JedisDataException e = assertThrows(JedisDataException.class,
                () -> jedis.set("k", "v", SetParams.setParams().ex(0)));
        assertEquals("ERR invalid expire time in 'set' command", e.getMessage());
        e = assertThrows(JedisDataException.class, () -> jedis.sendCommand(() -> "SET".getBytes(), "k", "v", "NX", "XX"));
        assertEquals("ERR syntax error", e.getMessage());
        e = assertThrows(JedisDataException.class, () -> jedis.sendCommand(() -> "SET".getBytes(), "k", "v", "EX", "abc"));
        assertEquals("ERR value is not an integer or out of range", e.getMessage());
    }

    @Test
    void keyExpiresAfterTtl() throws InterruptedException {
        jedis.set("k", "v", SetParams.setParams().px(100));
        assertEquals("v", jedis.get("k"));
        Thread.sleep(150);
        assertNull(jedis.get("k"));
        assertEquals(-2, jedis.ttl("k"));
    }

    @Test
    void activeExpiryRemovesKeysThatAreNeverRead() throws InterruptedException {
        for (int i = 0; i < 500; i++) {
            jedis.set("tmp:" + i, "v", SetParams.setParams().px(50));
        }
        jedis.set("keep", "v");
        assertEquals(501, jedis.dbSize());
        // No GETs: only the background cycle can remove them. DBSIZE doesn't trigger lazy expiry.
        long deadline = System.currentTimeMillis() + 3000;
        while (jedis.dbSize() > 1 && System.currentTimeMillis() < deadline) {
            Thread.sleep(50);
        }
        assertEquals(1, jedis.dbSize());
    }

    @Test
    void incrDecr() {
        assertEquals(1, jedis.incr("n"));
        assertEquals(11, jedis.incrBy("n", 10));
        assertEquals(10, jedis.decr("n"));
        assertEquals(-5, jedis.decrBy("n", 15));
        assertEquals("-5", jedis.get("n"));
    }

    @Test
    void incrErrors() {
        jedis.set("s", "abc");
        JedisDataException e = assertThrows(JedisDataException.class, () -> jedis.incr("s"));
        assertEquals("ERR value is not an integer or out of range", e.getMessage());
        jedis.set("max", String.valueOf(Long.MAX_VALUE));
        e = assertThrows(JedisDataException.class, () -> jedis.incr("max"));
        assertEquals("ERR increment or decrement would overflow", e.getMessage());
        jedis.set("spaces", " 1");
        assertThrows(JedisDataException.class, () -> jedis.incr("spaces"));
    }

    @Test
    void incrKeepsTtl() {
        jedis.set("n", "1", SetParams.setParams().ex(100));
        jedis.incr("n");
        assertTrue(jedis.ttl("n") > 0);
    }

    @Test
    void msetMget() {
        assertEquals("OK", jedis.mset("a", "1", "b", "2"));
        assertEquals(Arrays.asList("1", "2", null), jedis.mget("a", "b", "c"));
        JedisDataException e = assertThrows(JedisDataException.class,
                () -> jedis.sendCommand(() -> "MSET".getBytes(), "a", "1", "b"));
        assertEquals("ERR wrong number of arguments for 'mset' command", e.getMessage());
    }

    @Test
    void delAndExists() {
        jedis.mset("a", "1", "b", "2");
        assertEquals(2, jedis.exists("a", "b", "c"));
        assertEquals(2, jedis.del("a", "b", "c"));
        assertEquals(0, jedis.exists("a", "b"));
    }

    @Test
    void keysWithPatterns() {
        jedis.mset("user:1", "a", "user:2", "b", "order:1", "c");
        assertEquals(Set.of("user:1", "user:2"), new HashSet<>(jedis.keys("user:*")));
        assertEquals(Set.of("user:1", "user:2", "order:1"), jedis.keys("*"));
        assertEquals(Set.of("order:1"), jedis.keys("o?der:[0-9]"));
    }

    @Test
    void flushAll() {
        jedis.mset("a", "1", "b", "2");
        assertEquals("OK", jedis.flushAll());
        assertEquals(0, jedis.dbSize());
    }

    @Test
    void ttlFamily() {
        assertEquals(-2, jedis.ttl("missing"));
        jedis.set("k", "v");
        assertEquals(-1, jedis.ttl("k"));
        assertEquals(1, jedis.expire("k", 100));
        assertTrue(jedis.ttl("k") > 98);
        assertEquals(1, jedis.pexpire("k", 50_000));
        assertTrue(jedis.pttl("k") <= 50_000);
        assertEquals(1, jedis.persist("k"));
        assertEquals(0, jedis.persist("k"));
        assertEquals(-1, jedis.ttl("k"));
        assertEquals(0, jedis.expire("missing", 10));

        long inTenSeconds = System.currentTimeMillis() / 1000 + 10;
        assertEquals(1, jedis.expireAt("k", inTenSeconds));
        assertTrue(jedis.ttl("k") <= 10 && jedis.ttl("k") >= 8);
        assertEquals(1, jedis.pexpireAt("k", System.currentTimeMillis() - 1));
        assertFalse(jedis.exists("k"), "deadline in the past deletes the key");
    }

    @Test
    void expireOptions() {
        jedis.set("k", "v");
        assertEquals(0L, jedis.sendCommand(() -> "EXPIRE".getBytes(), "k", "100", "XX"), "XX needs an existing TTL");
        assertEquals(1L, jedis.sendCommand(() -> "EXPIRE".getBytes(), "k", "100", "NX"));
        assertEquals(0L, jedis.sendCommand(() -> "EXPIRE".getBytes(), "k", "50", "GT"));
        assertEquals(1L, jedis.sendCommand(() -> "EXPIRE".getBytes(), "k", "50", "LT"));
        assertTrue(jedis.ttl("k") <= 50);
    }
}
