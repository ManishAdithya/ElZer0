package io.github.manishadithya.redis.store;

import java.util.HashMap;

/** A Redis hash: field -> value. */
public final class RedisHash extends HashMap<ByteString, byte[]> {

    public RedisHash() {
    }

    /** Shallow copy (keys and values are immutable), used for AOF rewrite snapshots. */
    public RedisHash(RedisHash other) {
        super(other);
    }
}
