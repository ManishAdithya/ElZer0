package io.github.manishadithya.redis.store;

import io.github.manishadithya.redis.RedisException;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.atomic.AtomicLong;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class DatabaseTest {

    /** A controllable clock: expiry tests don't sleep, they move time forward. */
    private final AtomicLong now = new AtomicLong(1_000_000);
    private final Database db = new Database(now::get);

    private static ByteString k(String s) {
        return ByteString.of(s);
    }

    private static byte[] v(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }

    @Test
    void setGetDelete() {
        db.setString(k("a"), v("1"));
        assertArrayEquals(v("1"), db.getString(k("a")));
        assertTrue(db.exists(k("a")));
        assertTrue(db.delete(k("a")));
        assertFalse(db.delete(k("a")));
        assertNull(db.getString(k("a")));
    }

    @Test
    void keysAreComparedByContentNotIdentity() {
        db.setString(ByteString.wrap(v("key")), v("x"));
        assertArrayEquals(v("x"), db.getString(ByteString.wrap(v("key"))));
    }

    @Test
    void getStringOnOtherTypeIsWrongType() {
        db.put(k("l"), new Object());
        RedisException e = assertThrows(RedisException.class, () -> db.getString(k("l")));
        assertEquals(WrongTypeException.MESSAGE, e.getMessage());
    }

    @Test
    void lazyExpiryHidesAndDeletesKeyOnAccess() {
        db.setString(k("a"), v("1"));
        db.setExpireAt(k("a"), now.get() + 100);
        now.addAndGet(99);
        assertTrue(db.exists(k("a")));
        now.addAndGet(1); // deadline reached
        assertEquals(1, db.size(), "not yet reclaimed: nobody touched it");
        assertNull(db.get(k("a")));
        assertEquals(0, db.size(), "access deleted it");
        assertEquals(1, db.expiredKeys());
    }

    @Test
    void setClearsTtlButPutKeepsIt() {
        db.setString(k("a"), v("1"));
        db.setExpireAt(k("a"), now.get() + 100);
        db.put(k("a"), v("2"));
        assertEquals(now.get() + 100, db.getExpireAt(k("a")));
        db.setString(k("a"), v("3"));
        assertEquals(-1, db.getExpireAt(k("a")));
    }

    @Test
    void expireInThePastDeletesImmediately() {
        db.setString(k("a"), v("1"));
        assertTrue(db.setExpireAt(k("a"), now.get() - 1));
        assertEquals(0, db.size());
        assertFalse(db.setExpireAt(k("missing"), now.get() + 1000));
    }

    @Test
    void persistRemovesTtl() {
        db.setString(k("a"), v("1"));
        assertFalse(db.persist(k("a")), "no TTL to remove");
        db.setExpireAt(k("a"), now.get() + 100);
        assertTrue(db.persist(k("a")));
        now.addAndGet(1000);
        assertTrue(db.exists(k("a")));
    }

    @Test
    void keysSkipsExpiredAndMatchesPattern() {
        db.setString(k("user:1"), v("a"));
        db.setString(k("user:2"), v("b"));
        db.setString(k("order:1"), v("c"));
        db.setExpireAt(k("user:2"), now.get() + 10);
        now.addAndGet(10);
        Set<String> keys = db.keys(v("user:*")).stream().map(ByteString::toString).collect(Collectors.toSet());
        assertEquals(Set.of("user:1"), keys);
        assertEquals(2, db.keys(v("*")).size());
    }

    @Test
    void activeExpiryReclaimsKeysNobodyReads() {
        for (int i = 0; i < 1000; i++) {
            db.setString(k("tmp:" + i), v("x"));
            db.setExpireAt(k("tmp:" + i), now.get() + 50);
        }
        for (int i = 0; i < 100; i++) {
            db.setString(k("long:" + i), v("x"));
            db.setExpireAt(k("long:" + i), now.get() + 1_000_000);
        }
        for (int i = 0; i < 100; i++) {
            db.setString(k("plain:" + i), v("x"));
        }
        now.addAndGet(100);

        // Each cycle stops once a sample is mostly live keys, so run it like the cron would.
        for (int tick = 0; tick < 200 && db.size() > 200; tick++) {
            db.activeExpireCycle(Long.MAX_VALUE);
        }
        assertEquals(200, db.size(), "all 1000 expired keys reclaimed without any lookups");
        assertEquals(100, db.volatileKeyCount());
        assertEquals(1000, db.expiredKeys());
    }

    @Test
    void activeExpiryStopsEarlyWhenFewKeysAreExpired() {
        for (int i = 0; i < 1000; i++) {
            db.setString(k("k" + i), v("x"));
            db.setExpireAt(k("k" + i), now.get() + (i < 10 ? 1 : 1_000_000));
        }
        now.addAndGet(5);
        // Only 1% of keys are expired, so one cycle should look at a single sample and stop.
        int deleted = db.activeExpireCycle(Long.MAX_VALUE);
        assertTrue(deleted <= Database.EXPIRE_SAMPLE_SIZE);
    }

    @Test
    void expireTableSwapRemoveKeepsIndexConsistent() {
        ExpireTable t = new ExpireTable();
        for (int i = 0; i < 100; i++) {
            t.put(k("k" + i), i);
        }
        for (int i = 0; i < 100; i += 3) {
            assertTrue(t.remove(k("k" + i)));
        }
        assertEquals(66, t.size());
        Set<String> seen = new HashSet<>();
        java.util.SplittableRandom rnd = new java.util.SplittableRandom(1);
        for (int i = 0; i < 5000; i++) {
            ExpireTable.Entry e = t.random(rnd);
            assertEquals(e.deadline, t.get(e.key));
            seen.add(e.key.toString());
        }
        assertEquals(66, seen.size(), "random sampling reaches every remaining entry");
        for (int i = 0; i < 100; i++) {
            assertEquals(i % 3 == 0 ? -1 : i, t.get(k("k" + i)));
        }
    }
}
