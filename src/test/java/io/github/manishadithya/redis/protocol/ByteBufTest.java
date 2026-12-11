package io.github.manishadithya.redis.protocol;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ByteBufTest {

    @Test
    void compactsBeforeGrowing() {
        ByteBuf buf = new ByteBuf(16);
        buf.writeBytes("0123456789abcdef".getBytes(StandardCharsets.US_ASCII));
        buf.advanceReader(10);
        int capacity = buf.capacity();
        buf.ensureWritable(8); // 6 unread + 8 fits in 16 once consumed bytes are dropped
        assertEquals(capacity, buf.capacity());
        assertEquals(0, buf.readIndex());
        assertEquals("abcdef", buf.toString());
    }

    @Test
    void doesNotShiftALargeBacklogJustToMakeRoom() {
        // 100 consumed bytes, 1000 unread: moving 1000 bytes to free only 100 would have to be
        // repeated on every append, so the buffer grows instead (one copy, then lots of headroom).
        ByteBuf buf = new ByteBuf(1100);
        buf.writeBytes(new byte[1100]);
        buf.advanceReader(100);
        buf.ensureWritable(50);
        assertTrue(buf.capacity() >= 2200, "doubled instead of compacting: " + buf.capacity());
        assertEquals(1000, buf.readableBytes());
    }

    @Test
    void nioViewsTrackIndices() {
        ByteBuf buf = new ByteBuf(16);
        buf.writeAscii("hello");
        buf.advanceReader(1);
        java.nio.ByteBuffer r = buf.nioReadable();
        assertEquals(1, r.position());
        assertEquals(5, r.limit());
        java.nio.ByteBuffer w = buf.nioWritable();
        assertEquals(5, w.position());
        assertEquals(buf.capacity(), w.limit());
        w.put((byte) '!');
        buf.advanceWriter(1);
        assertEquals("ello!", buf.toString());
    }

    @Test
    void growsWhenCompactingIsNotEnough() {
        ByteBuf buf = new ByteBuf(16);
        buf.writeBytes(new byte[100]);
        assertTrue(buf.capacity() >= 100);
        assertEquals(100, buf.readableBytes());
    }

    @Test
    void rewindsWhenFullyConsumed() {
        ByteBuf buf = new ByteBuf(16);
        buf.writeAscii("hello");
        buf.advanceReader(5);
        assertEquals(0, buf.readIndex());
        assertEquals(0, buf.writeIndex());
    }

    @Test
    void writesLongs() {
        ByteBuf buf = new ByteBuf(16);
        buf.writeLong(-1234567890123L);
        assertEquals("-1234567890123", buf.toString());
    }
}
