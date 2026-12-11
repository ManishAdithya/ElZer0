package io.github.manishadithya.redis.command;

import io.github.manishadithya.redis.server.Client;
import io.github.manishadithya.redis.server.PubSub;
import io.github.manishadithya.redis.store.ByteString;

import java.util.ArrayList;
import java.util.List;

import static io.github.manishadithya.redis.command.CommandFlag.PUBSUB;

/** SUBSCRIBE, UNSUBSCRIBE, PSUBSCRIBE, PUNSUBSCRIBE, PUBLISH. */
final class PubSubCommands {

    private static final byte[] SUBSCRIBE = Args.bytes("subscribe");
    private static final byte[] UNSUBSCRIBE = Args.bytes("unsubscribe");
    private static final byte[] PSUBSCRIBE = Args.bytes("psubscribe");
    private static final byte[] PUNSUBSCRIBE = Args.bytes("punsubscribe");

    private PubSubCommands() {
    }

    static void register(CommandRegistry r) {
        // One confirmation reply per channel: ["subscribe", channel, total subscriptions].
        r.register("subscribe", -2, (c, a) -> {
            PubSub ps = c.server().pubSub();
            for (int i = 1; i < a.length; i++) {
                ps.subscribe(c, ByteString.wrap(a[i]));
                confirm(c, SUBSCRIBE, a[i]);
            }
        }, PUBSUB);

        r.register("psubscribe", -2, (c, a) -> {
            PubSub ps = c.server().pubSub();
            for (int i = 1; i < a.length; i++) {
                ps.psubscribe(c, ByteString.wrap(a[i]));
                confirm(c, PSUBSCRIBE, a[i]);
            }
        }, PUBSUB);

        r.register("unsubscribe", -1, (c, a) -> {
            PubSub ps = c.server().pubSub();
            List<ByteString> targets = targets(a, c.subscribedChannels());
            if (targets.isEmpty()) {
                confirm(c, UNSUBSCRIBE, null); // nothing to unsubscribe from: one reply with a nil channel
            }
            for (ByteString ch : targets) {
                ps.unsubscribe(c, ch);
                confirm(c, UNSUBSCRIBE, ch.bytes());
            }
        }, PUBSUB);

        r.register("punsubscribe", -1, (c, a) -> {
            PubSub ps = c.server().pubSub();
            List<ByteString> targets = targets(a, c.subscribedPatterns());
            if (targets.isEmpty()) {
                confirm(c, PUNSUBSCRIBE, null);
            }
            for (ByteString p : targets) {
                ps.punsubscribe(c, p);
                confirm(c, PUNSUBSCRIBE, p.bytes());
            }
        }, PUBSUB);

        r.register("publish", 3, (c, a) ->
                c.addInteger(c.server().pubSub().publish(ByteString.wrap(a[1]), a[2])));
    }

    /** With no arguments, (P)UNSUBSCRIBE means "all of my current subscriptions". */
    private static List<ByteString> targets(byte[][] a, java.util.Set<ByteString> current) {
        List<ByteString> out = new ArrayList<>();
        if (a.length == 1) {
            out.addAll(current);
        } else {
            for (int i = 1; i < a.length; i++) {
                out.add(ByteString.wrap(a[i]));
            }
        }
        return out;
    }

    private static void confirm(Client c, byte[] kind, byte[] name) {
        c.addArrayHeader(3);
        c.addBulk(kind);
        c.addBulk(name);
        c.addInteger(c.subscriptionCount());
    }
}
