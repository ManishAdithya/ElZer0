package io.github.manishadithya.redis.protocol;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class RespParserTest {

    private static byte[] b(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }

    private static List<String> strings(byte[][] args) {
        List<String> out = new ArrayList<>();
        for (byte[] a : args) {
            out.add(new String(a, StandardCharsets.UTF_8));
        }
        return out;
    }

    private static ByteBuf buf(String s) {
        ByteBuf buf = new ByteBuf(16);
        buf.writeBytes(b(s));
        return buf;
    }

    @Test
    void parsesCompleteMultibulkCommand() throws Exception {
        ByteBuf buf = buf("*3\r\n$3\r\nSET\r\n$3\r\nkey\r\n$5\r\nvalue\r\n");
        byte[][] args = new RespParser().parseCommand(buf);
        assertEquals(List.of("SET", "key", "value"), strings(args));
        assertFalse(buf.isReadable());
    }

    @Test
    void handlesCommandSplitAtEveryPossibleByteBoundary() throws Exception {
        byte[] wire = b("*3\r\n$3\r\nSET\r\n$10\r\nhello\r\nwor\r\n$0\r\n\r\n");
        // Feed the command in two chunks, split at every offset: simulates arbitrary TCP segmentation.
        for (int split = 0; split <= wire.length; split++) {
            RespParser parser = new RespParser();
            ByteBuf buf = new ByteBuf(16);
            buf.writeBytes(wire, 0, split);
            byte[][] first = parser.parseCommand(buf);
            if (split < wire.length) {
                assertNull(first, "split at " + split + " should be incomplete");
                buf.writeBytes(wire, split, wire.length - split);
                first = parser.parseCommand(buf);
            }
            assertEquals(List.of("SET", "hello\r\nwor", ""), strings(first), "split at " + split);
            assertFalse(buf.isReadable());
        }
    }

    @Test
    void handlesCommandArrivingOneByteAtATime() throws Exception {
        byte[] wire = b("*2\r\n$4\r\nECHO\r\n$11\r\nhello world\r\n");
        RespParser parser = new RespParser();
        ByteBuf buf = new ByteBuf(16);
        byte[][] result = null;
        for (int i = 0; i < wire.length; i++) {
            buf.writeByte(wire[i]);
            result = parser.parseCommand(buf);
            if (i < wire.length - 1) {
                assertNull(result);
            }
        }
        assertEquals(List.of("ECHO", "hello world"), strings(result));
    }

    @Test
    void consumesFullyParsedArgumentsWhileWaitingForTheRest() throws Exception {
        RespParser parser = new RespParser();
        ByteBuf buf = buf("*3\r\n$3\r\nSET\r\n$1\r\nk\r\n$5\r\nva");
        assertNull(parser.parseCommand(buf));
        assertTrue(parser.inMiddleOfCommand());
        // Only the incomplete last argument's payload is left in the buffer.
        assertEquals("va", buf.toString());
        buf.writeBytes(b("lue\r\n"));
        assertEquals(List.of("SET", "k", "value"), strings(parser.parseCommand(buf)));
    }

    @Test
    void parsesPipelinedCommandsFromOneRead() throws Exception {
        ByteBuf buf = buf("*1\r\n$4\r\nPING\r\n*2\r\n$4\r\nECHO\r\n$2\r\nhi\r\nPING\r\n*1\r\n$4\r\nPI");
        RespParser parser = new RespParser();
        assertEquals(List.of("PING"), strings(parser.parseCommand(buf)));
        assertEquals(List.of("ECHO", "hi"), strings(parser.parseCommand(buf)));
        assertEquals(List.of("PING"), strings(parser.parseCommand(buf))); // inline in the middle
        assertNull(parser.parseCommand(buf));                             // trailing partial command
        buf.writeBytes(b("NG\r\n"));
        assertEquals(List.of("PING"), strings(parser.parseCommand(buf)));
    }

    @Test
    void isBinarySafe() throws Exception {
        byte[] payload = {0, 1, '\r', '\n', (byte) 0xff, '*', '$'};
        ByteBuf buf = new ByteBuf(16);
        buf.writeBytes(b("*2\r\n$3\r\nSET\r\n$7\r\n"));
        buf.writeBytes(payload);
        buf.writeBytes(b("\r\n"));
        byte[][] args = new RespParser().parseCommand(buf);
        assertArrayEquals(payload, args[1]);
    }

    @Test
    void parsesInlineCommands() throws Exception {
        RespParser parser = new RespParser();
        ByteBuf buf = buf("SET  key   value\r\nPING\nGET \"a b\\x41\\n\" 'it\\'s'\r\n");
        assertEquals(List.of("SET", "key", "value"), strings(parser.parseCommand(buf)));
        assertEquals(List.of("PING"), strings(parser.parseCommand(buf)));
        assertEquals(List.of("GET", "a bA\n", "it's"), strings(parser.parseCommand(buf)));
    }

    @Test
    void inlineCommandWaitsForNewline() throws Exception {
        RespParser parser = new RespParser();
        ByteBuf buf = buf("PIN");
        assertNull(parser.parseCommand(buf));
        buf.writeBytes(b("G\r\n"));
        assertEquals(List.of("PING"), strings(parser.parseCommand(buf)));
    }

    @Test
    void emptyLinesAndEmptyArraysAreEmptyCommands() throws Exception {
        RespParser parser = new RespParser();
        ByteBuf buf = buf("\r\n*0\r\n");
        assertSame(RespParser.EMPTY_COMMAND, parser.parseCommand(buf));
        assertSame(RespParser.EMPTY_COMMAND, parser.parseCommand(buf));
        assertNull(parser.parseCommand(buf));
    }

    @Test
    void rejectsMalformedInput() {
        assertThrows(ProtocolException.class, () -> new RespParser().parseCommand(buf("*2\r\n+OK\r\n")));
        assertThrows(ProtocolException.class, () -> new RespParser().parseCommand(buf("*abc\r\n")));
        assertThrows(ProtocolException.class, () -> new RespParser().parseCommand(buf("*1\r\n$-5\r\n")));
        assertThrows(ProtocolException.class, () -> new RespParser().parseCommand(buf("*99999999999\r\n")));
        assertThrows(ProtocolException.class, () -> new RespParser().parseCommand(buf("GET \"unterminated\r\n")));
        ProtocolException e = assertThrows(ProtocolException.class,
                () -> new RespParser().parseCommand(buf("*1\r\n:5\r\n")));
        assertEquals("Protocol error: expected '$', got ':'", e.getMessage());
    }

    @Test
    void rejectsHugeInlineRequestWithoutNewline() {
        ByteBuf buf = new ByteBuf(16);
        byte[] junk = new byte[RespParser.MAX_INLINE_SIZE + 1];
        Arrays.fill(junk, (byte) 'a');
        buf.writeBytes(junk);
        assertThrows(ProtocolException.class, () -> new RespParser().parseCommand(buf));
    }

    // ------------------------------------------------------------- general value parser

    @Test
    void parsesAndEncodesEveryRespType() throws Exception {
        RespValue value = RespValue.Array.of(
                new RespValue.SimpleString("OK"),
                new RespValue.Error("ERR bad"),
                new RespValue.Integer(-42),
                RespValue.BulkString.of("hello"),
                new RespValue.BulkString(null),
                new RespValue.Array(null),
                RespValue.Array.of(new RespValue.Integer(1), RespValue.Array.of()));
        byte[] wire = RespWriter.encode(value);
        assertEquals("*7\r\n+OK\r\n-ERR bad\r\n:-42\r\n$5\r\nhello\r\n$-1\r\n*-1\r\n*2\r\n:1\r\n*0\r\n",
                new String(wire, StandardCharsets.UTF_8));

        ByteBuf buf = new ByteBuf(8);
        buf.writeBytes(wire);
        assertEquals(value, RespParser.parseValue(buf));
        assertFalse(buf.isReadable());
    }

    @Test
    void valueParserReturnsNullAndKeepsBufferWhenIncomplete() throws Exception {
        byte[] wire = b("*2\r\n$5\r\nhello\r\n:7\r\n");
        for (int len = 0; len < wire.length; len++) {
            ByteBuf buf = new ByteBuf(8);
            buf.writeBytes(wire, 0, len);
            assertNull(RespParser.parseValue(buf), "prefix of length " + len);
            assertEquals(len, buf.readableBytes());
        }
    }

    @Test
    void encodesIntegersWithoutAllocatingStrings() {
        ByteBuf buf = new ByteBuf(4);
        for (long v : new long[] {0, 7, 9999, 10000, -1, Long.MAX_VALUE, Long.MIN_VALUE}) {
            buf.clear();
            RespWriter.integer(buf, v);
            assertEquals(":" + v + "\r\n", buf.toString());
        }
    }
}
