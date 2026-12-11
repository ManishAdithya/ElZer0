package io.github.manishadithya.redis.integration;

import org.junit.jupiter.api.Test;
import redis.clients.jedis.exceptions.JedisDataException;
import redis.clients.jedis.params.SetParams;

import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.function.Executable;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class DataTypesIT extends ServerTestBase {

    private static final String WRONGTYPE = "WRONGTYPE Operation against a key holding the wrong kind of value";

    // ------------------------------------------------------------------ lists

    @Test
    void pushPopAndLength() {
        assertEquals(3, jedis.rpush("l", "a", "b", "c"));
        assertEquals(5, jedis.lpush("l", "y", "z")); // z y a b c
        assertEquals(List.of("z", "y", "a", "b", "c"), jedis.lrange("l", 0, -1));
        assertEquals("z", jedis.lpop("l"));
        assertEquals("c", jedis.rpop("l"));
        assertEquals(3, jedis.llen("l"));
        assertEquals(List.of("y", "a"), jedis.lpop("l", 2));
        assertEquals(List.of("b"), jedis.rpop("l", 5));
        assertFalse(jedis.exists("l"), "empty list is deleted");
        assertNull(jedis.lpop("l"));
        assertNull(jedis.lpop("l", 2));
        assertEquals(0, jedis.llen("l"));
    }

    @Test
    void lrangeIndexes() {
        jedis.rpush("l", "0", "1", "2", "3", "4", "5");
        assertEquals(List.of("1", "2", "3"), jedis.lrange("l", 1, 3));
        assertEquals(List.of("4", "5"), jedis.lrange("l", -2, -1));
        assertEquals(List.of("0", "1", "2", "3", "4", "5"), jedis.lrange("l", -100, 100));
        assertEquals(List.of(), jedis.lrange("l", 4, 2));
        assertEquals(List.of(), jedis.lrange("l", 10, 20));
        assertEquals(List.of("5"), jedis.lrange("l", 5, 5));
        assertEquals(List.of("3", "4"), jedis.lrange("l", 3, -2));
        assertEquals(List.of(), jedis.lrange("missing", 0, -1));
    }

    // ------------------------------------------------------------------ hashes

    @Test
    void hashOperations() {
        assertEquals(2, jedis.hset("h", Map.of("f1", "v1", "f2", "v2")));
        assertEquals(0, jedis.hset("h", "f1", "updated"));
        assertEquals("updated", jedis.hget("h", "f1"));
        assertNull(jedis.hget("h", "nope"));
        assertNull(jedis.hget("missing", "f1"));
        assertEquals(Map.of("f1", "updated", "f2", "v2"), jedis.hgetAll("h"));
        assertTrue(jedis.hexists("h", "f2"));
        assertFalse(jedis.hexists("h", "f3"));
        assertEquals(2, jedis.hlen("h"));
        assertEquals(1, jedis.hdel("h", "f1", "nope"));
        assertEquals(1, jedis.hdel("h", "f2"));
        assertFalse(jedis.exists("h"), "empty hash is deleted");
        assertEquals(Map.of(), jedis.hgetAll("h"));
    }

    // ------------------------------------------------------------------ sets

    @Test
    void setOperations() {
        assertEquals(3, jedis.sadd("s", "a", "b", "c", "a"));
        assertEquals(0, jedis.sadd("s", "a"));
        assertEquals(Set.of("a", "b", "c"), jedis.smembers("s"));
        assertTrue(jedis.sismember("s", "b"));
        assertFalse(jedis.sismember("s", "z"));
        assertEquals(3, jedis.scard("s"));
        assertEquals(2, jedis.srem("s", "a", "b", "zz"));
        assertEquals(1, jedis.srem("s", "c"));
        assertFalse(jedis.exists("s"), "empty set is deleted");
        assertEquals(0, jedis.scard("s"));
        assertEquals(Set.of(), jedis.smembers("s"));
    }

    // ------------------------------------------------------------------ TYPE / WRONGTYPE

    @Test
    void typeReportsEachType() {
        jedis.set("str", "v");
        jedis.rpush("list", "v");
        jedis.hset("hash", "f", "v");
        jedis.sadd("set", "v");
        assertEquals("string", jedis.type("str"));
        assertEquals("list", jedis.type("list"));
        assertEquals("hash", jedis.type("hash"));
        assertEquals("set", jedis.type("set"));
        assertEquals("none", jedis.type("missing"));
    }

    @Test
    void wrongTypeErrorsMatchRedis() {
        jedis.set("str", "v");
        jedis.rpush("list", "v");
        jedis.hset("hash", "f", "v");
        jedis.sadd("set", "v");

        assertWrongType(() -> jedis.lpush("str", "x"));
        assertWrongType(() -> jedis.lrange("hash", 0, -1));
        assertWrongType(() -> jedis.llen("set"));
        assertWrongType(() -> jedis.hset("list", "f", "v"));
        assertWrongType(() -> jedis.hget("str", "f"));
        assertWrongType(() -> jedis.sadd("hash", "m"));
        assertWrongType(() -> jedis.smembers("list"));
        assertWrongType(() -> jedis.get("list"));
        assertWrongType(() -> jedis.incr("set"));

        // Errors don't modify anything...
        assertEquals("string", jedis.type("str"));
        // ...SET overwrites any type, and MGET treats non-strings as nil.
        assertEquals(java.util.Arrays.asList("v", null), jedis.mget("str", "list"));
        jedis.set("list", "now a string", SetParams.setParams());
        assertEquals("string", jedis.type("list"));
    }

    private static void assertWrongType(Executable e) {
        JedisDataException ex = assertThrows(JedisDataException.class, e);
        assertEquals(WRONGTYPE, ex.getMessage());
    }

    @Test
    void expiryWorksOnAllTypes() throws InterruptedException {
        jedis.rpush("l", "a");
        jedis.hset("h", "f", "v");
        jedis.sadd("s", "m");
        jedis.pexpire("l", 50);
        jedis.pexpire("h", 50);
        jedis.pexpire("s", 50);
        jedis.rpush("l", "b"); // pushing keeps the TTL
        assertTrue(jedis.pttl("l") > 0);
        Thread.sleep(100);
        assertEquals(0, jedis.exists("l", "h", "s"));
    }

    @Test
    void arityAndArgumentErrors() {
        JedisDataException e = assertThrows(JedisDataException.class,
                () -> jedis.sendCommand(() -> "HSET".getBytes(), "h", "f1", "v1", "f2"));
        assertEquals("ERR wrong number of arguments for 'hset' command", e.getMessage());
        e = assertThrows(JedisDataException.class, () -> jedis.sendCommand(() -> "LPOP".getBytes(), "l", "-1"));
        assertEquals("ERR value is out of range, must be positive", e.getMessage());
    }
}
