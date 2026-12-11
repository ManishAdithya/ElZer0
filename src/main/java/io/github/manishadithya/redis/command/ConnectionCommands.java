package io.github.manishadithya.redis.command;

import io.github.manishadithya.redis.RedisException;

import static io.github.manishadithya.redis.command.CommandFlag.PUBSUB;

/** PING, ECHO, COMMAND, QUIT, SELECT. */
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
        }, PUBSUB);

        // Only database 0 exists, but clients (and redis-cli -n 0) may still send SELECT 0.
        r.register("select", 2, (c, a) -> {
            long db = Args.parseLong(a[1]);
            if (db != 0) {
                throw new RedisException("ERR DB index is out of range");
            }
            c.addOk();
        });
    }
}
