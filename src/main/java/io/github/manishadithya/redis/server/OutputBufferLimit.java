package io.github.manishadithya.redis.server;

import java.util.Locale;

/**
 * One class of {@code client-output-buffer-limit}, with Redis semantics: a client is
 * disconnected as soon as its unsent replies reach {@code hard} bytes, or when they stay at or
 * above {@code soft} bytes for {@code softSeconds} seconds in a row. 0 disables a limit.
 *
 * <p>Why two limits: the hard limit catches a runaway buffer (a huge reply, a subscriber that
 * stopped reading during a PUBLISH storm). The soft limit tolerates a short burst but drops a
 * client that is persistently too slow to keep up.
 */
public record OutputBufferLimit(long hard, long soft, int softSeconds) {

    public static final OutputBufferLimit NONE = new OutputBufferLimit(0, 0, 0);

    public OutputBufferLimit {
        if (hard < 0 || soft < 0 || softSeconds < 0) {
            throw new IllegalArgumentException("output buffer limits can't be negative");
        }
    }

    /**
     * Below this many buffered bytes no limit can trigger, so the reply path only does one
     * comparison per reply in the common case.
     */
    long firstThreshold() {
        long t = Long.MAX_VALUE;
        if (hard > 0) {
            t = hard;
        }
        if (soft > 0) {
            t = Math.min(t, soft);
        }
        return t;
    }

    public String configString() {
        return hard + " " + soft + " " + softSeconds;
    }

    /** Client classes that have their own limit. */
    public enum ClientClass {
        NORMAL, PUBSUB;

        static ClientClass parse(String s) {
            return switch (s.toLowerCase(Locale.ROOT)) {
                case "normal" -> NORMAL;
                case "pubsub" -> PUBSUB;
                default -> throw new IllegalArgumentException("Invalid client class '" + s + "', expected normal or pubsub");
            };
        }
    }
}
