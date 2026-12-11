package io.github.manishadithya.redis.integration;

import io.github.manishadithya.redis.server.OutputBufferLimit;
import io.github.manishadithya.redis.server.RedisServer;
import io.github.manishadithya.redis.server.ServerConfig;
import org.junit.jupiter.api.Test;
import redis.clients.jedis.Jedis;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.CompletableFuture;
import java.util.function.LongPredicate;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

/** Memory safety: backpressure on slow consumers, output and query buffer limits, maxclients. */
class LimitsIT extends ServerTestBase {

    private static final String LRANGE_BIG = "*4\r\n$6\r\nLRANGE\r\n$3\r\nbig\r\n$1\r\n0\r\n$2\r\n-1\r\n";

    private void restart(ServerConfig config) throws IOException {
        jedis.close();
        server.stop();
        server = new RedisServer(config);
        server.start();
        jedis = newJedis();
    }

    /** A socket that won't take much data off the server's hands: a tiny receive window. */
    private Socket slowSocket() throws IOException {
        Socket s = new Socket();
        s.setReceiveBufferSize(4096);
        s.setSoTimeout(15_000);
        s.connect(new InetSocketAddress("127.0.0.1", server.port()));
        return s;
    }

    private long info(String section, String field) {
        for (String line : jedis.info(section).split("\r\n")) {
            if (line.startsWith(field + ":")) {
                return Long.parseLong(line.substring(field.length() + 1));
            }
        }
        throw new AssertionError("no INFO field " + field);
    }

    private void awaitInfo(String section, String field, LongPredicate condition) throws InterruptedException {
        long deadline = System.currentTimeMillis() + 10_000;
        long v;
        while (!condition.test(v = info(section, field))) {
            if (System.currentTimeMillis() > deadline) {
                fail("INFO " + field + " stuck at " + v);
            }
            Thread.sleep(20);
        }
    }

    /** 1000 elements of 100 bytes: every LRANGE big 0 -1 reply is exactly 108,007 bytes. */
    private static final int REPLY_BYTES = "*1000\r\n".length() + 1000 * ("$100\r\n".length() + 100 + 2);

    private void fillBigList() {
        String[] values = new String[1000];
        for (int i = 0; i < values.length; i++) {
            values[i] = String.format("%03d", i % 1000) + "x".repeat(97);
        }
        jedis.rpush("big", values);
    }

    @Test
    void slowConsumerIsPausedInsteadOfBufferedAndStillGetsEveryReply() throws Exception {
        restart(config().outputBackpressureSize(64 * 1024)
                .outputLimit(OutputBufferLimit.ClientClass.NORMAL, OutputBufferLimit.NONE));
        fillBigList();
        int requests = 300; // ~32 MB of replies the client is in no hurry to read
        try (Socket slow = slowSocket()) {
            OutputStream out = slow.getOutputStream();
            CompletableFuture<Void> writer = CompletableFuture.runAsync(() -> {
                try {
                    out.write(LRANGE_BIG.repeat(requests).getBytes(StandardCharsets.US_ASCII));
                    out.flush();
                } catch (IOException e) {
                    throw new RuntimeException(e);
                }
            });

            awaitInfo("clients", "clients_read_paused", v -> v == 1);
            // The backlog stopped at the threshold plus at most one reply, not 32 MB.
            long backlog = info("clients", "client_recent_max_output_buffer");
            assertTrue(backlog < 64 * 1024 + REPLY_BYTES + 16 * 1024, "output backlog " + backlog);
            assertTrue(info("stats", "total_read_pauses") >= 1);
            assertEquals("PONG", jedis.ping(), "other clients are unaffected");

            // Now the client reads: the paused pipeline resumes and every reply arrives intact.
            InputStream in = slow.getInputStream();
            byte[] last = null;
            for (int i = 0; i < requests; i++) {
                last = in.readNBytes(REPLY_BYTES);
                assertEquals(REPLY_BYTES, last.length, "reply " + i + " truncated");
            }
            assertArrayEquals("*1000\r\n$100\r\n000".getBytes(StandardCharsets.US_ASCII), Arrays.copyOf(last, 16));
            writer.get();
            awaitInfo("clients", "clients_read_paused", v -> v == 0);
        }
    }

