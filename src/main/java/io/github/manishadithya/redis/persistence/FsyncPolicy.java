package io.github.manishadithya.redis.persistence;

import java.util.Locale;

/**
 * When the AOF is forced from the OS page cache to the disk (fsync).
 *
 * <p>write() only hands bytes to the kernel; they survive a crash of <em>this process</em>
 * but not a power loss or kernel panic. fsync() makes them durable but costs a disk flush
 * (anywhere from ~0.1 ms on NVMe to many ms on spinning disks or cloud volumes).
 * <ul>
 *   <li>{@link #ALWAYS}: fsync after every event-loop iteration, before replying. No acknowledged
 *       write is ever lost, but throughput is bounded by disk flush latency.</li>
 *   <li>{@link #EVERYSEC} (default): a background thread fsyncs once per second. At most ~1 s of
 *       writes can be lost on power failure; the event loop never waits on the disk.</li>
 *   <li>{@link #NO}: never fsync explicitly; the OS flushes when it likes (typically within
 *       ~30 s on Linux). Fastest, weakest.</li>
 * </ul>
 */
public enum FsyncPolicy {
    ALWAYS, EVERYSEC, NO;

    public static FsyncPolicy parse(String s) {
        return switch (s.toLowerCase(Locale.ROOT)) {
            case "always" -> ALWAYS;
            case "everysec" -> EVERYSEC;
            case "no" -> NO;
            default -> throw new IllegalArgumentException("appendfsync must be always, everysec or no");
        };
    }

    public String configName() {
        return name().toLowerCase(Locale.ROOT);
    }
}
