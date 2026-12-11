package io.github.manishadithya.redis.integration;

import io.github.manishadithya.redis.persistence.FsyncPolicy;
import io.github.manishadithya.redis.server.Log;
import io.github.manishadithya.redis.server.RedisServer;
import io.github.manishadithya.redis.server.ServerConfig;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import redis.clients.jedis.Jedis;
import redis.clients.jedis.params.SetParams;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Write data, stop the server, start a new one on the same AOF, check the data survived. */
class PersistenceIT {

    @TempDir
    Path dir;

    private RedisServer server;

    @BeforeAll
    static void quiet() {
        Log.setQuiet(true);
    }

    @AfterEach
    void stop() {
        if (server != null) {
            server.stop();
        }
    }

    private Jedis start(FsyncPolicy policy) throws IOException {
        if (server != null) {
            server.stop();
        }
        server = new RedisServer(new ServerConfig().port(0).bind("127.0.0.1")
                .appendOnly(true).appendFsync(policy).dir(dir.toString()));
        server.start();
        return new Jedis("127.0.0.1", server.port(), 5000);
    }

    private Path aofFile() {
        return dir.resolve("appendonly.aof");
    }

    @ParameterizedTest
    @EnumSource(FsyncPolicy.class)
    void dataSurvivesRestart(FsyncPolicy policy) throws IOException {
        try (Jedis j = start(policy)) {
            j.set("str", "hello");
            j.incrBy("counter", 41);
            j.incr("counter");
            j.rpush("list", "a", "b", "c");
            j.lpop("list");
            j.hset("hash", Map.of("f1", "v1", "f2", "v2"));
            j.hdel("hash", "f2");
            j.sadd("set", "x", "y", "z");
            j.srem("set", "y");
            j.set("ttl", "v", SetParams.setParams().ex(1000));
            j.set("gone", "v");
            j.del("gone");
        }
        try (Jedis j = start(policy)) {
            assertEquals("hello", j.get("str"));
            assertEquals("42", j.get("counter"));
            assertEquals(List.of("b", "c"), j.lrange("list", 0, -1));
            assertEquals(Map.of("f1", "v1"), j.hgetAll("hash"));
            assertEquals(Set.of("x", "z"), j.smembers("set"));
            long ttl = j.ttl("ttl");
            assertTrue(ttl > 990 && ttl <= 1000, "TTL is absolute, survives restart: " + ttl);
            assertFalse(j.exists("gone"));
            assertEquals(6, j.dbSize());
        }
    }

    @Test
    void ttlKeepsCountingWhileServerIsDown() throws Exception {
        try (Jedis j = start(FsyncPolicy.ALWAYS)) {
            j.set("short", "v", SetParams.setParams().px(300));
            j.expire("long", 100);
            j.set("long", "v");
            j.expire("long", 100);
        }
        server.stop();
        Thread.sleep(400);
        try (Jedis j = start(FsyncPolicy.ALWAYS)) {
            assertNull(j.get("short"), "expired while the server was down");
            assertEquals("v", j.get("long"));
        }
    }

    @Test
    void aofContainsAbsoluteExpiryNotRelative() throws IOException {
        try (Jedis j = start(FsyncPolicy.ALWAYS)) {
            j.set("k", "v", SetParams.setParams().ex(100));
            j.expire("k", 200);
        }
        server.stop();
        String content = Files.readString(aofFile(), StandardCharsets.UTF_8);
        assertTrue(content.contains("PXAT"), content);
        assertTrue(content.contains("PEXPIREAT"), content);
        assertFalse(content.contains("EX\r\n"), content);
    }

    @Test
    void readOnlyAndNoOpCommandsAreNotLogged() throws IOException {
        try (Jedis j = start(FsyncPolicy.ALWAYS)) {
            j.set("k", "v");
            j.get("k");
            j.del("missing");
            j.lpop("missing");
        }
        server.stop();
        String content = Files.readString(aofFile(), StandardCharsets.UTF_8);
        assertEquals("*3\r\n$3\r\nSET\r\n$1\r\nk\r\n$1\r\nv\r\n", content);
    }

