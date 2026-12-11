package io.github.manishadithya.redis.protocol;

import java.nio.charset.StandardCharsets;

/**
 * RESP2 encoder. Replies are written straight into a client's output {@link ByteBuf}: no
 * intermediate String or RespValue objects on the hot path.
 */
public final class RespWriter {

    private static final byte[] CRLF = {'\r', '\n'};
    public static final byte[] OK = ascii("+OK\r\n");
    public static final byte[] NULL_BULK = ascii("$-1\r\n");
    public static final byte[] NULL_ARRAY = ascii("*-1\r\n");
    public static final byte[] EMPTY_ARRAY = ascii("*0\r\n");

    /**
     * Pre-encoded ":0\r\n" .. ":9999\r\n" and "$0\r\n" .. "$9999\r\n" style headers. Small integers
     * (counts, lengths, 0/1 booleans) are by far the most common, so caching them turns
     * an integer reply into a single array copy. Redis keeps the same "shared integers".
     */
    private static final int SHARED = 10_000;
    private static final byte[][] SHARED_INTEGERS = new byte[SHARED][];
    private static final byte[][] SHARED_BULK_HEADERS = new byte[SHARED][];
    private static final byte[][] SHARED_ARRAY_HEADERS = new byte[SHARED][];

    static {
        for (int i = 0; i < SHARED; i++) {
            SHARED_INTEGERS[i] = ascii(":" + i + "\r\n");
            SHARED_BULK_HEADERS[i] = ascii("$" + i + "\r\n");
            SHARED_ARRAY_HEADERS[i] = ascii("*" + i + "\r\n");
        }
    }

    private RespWriter() {
    }

    public static void ok(ByteBuf out) {
        out.writeBytes(OK);
    }

    public static void simpleString(ByteBuf out, String s) {
        out.writeByte('+');
        out.writeAscii(s);
        out.writeBytes(CRLF);
    }

    /** {@code message} must include the error code prefix, e.g. "ERR syntax error". */
    public static void error(ByteBuf out, String message) {
        out.writeByte('-');
        // Error lines cannot contain newlines; replace them so the framing stays valid.
        out.writeAscii(message.replace('\r', ' ').replace('\n', ' '));
        out.writeBytes(CRLF);
    }

    public static void integer(ByteBuf out, long v) {
        if (v >= 0 && v < SHARED) {
            out.writeBytes(SHARED_INTEGERS[(int) v]);
        } else {
            out.writeByte(':');
            out.writeLong(v);
            out.writeBytes(CRLF);
        }
    }

    public static void bulk(ByteBuf out, byte[] value) {
        if (value == null) {
            out.writeBytes(NULL_BULK);
            return;
        }
        int len = value.length;
        out.ensureWritable(len + 16);
        if (len < SHARED) {
            out.writeBytes(SHARED_BULK_HEADERS[len]);
        } else {
            out.writeByte('$');
            out.writeLong(len);
            out.writeBytes(CRLF);
        }
        out.writeBytes(value);
        out.writeBytes(CRLF);
    }

    public static void bulk(ByteBuf out, String value) {
        bulk(out, value == null ? null : value.getBytes(StandardCharsets.UTF_8));
    }

    public static void nullBulk(ByteBuf out) {
        out.writeBytes(NULL_BULK);
    }

    public static void arrayHeader(ByteBuf out, int length) {
        if (length >= 0 && length < SHARED) {
            out.writeBytes(SHARED_ARRAY_HEADERS[length]);
        } else {
            out.writeByte('*');
            out.writeLong(length);
            out.writeBytes(CRLF);
        }
    }

    public static void nullArray(ByteBuf out) {
        out.writeBytes(NULL_ARRAY);
    }

    /** Encodes an arbitrary RESP value (all five types, nested arrays, nulls). */
    public static void write(ByteBuf out, RespValue value) {
        switch (value) {
            case RespValue.SimpleString s -> simpleString(out, s.value());
            case RespValue.Error e -> error(out, e.message());
            case RespValue.Integer i -> integer(out, i.value());
            case RespValue.BulkString b -> bulk(out, b.value());
            case RespValue.Array a -> {
                if (a.isNull()) {
                    nullArray(out);
                } else {
                    arrayHeader(out, a.elements().size());
                    for (RespValue item : a.elements()) {
                        write(out, item);
                    }
                }
            }
        }
    }

    /** Encodes a command as an array of bulk strings: the request format, also used by the AOF. */
    public static void command(ByteBuf out, byte[][] args) {
        arrayHeader(out, args.length);
        for (byte[] arg : args) {
            bulk(out, arg);
        }
    }

    public static byte[] encode(RespValue value) {
        ByteBuf buf = new ByteBuf(64);
        write(buf, value);
        return buf.toByteArray();
    }

    public static byte[] encodeCommand(String... args) {
        byte[][] bytes = new byte[args.length][];
        for (int i = 0; i < args.length; i++) {
            bytes[i] = args[i].getBytes(StandardCharsets.UTF_8);
        }
        ByteBuf buf = new ByteBuf(64);
        command(buf, bytes);
        return buf.toByteArray();
    }

    private static byte[] ascii(String s) {
        return s.getBytes(StandardCharsets.US_ASCII);
    }
}
