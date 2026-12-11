package io.github.manishadithya.redis.store;

import java.util.ArrayDeque;

/**
 * A Redis list. ArrayDeque gives O(1) push/pop at both ends (a circular array, no per-node
 * objects, so much less memory and GC pressure than LinkedList). Index-based reads like LRANGE
 * walk an iterator: O(start + count), the same complexity Redis documents for LRANGE.
 */
public final class RedisList extends ArrayDeque<byte[]> {

    public RedisList() {
    }

    /** Shallow copy (elements are immutable byte arrays), used for AOF rewrite snapshots. */
    public RedisList(RedisList other) {
        super(other);
    }
}
