package io.github.manishadithya.redis.server;

import io.github.manishadithya.redis.RedisException;
import io.github.manishadithya.redis.command.Args;
import io.github.manishadithya.redis.command.Command;
import io.github.manishadithya.redis.command.CommandFlag;
import io.github.manishadithya.redis.command.CommandRegistry;
import io.github.manishadithya.redis.protocol.ProtocolException;

/**
 * Turns bytes in a client's query buffer into executed commands: parse, look up, validate,
 * execute, and handle errors.
 */
final class CommandDispatcher {

    private final CommandRegistry registry;

    CommandDispatcher(CommandRegistry registry) {
        this.registry = registry;
    }

    CommandRegistry registry() {
        return registry;
    }

    /**
     * Executes every complete command currently in the client's query buffer. This loop is
     * what makes pipelining work: one read() may have delivered many commands. A trailing
     * partial command stays in the buffer (and in the parser's state) until more bytes arrive.
     */
    void processInput(Client c) {
        // A blocked client's remaining input waits in its buffer until BLPOP is served or times out.
        while (!c.closed && !c.closeAfterReply && !c.isBlocked() && c.in.isReadable()) {
            byte[][] args;
            try {
                args = c.parser.parseCommand(c.in);
            } catch (ProtocolException e) {
                // After a framing error we can't find the next command boundary: reply and hang up.
                c.addError("ERR " + e.getMessage());
                c.closeAfterReply();
                c.in.clear();
                return;
            }
            if (args == null) {
                break; // incomplete command, wait for the next read
            }
            if (args.length == 0) {
                continue; // empty inline line or "*0"
            }
            execute(c, args);
        }
    }

    /** Looks up and runs one command, enforcing arity and translating exceptions into error replies. */
    void execute(Client c, byte[][] args) {
        Command cmd = registry.lookup(args[0]);
        if (cmd == null) {
            c.addError(unknownCommand(args));
            return;
        }
        if (!cmd.arityMatches(args.length)) {
            c.addError("ERR wrong number of arguments for '" + cmd.name() + "' command");
            return;
        }
        if (c.isSubscribed() && !cmd.has(CommandFlag.PUBSUB)) {
            c.addError("ERR Can't execute '" + cmd.name()
                    + "': only (P|S)SUBSCRIBE / (P|S)UNSUBSCRIBE / PING / QUIT / RESET are allowed in this context");
            return;
        }
        call(c, cmd, args);
        // Only now, with the command fully done, wake clients blocked on keys it pushed to.
        c.server.blocking().handleReadyKeys();
    }

    void call(Client c, Command cmd, byte[][] args) {
        boolean write = cmd.has(CommandFlag.WRITE);
        if (write && c.server.aof() != null && c.server.aof().lastWriteError() != null) {
            // Refuse writes we can't persist rather than acknowledging data that would be lost.
            c.addError("MISCONF Errors writing to the AOF file: " + c.server.aof().lastWriteError().getMessage());
            return;
        }
        c.server.commandExecuted();
        c.propagate = write ? args : null;
        try {
            cmd.execute(c, args);
            if (write && c.propagate != null) {
                c.server.propagate(c.propagate);
            }
        } catch (RedisException e) {
            c.addError(e.getMessage());
        } catch (RuntimeException e) {
            // A bug in a command must not take down the whole server (and every other client).
            Log.warn("Unexpected error executing '%s': %s", cmd.name(), e);
            c.addError("ERR internal error: " + e.getClass().getSimpleName());
        }
    }

    static String unknownCommand(byte[][] args) {
        StringBuilder sb = new StringBuilder("ERR unknown command '")
                .append(truncate(Args.str(args[0]))).append("', with args beginning with: ");
        for (int i = 1; i < args.length; i++) {
            sb.append('\'').append(truncate(Args.str(args[i]))).append("' ");
        }
        return sb.toString();
    }

    private static String truncate(String s) {
        return s.length() > 128 ? s.substring(0, 128) : s;
    }
}
