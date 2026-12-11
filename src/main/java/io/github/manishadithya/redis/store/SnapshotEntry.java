package io.github.manishadithya.redis.store;

/**
 * One key of a point-in-time copy of the dataset, used by the AOF rewrite.
 *
 * @param value    a private copy of the value (containers are copied, byte[] values are shared
 *                 because they are never mutated in place)
 * @param expireAt absolute deadline in ms, or -1
 */
public record SnapshotEntry(ByteString key, Object value, long expireAt) {
}
