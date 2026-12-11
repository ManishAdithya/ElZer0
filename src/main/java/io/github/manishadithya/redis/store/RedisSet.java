package io.github.manishadithya.redis.store;

import java.util.HashSet;

/** A Redis set of unique members. */
public final class RedisSet extends HashSet<ByteString> {

    public RedisSet() {
    }

    /** Shallow copy (members are immutable), used for AOF rewrite snapshots. */
    public RedisSet(RedisSet other) {
        super(other);
    }
}
