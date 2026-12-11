package io.github.manishadithya.redis.protocol;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;

/**
 * A growable byte buffer with independent read and write positions, used for every
 * client's query (input) buffer and reply (output) buffer.
 *
 * <pre>
 *   +-------------------+------------------+------------------+
 *   | already consumed  |  readable bytes  |  writable space  |
 *   +-------------------+------------------+------------------+
 *   0             readIndex          writeIndex          capacity
 * </pre>
 *
 * Why not just use {@link java.nio.ByteBuffer}? A ByteBuffer has a single position and
 * needs flip()/compact() every time you switch between filling and draining it, which is
 * error-prone when a socket read can stop in the middle of a command. Keeping two indices
 * means the parser simply moves {@code readIndex} forward as it consumes complete commands
 * and the network code moves {@code writeIndex} forward as bytes arrive.
 *
 * <p>Space is reclaimed lazily: consumed bytes at the front are only discarded (by shifting
 * the unread tail to index 0) when we actually need room <em>and</em> the shift is cheap, and
 * the array doubles in size otherwise. See {@link #ensureWritable} for why "cheap" matters.
 */
public final class ByteBuf {

    private static final byte[] DIGITS = "0123456789".getBytes(StandardCharsets.US_ASCII);

    private byte[] data;
    private int readIndex;
    private int writeIndex;
    /** NIO view over {@link #data}, reused for every socket read/write instead of wrapping each time. */
    private ByteBuffer view;

    public ByteBuf(int initialCapacity) {
        this.data = new byte[Math.max(16, initialCapacity)];
    }

    public byte[] array() {
        return data;
    }

    public int capacity() {
        return data.length;
    }

    public int readIndex() {
        return readIndex;
    }

    public int writeIndex() {
        return writeIndex;
    }

    public int readableBytes() {
        return writeIndex - readIndex;
    }

    public boolean isReadable() {
        return writeIndex > readIndex;
    }

    public int writableBytes() {
        return data.length - writeIndex;
    }

    public byte getByte(int index) {
        return data[index];
    }

    public void advanceReader(int n) {
        if (n < 0 || readIndex + n > writeIndex) {
            throw new IndexOutOfBoundsException("advanceReader(" + n + ") with " + readableBytes() + " readable");
        }
        readIndex += n;
        if (readIndex == writeIndex) {
            // Everything has been consumed: rewind for free instead of copying later.
            readIndex = 0;
            writeIndex = 0;
        }
    }

    /** Called after a socket read put {@code n} new bytes directly into {@link #array()}. */
    public void advanceWriter(int n) {
        if (n < 0 || writeIndex + n > data.length) {
            throw new IndexOutOfBoundsException("advanceWriter(" + n + ")");
        }
        writeIndex += n;
    }

    public void clear() {
        readIndex = 0;
        writeIndex = 0;
    }

    /**
     * Guarantees room for {@code n} more bytes, by either compacting (moving the unread bytes
     * to index 0) or growing (doubling, so appends stay amortised O(1)).
     *
     * <p>Compaction only happens when it moves no more bytes than it frees
     * ({@code readable <= readIndex}). Profiling found the naive rule ("compact whenever that
     * makes room") eating a third of the event loop's CPU: a client receiving big LRANGE
     * replies faster than its socket drained them kept a large unsent backlog in its output
     * buffer, and every new reply shifted that whole backlog forward again. With this rule, each
     * byte is moved at most about as many times as the buffer doubled, so the cost stays linear.
     */
    public void ensureWritable(int n) {
        if (data.length - writeIndex >= n) {
            return;
        }
        int readable = readableBytes();
        if (readIndex > 0 && readable <= readIndex && data.length - readable >= n) {
            System.arraycopy(data, readIndex, data, 0, readable);
        } else {
            long wanted = Math.max((long) data.length * 2, (long) readable + n);
            if (wanted > Integer.MAX_VALUE - 8) {
                wanted = Integer.MAX_VALUE - 8;
                if (wanted < (long) readable + n) {
                    throw new OutOfMemoryError("ByteBuf cannot grow beyond 2GB");
                }
            }
            byte[] bigger = new byte[(int) wanted];
            System.arraycopy(data, readIndex, bigger, 0, readable);
            data = bigger;
            view = null;
        }
        readIndex = 0;
        writeIndex = readable;
    }

