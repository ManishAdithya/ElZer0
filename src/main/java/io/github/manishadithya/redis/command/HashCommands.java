package io.github.manishadithya.redis.command;

import io.github.manishadithya.redis.RedisException;
import io.github.manishadithya.redis.store.ByteString;
import io.github.manishadithya.redis.store.RedisHash;

import java.util.Map;

import static io.github.manishadithya.redis.command.CommandFlag.WRITE;
import static io.github.manishadithya.redis.command.StringCommands.key;

/** HSET, HGET, HGETALL, HDEL, HEXISTS, HLEN. */
final class HashCommands {

    private HashCommands() {
    }

    static void register(CommandRegistry r) {
        r.register("hset", -4, (c, a) -> {
            if ((a.length - 2) % 2 != 0) {
                throw new RedisException("ERR wrong number of arguments for 'hset' command");
            }
            RedisHash hash = c.db().getOrCreateHash(key(a[1]));
            int added = 0;
            for (int i = 2; i < a.length; i += 2) {
                if (hash.put(ByteString.wrap(a[i]), a[i + 1]) == null) {
                    added++;
                }
            }
            c.addInteger(added); // number of NEW fields, updates don't count
        }, WRITE);

        r.register("hget", 3, (c, a) -> {
            RedisHash hash = c.db().getHash(key(a[1]));
            c.addBulk(hash == null ? null : hash.get(ByteString.wrap(a[2])));
        });

        r.register("hgetall", 2, (c, a) -> {
            RedisHash hash = c.db().getHash(key(a[1]));
            if (hash == null) {
                c.addArrayHeader(0);
                return;
            }
            c.addArrayHeader(hash.size() * 2); // RESP2: flat [field, value, field, value, ...]
            for (Map.Entry<ByteString, byte[]> e : hash.entrySet()) {
                c.addBulk(e.getKey().bytes());
                c.addBulk(e.getValue());
            }
        });

        r.register("hdel", -3, (c, a) -> {
            ByteString key = key(a[1]);
            RedisHash hash = c.db().getHash(key);
            int removed = 0;
            if (hash != null) {
                for (int i = 2; i < a.length; i++) {
                    if (hash.remove(ByteString.wrap(a[i])) != null) {
                        removed++;
                    }
                }
                c.db().deleteIfEmpty(key, hash);
            }
            if (removed == 0) {
                c.suppressPropagation();
            }
            c.addInteger(removed);
        }, WRITE);

        r.register("hexists", 3, (c, a) -> {
            RedisHash hash = c.db().getHash(key(a[1]));
            c.addInteger(hash != null && hash.containsKey(ByteString.wrap(a[2])) ? 1 : 0);
        });

        r.register("hlen", 2, (c, a) -> {
            RedisHash hash = c.db().getHash(key(a[1]));
            c.addInteger(hash == null ? 0 : hash.size());
        });
    }
}
