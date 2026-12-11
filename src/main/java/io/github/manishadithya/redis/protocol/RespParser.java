package io.github.manishadithya.redis.protocol;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * Incremental RESP2 parser. One instance per connection, because it keeps state between
 * socket reads.
 *
 * <h2>The core problem: TCP is a byte stream, not a message stream</h2>
 * A single {@code read()} can return
 * <ul>
 *   <li>half a command ("*3\r\n$3\r\nSET\r\n$3\r\nfo") - a <b>partial read</b>, or</li>
 *   <li>many commands at once ("*1\r\n$4\r\nPING\r\n*1\r\n$4\r\nPING\r\n...") - <b>pipelining</b>.</li>
 * </ul>
 * So the parser never assumes a read lines up with a command. {@link #parseCommand} is called
 * in a loop by the server: each call either returns one complete command (and moves the
 * buffer's read index past it), or returns {@code null} meaning "not enough bytes yet - wait
 * for the next read". Pipelining falls out naturally: the loop keeps calling until null.
 *
 * <h2>Resumable state machine (same idea as Redis's processMultibulkBuffer)</h2>
 * For a multibulk command we remember how many arguments are still missing
 * ({@code multibulkRemaining}) and the length of the bulk string we are waiting for
 * ({@code bulkLen}). Bytes of fully parsed arguments are consumed from the buffer right
 * away, so when the next chunk arrives we continue from the exact argument we stopped at
 * instead of re-scanning the whole command. Without this a large MSET arriving in many small
 * TCP segments would be re-parsed from the start on every read: O(n^2).
 *
 * <h2>Inline commands</h2>
 * If the first byte is not '*', the line is an "inline" command (what you get from
 * {@code telnet localhost 6379} and typing {@code SET a b}): split on whitespace with
 * shell-like quoting, terminated by \n (optionally \r\n).
 */
public final class RespParser {

    public static final int MAX_INLINE_SIZE = 64 * 1024;
    public static final int MAX_MULTIBULK_LENGTH = 1024 * 1024;
    public static final long MAX_BULK_LENGTH = 512L * 1024 * 1024;

    /** Returned for input that is syntactically fine but contains no command (blank line, "*0"). */
    public static final byte[][] EMPTY_COMMAND = new byte[0][];

    // ---- state carried across reads while a multibulk command is incomplete ----
    private byte[][] args;
    private int argc;
    private int multibulkRemaining; // 0 = not currently inside a multibulk command
    private long bulkLen = -1;      // -1 = next thing to read is a "$<len>\r\n" header

    /**
     * Parses the next client command from {@code buf}.
     *
     * @return the arguments (args[0] is the command name), {@link #EMPTY_COMMAND} for an
     *     empty command, or {@code null} if the buffer does not hold a complete command yet.
     * @throws ProtocolException on malformed input; the connection should be closed.
     */
    public byte[][] parseCommand(ByteBuf buf) throws ProtocolException {
        if (multibulkRemaining == 0) {
            if (!buf.isReadable()) {
                return null;
            }
            if (buf.getByte(buf.readIndex()) != '*') {
                return parseInline(buf);
            }
            int start = buf.readIndex();
            int cr = buf.indexOfCrlf(start);
            if (cr < 0) {
                if (buf.readableBytes() > MAX_INLINE_SIZE) {
                    throw new ProtocolException("too big mbulk count string");
                }
                return null; // header itself is incomplete
            }
            long count = parseLong(buf, start + 1, cr);
            if (count == Long.MIN_VALUE || count > MAX_MULTIBULK_LENGTH) {
                throw new ProtocolException("invalid multibulk length");
            }
            buf.advanceReader(cr + 2 - start);
            if (count <= 0) {
                return EMPTY_COMMAND; // "*0\r\n" or "*-1\r\n": nothing to execute
            }
            multibulkRemaining = (int) count;
            // Don't trust the client's count for the allocation size: "*1000000\r\n" followed by
            // nothing would otherwise make us allocate a huge array up front.
            args = new byte[(int) Math.min(count, 1024)][];
            argc = 0;
            bulkLen = -1;
        }

        while (multibulkRemaining > 0) {
            if (bulkLen < 0) {
                // Expecting "$<len>\r\n".
                int start = buf.readIndex();
                int cr = buf.indexOfCrlf(start);
                if (cr < 0) {
                    if (buf.readableBytes() > MAX_INLINE_SIZE) {
                        throw new ProtocolException("too big bulk count string");
                    }
                    return null;
                }
                byte first = buf.getByte(start);
                if (first != '$') {
                    throw new ProtocolException("expected '$', got '" + (char) first + "'");
                }
                long len = parseLong(buf, start + 1, cr);
                if (len < 0 || len > MAX_BULK_LENGTH) {
                    throw new ProtocolException("invalid bulk length");
                }
                buf.advanceReader(cr + 2 - start);
                bulkLen = len;
            }
            // Wait until the whole payload plus its trailing \r\n is in the buffer.
            if (buf.readableBytes() < bulkLen + 2) {
                return null;
            }
            int len = (int) bulkLen;
            byte[] arg = Arrays.copyOfRange(buf.array(), buf.readIndex(), buf.readIndex() + len);
            buf.advanceReader(len + 2);
            if (argc == args.length) {
                args = Arrays.copyOf(args, Math.min(args.length * 2, argc + multibulkRemaining));
            }
            args[argc++] = arg;
            bulkLen = -1;
            multibulkRemaining--;
        }

        byte[][] result = argc == args.length ? args : Arrays.copyOf(args, argc);
        args = null;
        argc = 0;
        return result;
    }

    /** True if a multibulk command has been started but not finished (used for AOF truncation checks). */
    public boolean inMiddleOfCommand() {
        return multibulkRemaining > 0;
    }

    public void reset() {
        args = null;
        argc = 0;
        multibulkRemaining = 0;
        bulkLen = -1;
    }

    private byte[][] parseInline(ByteBuf buf) throws ProtocolException {
        int start = buf.readIndex();
        int nl = buf.indexOf((byte) '\n', start);
        if (nl < 0) {
            if (buf.readableBytes() > MAX_INLINE_SIZE) {
                throw new ProtocolException("too big inline request");
            }
            return null;
        }
        int end = nl;
        if (end > start && buf.getByte(end - 1) == '\r') {
            end--;
        }
        List<byte[]> parts = splitArgs(buf.array(), start, end);
        buf.advanceReader(nl + 1 - start);
        return parts.isEmpty() ? EMPTY_COMMAND : parts.toArray(new byte[0][]);
    }

    /**
     * Splits an inline command line like a shell would (port of Redis's sdssplitargs):
     * whitespace separates arguments, "double quotes" support \n \r \t \b \a \\ \" \xHH escapes,
     * 'single quotes' support only \'.
     */
    static List<byte[]> splitArgs(byte[] d, int start, int end) throws ProtocolException {
        List<byte[]> out = new ArrayList<>();
        int p = start;
        while (true) {
            while (p < end && isSpace(d[p])) {
                p++;
            }
            if (p >= end) {
                return out;
            }
            ByteArrayOutputStream cur = new ByteArrayOutputStream();
            boolean inDq = false;
            boolean inSq = false;
            boolean done = false;
            while (!done) {
                if (inDq) {
                    if (p >= end) {
                        throw new ProtocolException("unbalanced quotes in request");
                    }
                    if (d[p] == '\\' && p + 3 < end && d[p + 1] == 'x' && isHex(d[p + 2]) && isHex(d[p + 3])) {
                        cur.write(hexVal(d[p + 2]) * 16 + hexVal(d[p + 3]));
                        p += 3;
                    } else if (d[p] == '\\' && p + 1 < end) {
                        p++;
                        cur.write(switch (d[p]) {
                            case 'n' -> '\n';
                            case 'r' -> '\r';
                            case 't' -> '\t';
                            case 'b' -> '\b';
                            case 'a' -> 7;
                            default -> d[p];
                        });
                    } else if (d[p] == '"') {
                        // closing quote must be followed by a space or the end of the line
                        if (p + 1 < end && !isSpace(d[p + 1])) {
                            throw new ProtocolException("unbalanced quotes in request");
                        }
                        done = true;
                    } else {
                        cur.write(d[p]);
                    }
                } else if (inSq) {
                    if (p >= end) {
                        throw new ProtocolException("unbalanced quotes in request");
                    }
                    if (d[p] == '\\' && p + 1 < end && d[p + 1] == '\'') {
                        p++;
                        cur.write('\'');
                    } else if (d[p] == '\'') {
                        if (p + 1 < end && !isSpace(d[p + 1])) {
                            throw new ProtocolException("unbalanced quotes in request");
                        }
                        done = true;
                    } else {
                        cur.write(d[p]);
                    }
                } else {
                    if (p >= end) {
                        done = true;
                        continue;
                    }
                    switch (d[p]) {
                        case ' ', '\n', '\r', '\t', 0 -> done = true;
                        case '"' -> inDq = true;
                        case '\'' -> inSq = true;
                        default -> cur.write(d[p]);
                    }
                }
                if (p < end) {
                    p++;
                }
            }
            out.add(cur.toByteArray());
        }
    }

    // ------------------------------------------------------------------------------------
    // General-purpose parser for any RESP2 value (replies, nested arrays, ...). Used by tests
    // and tools. It is restart-based: if the value is incomplete it returns null and leaves the
    // buffer untouched, and the caller retries after more bytes arrive.
    // ------------------------------------------------------------------------------------

    /** Parses one complete RESP value, or returns null (buffer untouched) if more bytes are needed. */
    public static RespValue parseValue(ByteBuf buf) throws ProtocolException {
        int[] pos = {buf.readIndex()};
        RespValue v = readValue(buf, pos, 0);
        if (v != null) {
            buf.advanceReader(pos[0] - buf.readIndex());
        }
        return v;
    }

    private static RespValue readValue(ByteBuf buf, int[] pos, int depth) throws ProtocolException {
        if (depth > 512) {
            throw new ProtocolException("nesting too deep");
        }
        int p = pos[0];
        if (p >= buf.writeIndex()) {
            return null;
        }
        byte type = buf.getByte(p);
        int cr = buf.indexOfCrlf(p);
        if (cr < 0) {
            return null;
        }
        int lineStart = p + 1;
        switch (type) {
            case '+' -> {
                pos[0] = cr + 2;
                return new RespValue.SimpleString(ascii(buf, lineStart, cr));
            }
            case '-' -> {
                pos[0] = cr + 2;
                return new RespValue.Error(ascii(buf, lineStart, cr));
            }
            case ':' -> {
                long v = parseLong(buf, lineStart, cr);
                if (v == Long.MIN_VALUE) {
                    throw new ProtocolException("invalid integer");
                }
                pos[0] = cr + 2;
                return new RespValue.Integer(v);
            }
            case '$' -> {
                long len = parseLong(buf, lineStart, cr);
                if (len == -1) {
                    pos[0] = cr + 2;
                    return new RespValue.BulkString(null);
                }
                if (len < 0 || len > MAX_BULK_LENGTH) {
                    throw new ProtocolException("invalid bulk length");
                }
                int dataStart = cr + 2;
                if ((long) buf.writeIndex() - dataStart < len + 2) {
                    return null;
                }
                int dataEnd = dataStart + (int) len;
                if (buf.getByte(dataEnd) != '\r' || buf.getByte(dataEnd + 1) != '\n') {
                    throw new ProtocolException("bulk string not terminated by CRLF");
                }
                pos[0] = dataEnd + 2;
                return new RespValue.BulkString(Arrays.copyOfRange(buf.array(), dataStart, dataEnd));
            }
            case '*' -> {
                long count = parseLong(buf, lineStart, cr);
                if (count == -1) {
                    pos[0] = cr + 2;
                    return new RespValue.Array(null);
                }
                if (count < 0 || count > MAX_MULTIBULK_LENGTH) {
                    throw new ProtocolException("invalid multibulk length");
                }
                pos[0] = cr + 2;
                List<RespValue> items = new ArrayList<>((int) Math.min(count, 1024));
                for (long i = 0; i < count; i++) {
                    RespValue item = readValue(buf, pos, depth + 1);
                    if (item == null) {
                        return null;
                    }
                    items.add(item);
                }
                return new RespValue.Array(items);
            }
            default -> throw new ProtocolException("unknown type byte '" + (char) type + "'");
        }
    }

    // ------------------------------------------------------------------------------- helpers

    /** Strict decimal parse of buf[from, to). Returns Long.MIN_VALUE if not a valid number. */
    static long parseLong(ByteBuf buf, int from, int to) {
        if (from >= to || to - from > 20) {
            return Long.MIN_VALUE;
        }
        boolean negative = false;
        int i = from;
        if (buf.getByte(i) == '-') {
            negative = true;
            i++;
            if (i == to) {
                return Long.MIN_VALUE;
            }
        }
        long v = 0;
        for (; i < to; i++) {
            int digit = buf.getByte(i) - '0';
            if (digit < 0 || digit > 9) {
                return Long.MIN_VALUE;
            }
            v = v * 10 + digit;
            if (v < 0) {
                return Long.MIN_VALUE; // overflow
            }
        }
        return negative ? -v : v;
    }

    private static String ascii(ByteBuf buf, int from, int to) {
        return new String(buf.array(), from, to - from, java.nio.charset.StandardCharsets.UTF_8);
    }

    private static boolean isSpace(byte b) {
        return b == ' ' || b == '\n' || b == '\r' || b == '\t' || b == 0x0b || b == 0x0c;
    }

    private static boolean isHex(byte b) {
        return (b >= '0' && b <= '9') || (b >= 'a' && b <= 'f') || (b >= 'A' && b <= 'F');
    }

    private static int hexVal(byte b) {
        if (b >= '0' && b <= '9') {
            return b - '0';
        }
        return (b | 0x20) - 'a' + 10;
    }
}