    @Test
    void hardLimitDisconnectsASubscriberThatStoppedReading() throws Exception {
        restart(config().outputLimit(OutputBufferLimit.ClientClass.PUBSUB, new OutputBufferLimit(1 << 20, 0, 0)));
        try (Socket sub = slowSocket()) {
            sub.getOutputStream().write("SUBSCRIBE news\r\n".getBytes(StandardCharsets.US_ASCII));
            sub.getInputStream().readNBytes("*3\r\n$9\r\nsubscribe\r\n$4\r\nnews\r\n:1\r\n".length());

            String message = "m".repeat(10_000);
            long receivers = 1;
            for (int i = 0; i < 20_000 && receivers > 0; i++) {
                receivers = jedis.publish("news", message);
            }
            assertEquals(0, receivers, "the stuck subscriber was dropped");
            assertEquals(1, info("stats", "client_output_buffer_limit_disconnections"));
            assertEquals("PONG", jedis.ping());
        }
    }

    @Test
    void softLimitToleratesABurstButNotAPersistentlySlowSubscriber() throws Exception {
        restart(config().outputLimit(OutputBufferLimit.ClientClass.PUBSUB, new OutputBufferLimit(0, 256 * 1024, 1)));
        try (Socket sub = slowSocket()) {
            sub.getOutputStream().write("SUBSCRIBE news\r\n".getBytes(StandardCharsets.US_ASCII));
            sub.getInputStream().readNBytes("*3\r\n$9\r\nsubscribe\r\n$4\r\nnews\r\n:1\r\n".length());

            String message = "m".repeat(10_000);
            while (info("clients", "client_recent_max_output_buffer") < 256 * 1024) {
                for (int i = 0; i < 50; i++) {
                    assertEquals(1, jedis.publish("news", message), "still connected inside the grace period");
                }
            }
            Thread.sleep(1200); // still over the soft limit, now for longer than 1 second
            jedis.publish("news", message); // the next reply checks the clock and drops it
            assertEquals(0, jedis.publish("news", message));
            assertEquals(1, info("stats", "client_output_buffer_limit_disconnections"));
        }
    }

    @Test
    void queryBufferLimitClosesAClientStreamingAnEndlessRequest() throws Exception {
        restart(config().clientQueryBufferLimit(1 << 20));
        try (Socket s = new Socket("127.0.0.1", server.port())) {
            OutputStream out = s.getOutputStream();
            try {
                out.write("*3\r\n$3\r\nSET\r\n$1\r\nk\r\n$100000000\r\n".getBytes(StandardCharsets.US_ASCII));
                byte[] chunk = new byte[64 * 1024];
                for (int i = 0; i < 64; i++) { // 4 MB of a 100 MB value we'll never finish
                    out.write(chunk);
                }
            } catch (IOException expected) {
                // connection reset: the server already hung up
            }
            awaitInfo("stats", "client_query_buffer_limit_disconnections", v -> v == 1);
        }
        assertEquals("PONG", jedis.ping());
        assertEquals(0L, jedis.exists("k") ? 1L : 0L);
    }

    @Test
    void maxclientsRefusesTheExtraConnectionWithAnError() throws Exception {
        restart(config().maxclients(2));
        jedis.ping(); // client 1
        try (Jedis second = newJedis(); RawConnection third = new RawConnection(server.port())) {
            assertEquals("PONG", second.ping());
            String error = "-ERR max number of clients reached\r\n";
            assertEquals(error, third.expect(error));
            assertEquals(-1, third.in.read(), "and the connection is closed");
        }
        assertEquals(1, info("stats", "rejected_connections"));
    }
}
