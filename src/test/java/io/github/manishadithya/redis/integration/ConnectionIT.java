package io.github.manishadithya.redis.integration;

import org.junit.jupiter.api.Test;
import redis.clients.jedis.Pipeline;
import redis.clients.jedis.Protocol;
import redis.clients.jedis.Response;
import redis.clients.jedis.exceptions.JedisDataException;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ConnectionIT extends ServerTestBase {

    @Test
    void pingAndEcho() {
        assertEquals("PONG", jedis.ping());
        assertEquals("hello", jedis.ping("hello"));
        assertEquals("héllo wörld", jedis.echo("héllo wörld"));
    }

    @Test
    void unknownCommandReturnsRedisStyleError() {
        JedisDataException e = assertThrows(JedisDataException.class,
                () -> jedis.sendCommand(() -> "NOPE".getBytes(), "a", "b"));
        assertEquals("ERR unknown command 'NOPE', with args beginning with: 'a' 'b' ", e.getMessage());
        assertEquals("PONG", jedis.ping()); // connection still usable
    }

    @Test
    void wrongArityIsAnError() {
        JedisDataException e = assertThrows(JedisDataException.class,
                () -> jedis.sendCommand(() -> "ECHO".getBytes()));
        assertEquals("ERR wrong number of arguments for 'echo' command", e.getMessage());
    }

    @Test
    void commandReturnsEmptyArray() {
        Object reply = jedis.sendCommand(() -> "COMMAND".getBytes(), "DOCS");
        assertEquals(List.of(), reply);
    }

    @Test
    void jedisPipelineOfThousandsOfCommands() {
        Pipeline p = jedis.pipelined();
        List<Response<Object>> responses = new ArrayList<>();
        for (int i = 0; i < 5000; i++) {
            responses.add(p.sendCommand(Protocol.Command.ECHO, "msg-" + i));
        }
        p.sync();
        for (int i = 0; i < 5000; i++) {
            assertEquals("msg-" + i, new String((byte[]) responses.get(i).get()));
        }
    }

    @Test
    void inlineCommandsOverRawSocket() throws Exception {
        try (RawConnection conn = new RawConnection(server.port())) {
            conn.send("PING\r\n");
            assertEquals("+PONG\r\n", conn.expect("+PONG\r\n"));
            conn.send("ECHO \"hello world\"\n");
            assertEquals("$11\r\nhello world\r\n", conn.expect("$11\r\nhello world\r\n"));
        }
    }

    @Test
    void commandSplitAcrossManyTcpWrites() throws Exception {
        try (RawConnection conn = new RawConnection(server.port())) {
            String cmd = "*2\r\n$4\r\nECHO\r\n$5\r\nhello\r\n";
            for (char ch : cmd.toCharArray()) {
                conn.send(String.valueOf(ch)); // one byte per write, TCP_NODELAY on
                Thread.sleep(1);
            }
            assertEquals("$5\r\nhello\r\n", conn.expect("$5\r\nhello\r\n"));
        }
    }

    @Test
    void pipelinedCommandsInOneWriteGetRepliesInOrder() throws Exception {
        try (RawConnection conn = new RawConnection(server.port())) {
            conn.send("*1\r\n$4\r\nPING\r\n*2\r\n$4\r\nECHO\r\n$1\r\na\r\nPING\r\n*2\r\n$4\r\nECHO\r\n$1\r\nb\r\n");
            String expected = "+PONG\r\n$1\r\na\r\n+PONG\r\n$1\r\nb\r\n";
            assertEquals(expected, conn.expect(expected));
        }
    }

    @Test
    void protocolErrorRepliesAndClosesConnection() throws Exception {
        try (RawConnection conn = new RawConnection(server.port())) {
            conn.send("*1\r\n:5\r\n");
            String expected = "-ERR Protocol error: expected '$', got ':'\r\n";
            assertEquals(expected, conn.expect(expected));
            assertEquals(-1, conn.in.read()); // server closed the socket
        }
    }

    @Test
    void manyConcurrentClients() throws Exception {
        List<Thread> threads = new ArrayList<>();
        List<Throwable> errors = new ArrayList<>();
        for (int t = 0; t < 20; t++) {
            int id = t;
            Thread thread = new Thread(() -> {
                try (var j = newJedis()) {
                    for (int i = 0; i < 200; i++) {
                        assertEquals(id + ":" + i, j.echo(id + ":" + i));
                    }
                } catch (Throwable e) {
                    synchronized (errors) {
                        errors.add(e);
                    }
                }
            });
            threads.add(thread);
            thread.start();
        }
        for (Thread thread : threads) {
            thread.join();
        }
        assertTrue(errors.isEmpty(), () -> errors.toString());
    }
}
