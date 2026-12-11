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
