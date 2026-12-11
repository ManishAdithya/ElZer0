package io.github.manishadithya.redis.server;

import org.junit.jupiter.api.Test;

import java.net.InetAddress;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ServerConfigTest {

    @Test
    void defaultsAreSafeForLocalDevelopment() {
        ServerConfig c = ServerConfig.fromArgs(new String[0]);
        assertEquals("127.0.0.1", c.bind());
        assertTrue(c.protectedMode());
        assertNull(c.requirepass());
        assertEquals(10_000, c.maxclients());
        assertEquals(1L << 30, c.clientQueryBufferLimit());
        assertEquals(new OutputBufferLimit(256L << 20, 64L << 20, 60), c.outputLimit(OutputBufferLimit.ClientClass.NORMAL));
        assertEquals(new OutputBufferLimit(32L << 20, 8L << 20, 60), c.outputLimit(OutputBufferLimit.ClientClass.PUBSUB));
    }

    @Test
    void parsesSecurityAndLimitOptions() {
        ServerConfig c = ServerConfig.fromArgs(new String[]{
                "--bind", "0.0.0.0", "--protected-mode", "no", "--requirepass", "pw", "--maxclients", "5",
                "--client-query-buffer-limit", "2mb", "--output-backpressure-size", "64kb",
                "--client-output-buffer-limit", "pubsub 4mb 1mb 10"});
        assertEquals("0.0.0.0", c.bind());
        assertFalse(c.protectedMode());
        assertEquals("pw", c.requirepass());
        assertEquals(5, c.maxclients());
        assertEquals(2L << 20, c.clientQueryBufferLimit());
        assertEquals(64L << 10, c.outputBackpressureSize());
        assertEquals(new OutputBufferLimit(4L << 20, 1L << 20, 10), c.outputLimit(OutputBufferLimit.ClientClass.PUBSUB));
        assertEquals(256L << 20, c.outputLimit(OutputBufferLimit.ClientClass.NORMAL).hard(), "other class untouched");
    }

    @Test
    void rejectsBadLimitValues() {
        assertThrows(IllegalArgumentException.class,
                () -> ServerConfig.fromArgs(new String[]{"--client-output-buffer-limit", "replica 1mb 1mb 1"}));
        assertThrows(IllegalArgumentException.class,
                () -> ServerConfig.fromArgs(new String[]{"--client-output-buffer-limit", "normal 1mb"}));
        assertThrows(IllegalArgumentException.class,
                () -> ServerConfig.fromArgs(new String[]{"--client-query-buffer-limit", "100kb"}));
        assertThrows(IllegalArgumentException.class,
                () -> ServerConfig.fromArgs(new String[]{"--maxclients", "0"}));
    }

    @Test
    void protectedModeOnlyAdmitsLoopbackWhenThereIsNoPassword() throws Exception {
        ServerConfig open = new ServerConfig();
        InetAddress lan = InetAddress.getByName("192.168.1.20");
        assertFalse(RedisServer.deniedByProtectedMode(open, InetAddress.getByName("127.0.0.1")));
        assertFalse(RedisServer.deniedByProtectedMode(open, InetAddress.getByName("::1")));
        assertTrue(RedisServer.deniedByProtectedMode(open, lan));
        assertTrue(RedisServer.deniedByProtectedMode(open, InetAddress.getByName("2001:db8::7")));
        assertFalse(RedisServer.deniedByProtectedMode(new ServerConfig().requirepass("pw"), lan), "password set");
        assertFalse(RedisServer.deniedByProtectedMode(new ServerConfig().protectedMode(false), lan), "explicitly off");
    }
}