    @Test
    void startsWithTruncatedAof() throws IOException {
        try (Jedis j = start(FsyncPolicy.ALWAYS)) {
            j.set("a", "1");
            j.set("b", "2");
        }
        server.stop();
        // Simulate a crash in the middle of writing the next command.
        Files.write(aofFile(), "*3\r\n$3\r\nSET\r\n$1\r\nc\r\n$3\r\nab".getBytes(StandardCharsets.US_ASCII),
                java.nio.file.StandardOpenOption.APPEND);
        try (Jedis j = start(FsyncPolicy.ALWAYS)) {
            assertEquals("1", j.get("a"));
            assertEquals("2", j.get("b"));
            assertFalse(j.exists("c"));
            j.set("d", "4"); // appended after the repaired tail
        }
        try (Jedis j = start(FsyncPolicy.ALWAYS)) {
            assertEquals("4", j.get("d"));
            assertEquals(3, j.dbSize());
        }
    }

    @Test
    void bgrewriteaofCompactsTheFileAndKeepsConcurrentWrites() throws Exception {
        try (Jedis j = start(FsyncPolicy.EVERYSEC)) {
            for (int i = 0; i < 2000; i++) {
                j.incr("counter");
                j.rpush("list", "item" + i);
            }
            for (int i = 0; i < 1000; i++) {
                j.lpop("list");
            }
            j.hset("hash", "f", "v");
            j.sadd("set", "m1", "m2");
            j.set("ttl", "v", SetParams.setParams().ex(1000));
            server.stop();
            long before = Files.size(aofFile());

            try (Jedis j2 = start(FsyncPolicy.EVERYSEC)) {
                assertEquals("Background append only file rewriting started", j2.bgrewriteaof());
                // Writes issued while the rewrite thread runs must end up in the new file.
                for (int i = 0; i < 100; i++) {
                    j2.incr("during");
                }
                waitForRewrite(j2);
                j2.incr("after");
            }
            long after = Files.size(aofFile());
            assertTrue(after < before / 5, "rewritten AOF should be much smaller: " + before + " -> " + after);
        }
        try (Jedis j = start(FsyncPolicy.EVERYSEC)) {
            assertEquals("2000", j.get("counter"));
            assertEquals(1000, j.llen("list"));
            assertEquals(List.of("item1000"), j.lrange("list", 0, 0));
            assertEquals("v", j.hget("hash", "f"));
            assertEquals(Set.of("m1", "m2"), j.smembers("set"));
            assertTrue(j.ttl("ttl") > 900);
            assertEquals("100", j.get("during"));
            assertEquals("1", j.get("after"));
        }
    }

    @Test
    void servedBlpopIsLoggedAsPop() throws Exception {
        try (Jedis j = start(FsyncPolicy.ALWAYS)) {
            java.util.concurrent.CompletableFuture<List<String>> waiter = java.util.concurrent.CompletableFuture.supplyAsync(() -> {
                try (Jedis w = new Jedis("127.0.0.1", server.port(), 5000)) {
                    return w.blpop(0, "q");
                }
            });
            while (!j.info("clients").contains("blocked_clients:1")) {
                Thread.sleep(5);
            }
            j.rpush("q", "job", "left-over");
            assertEquals(List.of("q", "job"), waiter.get(5, java.util.concurrent.TimeUnit.SECONDS));
        }
        try (Jedis j = start(FsyncPolicy.ALWAYS)) {
            assertEquals(List.of("left-over"), j.lrange("q", 0, -1), "the pop handed to the waiter is replayed");
        }
    }

    @Test
    void transactionsAreWrappedInMultiExecInTheAof() throws Exception {
        try (Jedis j = start(FsyncPolicy.ALWAYS)) {
            redis.clients.jedis.Transaction t = j.multi();
            t.set("a", "1");
            t.get("a");
            t.incr("n");
            t.exec();
        }
        server.stop();
        String content = Files.readString(aofFile(), StandardCharsets.UTF_8);
        assertEquals("*1\r\n$5\r\nMULTI\r\n"
                + "*3\r\n$3\r\nSET\r\n$1\r\na\r\n$1\r\n1\r\n"
                + "*2\r\n$4\r\nINCR\r\n$1\r\nn\r\n"
                + "*1\r\n$4\r\nEXEC\r\n", content);
        try (Jedis j = start(FsyncPolicy.ALWAYS)) {
            assertEquals("1", j.get("a"));
            assertEquals("1", j.get("n"));
        }
    }

    private static void waitForRewrite(Jedis j) throws InterruptedException {
        long deadline = System.currentTimeMillis() + 10_000;
        while (System.currentTimeMillis() < deadline) {
            String info = j.info("persistence");
            if (info.contains("aof_rewrite_in_progress:0") && info.contains("aof_rewrites:1")) {
                return;
            }
            Thread.sleep(20);
        }
        throw new AssertionError("rewrite did not finish");
    }
}