    /**
     * If the buffer is empty and has grown past {@code maxIdleCapacity} (e.g. after one huge
     * value), give the memory back. Prevents a single big request from pinning megabytes
     * per connection forever. Redis does the same ("query buffer resize" in clientsCron).
     */
    public void shrinkIfIdle(int maxIdleCapacity, int newCapacity) {
        if (!isReadable() && data.length > maxIdleCapacity) {
            data = new byte[newCapacity];
            view = null;
            clear();
        }
    }

    /**
     * The writable region as a ByteBuffer, for {@code channel.read()}. The same ByteBuffer object
     * is reused (only its position and limit move) until the backing array is replaced, which
     * removes one allocation per socket read. Call {@link #advanceWriter} with the bytes read.
     */
    public ByteBuffer nioWritable() {
        ByteBuffer v = view();
        v.limit(data.length).position(writeIndex);
        return v;
    }

    /** The readable region as a ByteBuffer, for {@code channel.write()}. Call {@link #advanceReader} after. */
    public ByteBuffer nioReadable() {
        ByteBuffer v = view();
        v.limit(writeIndex).position(readIndex);
        return v;
    }

    private ByteBuffer view() {
        if (view == null) {
            view = ByteBuffer.wrap(data);
        }
        return view;
    }

    public int indexOf(byte b, int from) {
        for (int i = from; i < writeIndex; i++) {
            if (data[i] == b) {
                return i;
            }
        }
        return -1;
    }

    /** Returns the index of the '\r' of the first "\r\n" at or after {@code from}, or -1. */
    public int indexOfCrlf(int from) {
        int last = writeIndex - 1;
        for (int i = from; i < last; i++) {
            if (data[i] == '\r' && data[i + 1] == '\n') {
                return i;
            }
        }
        return -1;
    }

    public byte[] readBytes(int n) {
        byte[] out = new byte[n];
        System.arraycopy(data, readIndex, out, 0, n);
        advanceReader(n);
        return out;
    }

    public byte[] toByteArray() {
        byte[] out = new byte[readableBytes()];
        System.arraycopy(data, readIndex, out, 0, out.length);
        return out;
    }

    // ---------------------------------------------------------------- writers

    public void writeByte(int b) {
        ensureWritable(1);
        data[writeIndex++] = (byte) b;
    }

    public void writeBytes(byte[] src) {
        writeBytes(src, 0, src.length);
    }

    public void writeBytes(byte[] src, int offset, int length) {
        ensureWritable(length);
        System.arraycopy(src, offset, data, writeIndex, length);
        writeIndex += length;
    }

    public void writeBytes(ByteBuf other) {
        writeBytes(other.data, other.readIndex, other.readableBytes());
    }

    /** Writes a string assumed to be plain ASCII (protocol keywords, error messages). */
    public void writeAscii(String s) {
        int len = s.length();
        ensureWritable(len);
        for (int i = 0; i < len; i++) {
            data[writeIndex++] = (byte) s.charAt(i);
        }
    }

    public void writeCrlf() {
        ensureWritable(2);
        data[writeIndex++] = '\r';
        data[writeIndex++] = '\n';
    }

    /**
     * Writes {@code v} as decimal ASCII digits without creating a String
     * (Long.toString would allocate on every integer reply / length header).
     */
    public void writeLong(long v) {
        if (v == Long.MIN_VALUE) {
            writeAscii("-9223372036854775808");
            return;
        }
        ensureWritable(20);
        if (v < 0) {
            data[writeIndex++] = '-';
            v = -v;
        }
        int digits = 1;
        for (long t = v; t >= 10; t /= 10) {
            digits++;
        }
        int pos = writeIndex + digits;
        writeIndex = pos;
        do {
            data[--pos] = DIGITS[(int) (v % 10)];
            v /= 10;
        } while (v != 0);
    }

    @Override
    public String toString() {
        return new String(data, readIndex, readableBytes(), StandardCharsets.UTF_8);
    }
}
