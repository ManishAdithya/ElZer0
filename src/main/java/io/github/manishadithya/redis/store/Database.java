package io.github.manishadithya.redis.store;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.SplittableRandom;
import java.util.function.LongSupplier;

/**
 * The keyspace: key -> value, plus a separate table of expiry deadlines.
 *
 * <p>Values are plain Java objects, and the Java type <em>is</em> the Redis type:
 * <pre>
 *   string -> byte[]
 *   list   -> RedisList  (ArrayDeque of byte[])
 *   hash   -> RedisHash  (HashMap of ByteString -> byte[])
 *   set    -> RedisSet   (HashSet of ByteString)
 * </pre>
 * Type checks are just {@code instanceof}; a mismatch throws {@link WrongTypeException}.
 * String values are treated as immutable (every write stores a new array), which matters for
 * the AOF rewrite: a snapshot can share them without copying.
 *
 * <h2>Expiry: lazy + active, like Redis</h2>
 * <b>Lazy</b>: every lookup checks the key's deadline first and deletes it if it has passed,
 * so a client can never observe an expired key. Cheap, but a key that is never touched again
 * would sit in memory forever.
 * <br><b>Active</b>: {@link #activeExpireCycle} runs from the server cron, samples random keys
 * that have a TTL and deletes the expired ones, reclaiming memory for keys nobody reads.
 *
 * <p>Not thread-safe by design: only the event-loop thread touches it.
 */
public final class Database {

    /** Keys sampled per round of active expiry (Redis: ACTIVE_EXPIRE_CYCLE_KEYS_PER_LOOP). */
    static final int EXPIRE_SAMPLE_SIZE = 20;

    private final HashMap<ByteString, Object> dict = new HashMap<>();
    private final ExpireTable expires = new ExpireTable();
    private final LongSupplier clock;
    private final SplittableRandom random = new SplittableRandom();
    private long expiredKeys;

    public Database(LongSupplier clock) {
        this.clock = clock;
    }

    public Database() {
        this(System::currentTimeMillis);
    }

    public long now() {
        return clock.getAsLong();
    }

    /** Number of keys, including expired keys not yet reclaimed (same as Redis's DBSIZE). */
    public int size() {
        return dict.size();
    }

    public int volatileKeyCount() {
        return expires.size();
    }

    /** Total keys removed because their TTL passed (lazily or actively). */
    public long expiredKeys() {
        return expiredKeys;
    }

    // ------------------------------------------------------------------ lookups

    /** Returns the value, or null if the key doesn't exist (or just expired). */
    public Object get(ByteString key) {
        if (expireIfNeeded(key)) {
            return null;
        }
        return dict.get(key);
    }

    public boolean exists(ByteString key) {
        return get(key) != null;
    }

    /** String value, null if missing, WRONGTYPE if the key holds another type. */
    public byte[] getString(ByteString key) {
        Object v = get(key);
        if (v == null || v instanceof byte[]) {
            return (byte[]) v;
        }
        throw new WrongTypeException();
    }

    public RedisList getList(ByteString key) {
        return typed(key, RedisList.class);
    }

    public RedisHash getHash(ByteString key) {
        return typed(key, RedisHash.class);
    }

    public RedisSet getSet(ByteString key) {
        return typed(key, RedisSet.class);
    }

    public RedisList getOrCreateList(ByteString key) {
        RedisList list = getList(key);
        if (list == null) {
            list = new RedisList();
            dict.put(key, list);
        }
        return list;
    }

    public RedisHash getOrCreateHash(ByteString key) {
        RedisHash hash = getHash(key);
        if (hash == null) {
            hash = new RedisHash();
            dict.put(key, hash);
        }
        return hash;
    }

    public RedisSet getOrCreateSet(ByteString key) {
        RedisSet set = getSet(key);
        if (set == null) {
            set = new RedisSet();
            dict.put(key, set);
        }
        return set;
    }

    /** Value of the given type, null if the key is missing, WRONGTYPE if it holds another type. */
    private <T> T typed(ByteString key, Class<T> type) {
        Object v = get(key);
        if (v == null) {
            return null;
        }
        if (type.isInstance(v)) {
            return type.cast(v);
        }
        throw new WrongTypeException();
    }

    /** Redis never stores empty containers: popping/removing the last element deletes the key. */
    public void deleteIfEmpty(ByteString key, java.util.Collection<?> container) {
        if (container.isEmpty()) {
            removeKey(key);
        }
    }

    public void deleteIfEmpty(ByteString key, Map<?, ?> container) {
        if (container.isEmpty()) {
            removeKey(key);
        }
    }

    /** The name TYPE reports for a stored value. */
    public static String typeName(Object value) {
        return switch (value) {
            case null -> "none";
            case byte[] b -> "string";
            case RedisList l -> "list";
            case RedisHash h -> "hash";
            case RedisSet s -> "set";
            default -> throw new IllegalStateException("unknown value type " + value.getClass());
        };
    }

    /** Lazy expiry: deletes the key if its deadline has passed. Returns true if it did. */
    private boolean expireIfNeeded(ByteString key) {
        long when = expires.get(key);
        if (when < 0 || when > now()) {
            return false;
        }
        removeKey(key);
        expiredKeys++;
        return true;
    }

    // ------------------------------------------------------------------ writes

