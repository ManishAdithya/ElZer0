package io.github.manishadithya.redis.command;

import io.github.manishadithya.redis.RedisException;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

import static io.github.manishadithya.redis.command.CommandFlag.NO_AUTH;
import static io.github.manishadithya.redis.command.CommandFlag.PUBSUB;

/** PING, ECHO, COMMAND, QUIT, SELECT, AUTH. */
final class ConnectionCommands {

    private ConnectionCommands() {
    }

    static void register(CommandRegistry r) {
        r.register("ping", -1, (c, a) -> {
            if (a.length > 2) {
                throw new RedisException("ERR wrong number of arguments for 'ping' command");
            }
            if (c.isSubscribed()) {
                // In RESP2 subscribed mode every reply must be a push-style array.
                c.addArrayHeader(2);
                c.addBulk(Args.bytes("pong"));
                c.addBulk(a.length == 2 ? a[1] : new byte[0]);
            } else if (a.length == 2) {
                c.addBulk(a[1]);
            } else {
                c.addSimple("PONG");
            }
        }, PUBSUB);

        r.register("echo", 2, (c, a) -> c.addBulk(a[1]));

        // redis-cli calls "COMMAND DOCS" on startup for its hints; an empty array keeps it happy.
        r.register("command", -1, (c, a) -> c.addArrayHeader(0));

        r.register("quit", -1, (c, a) -> {
            c.addOk();
            c.closeAfterReply();
        }, PUBSUB, NO_AUTH);

        r.register("auth", -2, ConnectionCommands::auth, NO_AUTH);

        // Only database 0 exists, but clients (and redis-cli -n 0) may still send SELECT 0.
        r.register("select", 2, (c, a) -> {
            long db = Args.parseLong(a[1]);
            if (db != 0) {
                throw new RedisException("ERR DB index is out of range");
            }
            c.addOk();
        });
    }

    private static final byte[] DEFAULT_USER = "default".getBytes(StandardCharsets.US_ASCII);
    private static final String WRONGPASS = "WRONGPASS invalid username-password pair or user is disabled.";

    /**
     * AUTH password, or AUTH default password (the Redis 6 form, with the only user there is).
     * Same replies as Redis. A failed attempt leaves the connection's state as it was.
     */
    private static void auth(io.github.manishadithya.redis.server.Client c, byte[][] a) {
        if (a.length > 3) {
            throw RedisException.syntax();
        }
        byte[] user = a.length == 3 ? a[1] : null;
        byte[] given = a[a.length - 1];
        String required = c.server().config().requirepass();
        if (required == null) {
            if (user == null) {
                throw new RedisException("ERR AUTH <password> called without any password configured for the "
                        + "default user. Are you sure your configuration is correct?");
            }
            if (!java.util.Arrays.equals(user, DEFAULT_USER)) {
                throw new RedisException(WRONGPASS);
            }
            c.addOk();
            return;
        }
        boolean userOk = user == null || java.util.Arrays.equals(user, DEFAULT_USER);
        // Compare fixed-length digests in constant time, so response timing reveals neither how
        // many leading bytes matched nor the password's length.
        boolean passOk = MessageDigest.isEqual(sha256(given), sha256(required.getBytes(StandardCharsets.UTF_8)));
        if (!(userOk & passOk)) {
            throw new RedisException(WRONGPASS);
        }
        c.setAuthenticated(true);
        c.addOk();
    }

    private static byte[] sha256(byte[] data) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(data);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is required by every JDK", e);
        }
    }
}
