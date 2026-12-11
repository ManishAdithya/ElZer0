package io.github.manishadithya.redis.integration;

import io.github.manishadithya.redis.server.Log;
import io.github.manishadithya.redis.server.RedisServer;
import io.github.manishadithya.redis.server.ServerConfig;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import redis.clients.jedis.Jedis;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.nio.charset.StandardCharsets;

/** Starts a fresh server on a random free port (port 0) for every test, plus a Jedis client. */
abstract class ServerTestBase {

    protected RedisServer server;
    protected Jedis jedis;

    static {
        Log.setQuiet(true);
    }

    protected ServerConfig config() {
        return new ServerConfig().port(0).bind("127.0.0.1");
    }

    @BeforeEach
    void startServer() throws IOException {
        server = new RedisServer(config());
        server.start();
        jedis = newJedis();
    }

    @AfterEach
    void stopServer() {
        if (jedis != null) {
            jedis.close();
        }
        if (server != null) {
            server.stop();
        }
    }

    protected Jedis newJedis() {
        return new Jedis("127.0.0.1", server.port(), 5000);
    }

    /** Raw socket access for protocol-level tests (inline commands, split writes, malformed input). */
    protected static final class RawConnection implements AutoCloseable {
        final Socket socket;
        final OutputStream out;
        final InputStream in;

        RawConnection(int port) throws IOException {
            socket = new Socket("127.0.0.1", port);
            socket.setTcpNoDelay(true);
            socket.setSoTimeout(5000);
            out = socket.getOutputStream();
            in = socket.getInputStream();
        }

        void send(String s) throws IOException {
            out.write(s.getBytes(StandardCharsets.UTF_8));
            out.flush();
        }

        /** Reads exactly {@code expected.length()} bytes and returns them as a string. */
        String read(int length) throws IOException {
            byte[] buf = in.readNBytes(length);
            return new String(buf, StandardCharsets.UTF_8);
        }

        String expect(String expected) throws IOException {
            return read(expected.getBytes(StandardCharsets.UTF_8).length);
        }

        @Override
        public void close() throws IOException {
            socket.close();
        }
    }
}