    /** SET semantics: replaces any value and clears any TTL. */
    public void setString(ByteString key, byte[] value) {
        dict.put(key, value);
        expires.remove(key);
    }

    /** Stores a value and keeps the key's existing TTL (INCR, creating containers, ...). */
    public void put(ByteString key, Object value) {
        dict.put(key, value);
    }

    public boolean delete(ByteString key) {
        if (expireIfNeeded(key)) {
            return false;
        }
        return removeKey(key);
    }

    private boolean removeKey(ByteString key) {
        if (dict.remove(key) == null) {
            return false;
        }
        expires.remove(key);
        return true;
    }

    public void clear() {
        dict.clear();
        expires.clear();
    }

    // ------------------------------------------------------------------ TTL

    /** Absolute deadline in ms, or -1 if the key has no TTL. Caller must check the key exists. */
    public long getExpireAt(ByteString key) {
        return expires.get(key);
    }

    /**
     * Sets an absolute deadline. A deadline in the past deletes the key immediately, as Redis
     * does. Returns false if the key does not exist.
     */
    public boolean setExpireAt(ByteString key, long whenMs) {
        if (get(key) == null) {
            return false;
        }
        if (whenMs <= now()) {
            removeKey(key);
            expiredKeys++;
        } else {
            expires.put(key, whenMs);
        }
        return true;
    }

    /** Removes the TTL. Returns true if the key existed and had one. */
    public boolean persist(ByteString key) {
        if (get(key) == null) {
            return false;
        }
        return expires.remove(key);
    }

    /**
     * Active expiry, Redis's adaptive sampling algorithm:
     * <ol>
     *   <li>Pick 20 random keys from the set of keys that have a TTL.</li>
     *   <li>Delete the ones whose deadline has passed.</li>
     *   <li>If more than 25% of the sample was expired, there are probably many more expired
     *       keys, so go back to step 1. Otherwise stop: the expired fraction is low enough.</li>
     * </ol>
     * This is probabilistic: it keeps the share of expired-but-unreclaimed keys below roughly
     * 25% without ever scanning the whole keyspace. The time budget stops it from blocking the
     * event loop when a huge batch of keys expires at once; work left over simply continues
     * on the next cron tick.
     *
     * @return number of keys deleted
     */
    public int activeExpireCycle(long timeBudgetNanos) {
        long start = System.nanoTime();
        int deleted = 0;
        int rounds = 0;
        while (expires.size() > 0) {
            int sample = Math.min(expires.size(), EXPIRE_SAMPLE_SIZE);
            int expiredInSample = 0;
            long now = now();
            for (int i = 0; i < sample && expires.size() > 0; i++) {
                ExpireTable.Entry e = expires.random(random);
                if (e.deadline <= now) {
                    removeKey(e.key);
                    expiredKeys++;
                    expiredInSample++;
                }
            }
            deleted += expiredInSample;
            if (expiredInSample * 4 <= sample) {
                break; // <= 25% of the sample was stale: good enough
            }
            // Checking the clock costs a little, so only do it every 16 rounds (Redis does the same).
            if ((++rounds & 15) == 0 && System.nanoTime() - start > timeBudgetNanos) {
                break;
            }
        }
        return deleted;
    }

    // ------------------------------------------------------------------ iteration

    /** Keys matching a glob pattern, skipping expired ones (KEYS). O(N): blocks the server on big datasets. */
    public List<ByteString> keys(byte[] pattern) {
        boolean all = pattern.length == 1 && pattern[0] == '*';
        long now = now();
        List<ByteString> out = new ArrayList<>();
        for (ByteString key : dict.keySet()) {
            long when = expires.get(key);
            if (when >= 0 && when <= now) {
                continue;
            }
            if (all || GlobMatcher.matches(pattern, key.bytes())) {
                out.add(key);
            }
        }
        return out;
    }

    /**
     * A point-in-time copy of the whole dataset, for the background AOF rewrite.
     *
     * <p>Real Redis calls fork(): the child process gets a copy-on-write view of memory for free
     * and serializes it while the parent keeps serving. The JVM can't fork, so we pay for an
     * explicit copy instead, on the event-loop thread (the only thread allowed to read the
     * live collections). It is a <em>shallow</em> copy: container structures are duplicated
     * but the byte[] values inside are shared, which is safe because stored values are never
     * mutated in place. The expensive part (encoding and writing to disk) then happens on a
     * background thread without touching live data. Trade-off: the copy is O(keys + elements)
     * and briefly pauses the server, and needs extra memory for the copied structures.
     */
    public java.util.List<SnapshotEntry> snapshot() {
        long now = now();
        java.util.List<SnapshotEntry> out = new ArrayList<>(dict.size());
        for (Map.Entry<ByteString, Object> e : dict.entrySet()) {
            long when = expires.get(e.getKey());
            if (when >= 0 && when <= now) {
                continue; // already expired: don't resurrect it in the new file
            }
            Object v = e.getValue();
            Object copy = switch (v) {
                case byte[] b -> b;
                case RedisList l -> new RedisList(l);
                case RedisHash h -> new RedisHash(h);
                case RedisSet s -> new RedisSet(s);
                default -> throw new IllegalStateException("unknown value type " + v.getClass());
            };
            out.add(new SnapshotEntry(e.getKey(), copy, when));
        }
        return out;
    }
}
