package io.github.manishadithya.redis.store;

import java.util.Arrays;
import java.util.HashMap;
import java.util.random.RandomGenerator;

/**
 * Deadlines (absolute unix time in ms) for keys that have a TTL. This is Redis's "expires" dict.
 *
 * <p>Active expiry needs to pick <em>random</em> keys that have a TTL, quickly. A HashMap can't
 * do that: there's no O(1) "give me a random entry". So entries live in two structures:
 * <ul>
 *   <li>a HashMap key -> entry, for O(1) lookup by key, and</li>
 *   <li>a dense array of the same entries, for O(1) random sampling by index.</li>
 * </ul>
 * Removal from the array is O(1) with "swap with the last element and shrink". Each entry
 * remembers its own array slot so the swap can fix up the moved entry's index.
 */
final class ExpireTable {

    static final class Entry {
        final ByteString key;
        long deadline;
        int slot;

        Entry(ByteString key, long deadline, int slot) {
            this.key = key;
            this.deadline = deadline;
            this.slot = slot;
        }
    }

    private final HashMap<ByteString, Entry> byKey = new HashMap<>();
    private Entry[] slots = new Entry[16];
    private int size;

    int size() {
        return size;
    }

    /** Deadline for {@code key}, or -1 if it has no TTL. */
    long get(ByteString key) {
        if (size == 0) {
            return -1; // fast path: most datasets have few or no TTLs
        }
        Entry e = byKey.get(key);
        return e == null ? -1 : e.deadline;
    }

    void put(ByteString key, long deadline) {
        Entry e = byKey.get(key);
        if (e != null) {
            e.deadline = deadline;
            return;
        }
        if (size == slots.length) {
            slots = Arrays.copyOf(slots, size * 2);
        }
        e = new Entry(key, deadline, size);
        slots[size++] = e;
        byKey.put(key, e);
    }

    boolean remove(ByteString key) {
        if (size == 0) {
            return false;
        }
        Entry e = byKey.remove(key);
        if (e == null) {
            return false;
        }
        // Swap-remove: move the last entry into the hole, keeping the array dense.
        int last = --size;
        Entry moved = slots[last];
        slots[e.slot] = moved;
        moved.slot = e.slot;
        slots[last] = null;
        return true;
    }

    Entry random(RandomGenerator rnd) {
        return slots[rnd.nextInt(size)];
    }

    void clear() {
        byKey.clear();
        slots = new Entry[16];
        size = 0;
    }
}
