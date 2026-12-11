package io.github.manishadithya.redis.command;

import io.github.manishadithya.redis.RedisException;
import io.github.manishadithya.redis.server.Client;
import io.github.manishadithya.redis.store.ByteString;
import io.github.manishadithya.redis.store.Database;

import static io.github.manishadithya.redis.command.CommandFlag.WRITE;

/** SET, GET, INCR, DECR, INCRBY, DECRBY, MGET, MSET, STRLEN. */
final class StringCommands {

    private StringCommands() {
    }

    static void register(CommandRegistry r) {
        r.register("set", -3, StringCommands::set, WRITE);
        r.register("get", 2, (c, a) -> c.addBulk(c.db().getString(key(a[1]))));
        r.register("strlen", 2, (c, a) -> {
            byte[] v = c.db().getString(key(a[1]));
            c.addInteger(v == null ? 0 : v.length);
        });
        r.register("incr", 2, (c, a) -> incrBy(c, a[1], 1), WRITE);
        r.register("decr", 2, (c, a) -> incrBy(c, a[1], -1), WRITE);
        r.register("incrby", 3, (c, a) -> incrBy(c, a[1], Args.parseLong(a[2])), WRITE);
        r.register("decrby", 3, (c, a) -> {
            long by = Args.parseLong(a[2]);
            if (by == Long.MIN_VALUE) {
                throw new RedisException("ERR decrement would overflow");
            }
            incrBy(c, a[1], -by);
        }, WRITE);
        r.register("mget", -2, StringCommands::mget);
        r.register("mset", -3, StringCommands::mset, WRITE);
    }

    static ByteString key(byte[] arg) {
        return ByteString.wrap(arg);
    }

    /**
     * SET key value [NX | XX] [GET] [EX seconds | PX ms | EXAT unix-s | PXAT unix-ms | KEEPTTL]
     */
    private static void set(Client c, byte[][] a) {
        boolean nx = false;
        boolean xx = false;
        boolean get = false;
        boolean keepTtl = false;
        long expireAt = -1; // absolute deadline in ms, -1 = none
        String expireOpt = null;
        Database db = c.db();

        for (int i = 3; i < a.length; i++) {
            byte[] opt = a[i];
            if (Args.is(opt, "NX") && !xx) {
                nx = true;
            } else if (Args.is(opt, "XX") && !nx) {
                xx = true;
            } else if (Args.is(opt, "GET")) {
                get = true;
            } else if (Args.is(opt, "KEEPTTL") && expireOpt == null) {
                keepTtl = true;
            } else if ((Args.is(opt, "EX") || Args.is(opt, "PX") || Args.is(opt, "EXAT") || Args.is(opt, "PXAT"))
                    && expireOpt == null && !keepTtl && i + 1 < a.length) {
                expireOpt = Args.str(opt).toUpperCase(java.util.Locale.ROOT);
                expireAt = toAbsoluteMillis(expireOpt, Args.parseLong(a[++i]), db.now(), "set");
            } else {
                throw RedisException.syntax();
            }
        }

        ByteString key = key(a[1]);
        byte[] old = null;
        if (get) {
            old = db.getString(key); // WRONGTYPE if not a string, before we modify anything
        }
        boolean exists = get ? old != null : db.exists(key);
        if ((nx && exists) || (xx && !exists)) {
            if (get) {
                c.addBulk(old);
            } else {
                c.addNullBulk();
            }
            c.suppressPropagation();
            return;
        }

        if (keepTtl) {
            db.put(key, a[2]);
        } else {
            db.setString(key, a[2]);
        }
        if (expireAt >= 0) {
            db.setExpireAt(key, expireAt);
            // Relative TTLs would mean something different when the AOF is replayed later, so
            // the log always records the absolute deadline: SET key value PXAT <ms>.
            c.propagateAs(new byte[][] {Args.bytes("SET"), a[1], a[2], Args.bytes("PXAT"), Args.fromLong(expireAt)});
        } else {
            c.propagateAs(keepTtl
                    ? new byte[][] {Args.bytes("SET"), a[1], a[2], Args.bytes("KEEPTTL")}
                    : new byte[][] {Args.bytes("SET"), a[1], a[2]});
        }
        if (get) {
            c.addBulk(old);
        } else {
            c.addOk();
        }
    }

    /** Converts an EX/PX/EXAT/PXAT argument to an absolute unix time in ms, validating it like Redis. */
    static long toAbsoluteMillis(String unit, long value, long now, String command) {
        if (value <= 0) {
            throw invalidExpire(command);
        }
        try {
            return switch (unit) {
                case "EX" -> Math.addExact(now, Math.multiplyExact(value, 1000L));
                case "PX" -> Math.addExact(now, value);
                case "EXAT" -> Math.multiplyExact(value, 1000L);
                case "PXAT" -> value;
                default -> throw new IllegalArgumentException(unit);
            };
        } catch (ArithmeticException e) {
            throw invalidExpire(command);
        }
    }

    static RedisException invalidExpire(String command) {
        return new RedisException("ERR invalid expire time in '" + command + "' command");
    }

    private static void incrBy(Client c, byte[] keyArg, long by) {
        Database db = c.db();
        ByteString key = key(keyArg);
        byte[] current = db.getString(key);
        long value = 0;
        if (current != null) {
            Long parsed = Args.tryParseLong(current);
            if (parsed == null) {
                throw RedisException.notInteger();
            }
            value = parsed;
        }
        long result;
        try {
            result = Math.addExact(value, by);
        } catch (ArithmeticException e) {
            throw new RedisException("ERR increment or decrement would overflow");
        }
        // put() rather than setString(): INCR keeps the key's TTL, like Redis.
        db.put(key, Args.fromLong(result));
        c.addInteger(result);
    }

    private static void mget(Client c, byte[][] a) {
        c.addArrayHeader(a.length - 1);
        Database db = c.db();
        for (int i = 1; i < a.length; i++) {
            Object v = db.get(key(a[i]));
            // MGET never fails with WRONGTYPE: non-string values read as nil.
            c.addBulk(v instanceof byte[] b ? b : null);
        }
    }

    private static void mset(Client c, byte[][] a) {
        if ((a.length - 1) % 2 != 0) {
            throw new RedisException("ERR wrong number of arguments for 'mset' command");
        }
        Database db = c.db();
        for (int i = 1; i < a.length; i += 2) {
            db.setString(key(a[i]), a[i + 1]);
        }
        c.addOk();
    }
}
