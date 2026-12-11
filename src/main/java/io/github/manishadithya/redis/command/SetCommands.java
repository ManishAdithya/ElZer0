package io.github.manishadithya.redis.command;

import io.github.manishadithya.redis.store.ByteString;
import io.github.manishadithya.redis.store.RedisSet;

import static io.github.manishadithya.redis.command.CommandFlag.WRITE;
import static io.github.manishadithya.redis.command.StringCommands.key;

/** SADD, SREM, SMEMBERS, SISMEMBER, SCARD. */
final class SetCommands {

    private SetCommands() {
    }

    static void register(CommandRegistry r) {
        r.register("sadd", -3, (c, a) -> {
            RedisSet set = c.db().getOrCreateSet(key(a[1]));
            int added = 0;
            for (int i = 2; i < a.length; i++) {
                if (set.add(ByteString.wrap(a[i]))) {
                    added++;
                }
            }
            c.addInteger(added);
        }, WRITE);

        r.register("srem", -3, (c, a) -> {
            ByteString key = key(a[1]);
            RedisSet set = c.db().getSet(key);
            int removed = 0;
            if (set != null) {
                for (int i = 2; i < a.length; i++) {
                    if (set.remove(ByteString.wrap(a[i]))) {
                        removed++;
                    }
                }
                c.db().deleteIfEmpty(key, set);
            }
            if (removed == 0) {
                c.suppressPropagation();
            }
            c.addInteger(removed);
        }, WRITE);

        r.register("smembers", 2, (c, a) -> {
            RedisSet set = c.db().getSet(key(a[1]));
            if (set == null) {
                c.addArrayHeader(0);
                return;
            }
            c.addArrayHeader(set.size());
            for (ByteString member : set) {
                c.addBulk(member.bytes());
            }
        });

        r.register("sismember", 3, (c, a) -> {
            RedisSet set = c.db().getSet(key(a[1]));
            c.addInteger(set != null && set.contains(ByteString.wrap(a[2])) ? 1 : 0);
        });

        r.register("scard", 2, (c, a) -> {
            RedisSet set = c.db().getSet(key(a[1]));
            c.addInteger(set == null ? 0 : set.size());
        });
    }
}
