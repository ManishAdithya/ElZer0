package io.github.manishadithya.redis.command;

import io.github.manishadithya.redis.RedisException;

import static io.github.manishadithya.redis.command.CommandFlag.TX_CONTROL;

/**
 * MULTI, EXEC, DISCARD. The queueing itself happens in the dispatcher: while a client is in
 * MULTI, every command that isn't TX_CONTROL is validated and queued instead of executed.
 */
final class TransactionCommands {

    private TransactionCommands() {
    }

    static void register(CommandRegistry r) {
        r.register("multi", 1, (c, a) -> {
            if (c.isInMulti()) {
                throw new RedisException("ERR MULTI calls can not be nested");
            }
            c.beginMulti();
            c.addOk();
        }, TX_CONTROL);

        r.register("exec", 1, (c, a) -> {
            if (!c.isInMulti()) {
                throw new RedisException("ERR EXEC without MULTI");
            }
            if (c.isMultiDirty()) {
                c.discardMulti();
                throw new RedisException("EXECABORT Transaction discarded because of previous errors.");
            }
            c.server().execTransaction(c);
        }, TX_CONTROL);

        r.register("discard", 1, (c, a) -> {
            if (!c.isInMulti()) {
                throw new RedisException("ERR DISCARD without MULTI");
            }
            c.discardMulti();
            c.addOk();
        }, TX_CONTROL);
    }
}
