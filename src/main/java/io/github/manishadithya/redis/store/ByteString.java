package io.github.manishadithya.redis.store;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/**
 * An immutable, binary-safe byte string usable as a HashMap key.
 *
 * <p>Redis keys and set/hash members are arbitrary bytes, not text, so they can't be Java
 * Strings (decoding invalid UTF-8 would corrupt them). A raw byte[] can't be a map key either,
 * because arrays use identity equals/hashCode. This wrapper compares contents and caches the
 * hash code, since the same key object is often hashed several times (dict + expires table).
 *
 * <p>The wrapped array is never copied: callers hand over ownership and must not modify it.
 */
public final class ByteString {

    private final byte[] bytes;
    private int hash; // 0 = not computed yet

    private ByteString(byte[] bytes) {
        this.bytes = bytes;
    }

    /** Wraps without copying; the array must not be modified afterwards. */
    public static ByteString wrap(byte[] bytes) {
        return new ByteString(bytes);
    }

    public static ByteString of(String s) {
        return new ByteString(s.getBytes(StandardCharsets.UTF_8));
    }

    public byte[] bytes() {
        return bytes;
    }

    public int length() {
        return bytes.length;
    }

    @Override
    public boolean equals(Object o) {
        if (this == o) {
            return true;
        }
        if (!(o instanceof ByteString other)) {
            return false;
        }
        return hashCode() == other.hashCode() && Arrays.equals(bytes, other.bytes);
    }

    @Override
    public int hashCode() {
        int h = hash;
        if (h == 0) {
            h = Arrays.hashCode(bytes);
            if (h == 0) {
                h = 1; // keep 0 as the "not computed" marker
            }
            hash = h;
        }
        return h;
    }

    @Override
    public String toString() {
        return new String(bytes, StandardCharsets.UTF_8);
    }
}
