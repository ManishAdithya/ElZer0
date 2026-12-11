package io.github.manishadithya.redis.server;

import io.github.manishadithya.redis.store.ByteString;
import io.github.manishadithya.redis.store.GlobMatcher;

import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

/**
 * Channel and pattern subscriptions.
 *
 * <p>Publishing is fire-and-forget: the message is appended to each subscriber's output buffer
 * (and the subscriber is put on the pending-writes list); nothing is stored, so a client that
 * isn't subscribed at that moment never sees it. Because everything runs on the event-loop
 * thread, PUBLISH can write into other clients' buffers without any locking.
 *
 * <p>A slow subscriber's output buffer grows without bound here. Real Redis enforces
 * "client-output-buffer-limit pubsub" and disconnects such clients.
 */
public final class PubSub {

    private static final byte[] MESSAGE = ascii("message");
    private static final byte[] PMESSAGE = ascii("pmessage");

    private final Map<ByteString, Set<Client>> channels = new HashMap<>();
    private final Map<ByteString, Set<Client>> patterns = new HashMap<>();

    /** Returns false if the client was already subscribed. */
    public boolean subscribe(Client c, ByteString channel) {
        if (!c.channels.add(channel)) {
            return false;
        }
        channels.computeIfAbsent(channel, k -> new LinkedHashSet<>()).add(c);
        return true;
    }

    public boolean unsubscribe(Client c, ByteString channel) {
        if (!c.channels.remove(channel)) {
            return false;
        }
        removeFrom(channels, channel, c);
        return true;
    }

    public boolean psubscribe(Client c, ByteString pattern) {
        if (!c.patterns.add(pattern)) {
            return false;
        }
        patterns.computeIfAbsent(pattern, k -> new LinkedHashSet<>()).add(c);
        return true;
    }

    public boolean punsubscribe(Client c, ByteString pattern) {
        if (!c.patterns.remove(pattern)) {
            return false;
        }
        removeFrom(patterns, pattern, c);
        return true;
    }

    /** Delivers to channel subscribers, then pattern subscribers. Returns the number of deliveries. */
    public int publish(ByteString channel, byte[] message) {
        int receivers = 0;
        Set<Client> subs = channels.get(channel);
        if (subs != null) {
            for (Client c : subs) {
                c.addArrayHeader(3);
                c.addBulk(MESSAGE);
                c.addBulk(channel.bytes());
                c.addBulk(message);
                receivers++;
            }
        }
        if (!patterns.isEmpty()) {
            for (Map.Entry<ByteString, Set<Client>> e : patterns.entrySet()) {
                if (!GlobMatcher.matches(e.getKey().bytes(), channel.bytes())) {
                    continue;
                }
                for (Client c : e.getValue()) {
                    c.addArrayHeader(4);
                    c.addBulk(PMESSAGE);
                    c.addBulk(e.getKey().bytes());
                    c.addBulk(channel.bytes());
                    c.addBulk(message);
                    receivers++;
                }
            }
        }
        return receivers;
    }

    /** Disconnect cleanup, so we never write to a closed client. */
    void removeClient(Client c) {
        for (ByteString ch : c.channels) {
            removeFrom(channels, ch, c);
        }
        for (ByteString p : c.patterns) {
            removeFrom(patterns, p, c);
        }
        c.channels.clear();
        c.patterns.clear();
    }

    public int channelCount() {
        return channels.size();
    }

    private static void removeFrom(Map<ByteString, Set<Client>> map, ByteString key, Client c) {
        Set<Client> subs = map.get(key);
        if (subs != null) {
            subs.remove(c);
            if (subs.isEmpty()) {
                map.remove(key); // don't leak empty entries for one-off channel names
            }
        }
    }

    private static byte[] ascii(String s) {
        return s.getBytes(StandardCharsets.US_ASCII);
    }
}
