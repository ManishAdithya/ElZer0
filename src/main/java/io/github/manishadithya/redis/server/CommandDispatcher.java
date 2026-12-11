package io.github.manishadithya.redis.server;

import io.github.manishadithya.redis.RedisException;
import io.github.manishadithya.redis.command.Args;
import io.github.manishadithya.redis.command.Command;
import io.github.manishadithya.redis.command.CommandFlag;
import io.github.manishadithya.redis.command.CommandRegistry;
import io.github.manishadithya.redis.protocol.ProtocolException;

import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * Turns bytes in a client's query buffer into executed commands: parse, look up, validate,
 * execute, and handle errors.
 */
final class CommandDispatcher {

    private static final byte[][] MULTI = {"MULTI".getBytes(StandardCharsets.US_ASCII)};
    private static final byte[][] EXEC = {"EXEC".getBytes(StandardCharsets.US_ASCII)};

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
        long backpressure = c.server.config().outputBackpressureSize();
        while (!c.closed && !c.closeAfterReply && !c.closeAsap && !c.isBlocked() && c.in.isReadable()) {
            if (backpressure > 0 && c.channel != null && c.out.readableBytes() >= backpressure) {
                // The client isn't reading its replies. Running more of its pipeline would only
                // grow this backlog, so leave the rest of the input buffered and stop reading
                // the socket until the backlog drains (RedisServer.pauseReads / writeToClient).
                c.server.pauseReads(c);
                return;
            }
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
            flagTransaction(c);
            c.addError(unknownCommand(args));
            return;
        }
        if (!cmd.arityMatches(args.length)) {
            flagTransaction(c);
            c.addError("ERR wrong number of arguments for '" + cmd.name() + "' command");
            return;
        }
        if (!c.authenticated && !cmd.has(CommandFlag.NO_AUTH)) {
            flagTransaction(c);
            c.addError("NOAUTH Authentication required.");
            return;
        }
        if (c.isSubscribed() && !cmd.has(CommandFlag.PUBSUB)) {
            c.addError("ERR Can't execute '" + cmd.name()
                    + "': only (P|S)SUBSCRIBE / (P|S)UNSUBSCRIBE / PING / QUIT / RESET are allowed in this context");
            return;
        }
        if (c.inMulti && !cmd.has(CommandFlag.TX_CONTROL)) {
            // Inside MULTI, commands are only syntax-checked (above) and queued. Nothing runs
            // until EXEC.
            c.queued.add(new Client.QueuedCommand(cmd, args));
            c.addSimple("QUEUED");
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
                if (c.executingTransaction && !c.transactionPropagated) {
                    // Wrap the transaction's writes in MULTI/EXEC in the AOF too, so a replay
                    // (or a crash in the middle of writing them) keeps them all-or-nothing.
                    c.server.propagate(MULTI);
                    c.transactionPropagated = true;
                }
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

    /**
     * EXEC: runs every queued command back to back. Since the whole server is single-threaded,
     * no other client's command can run in between: that's the isolation guarantee, for free,
     * with no locks. Note there is no rollback: if one command fails at runtime (say WRONGTYPE),
     * its error becomes one element of the reply array and the others still apply, exactly as
     * in Redis.
     */
    void exec(Client c) {
        List<Client.QueuedCommand> commands = c.queued;
        c.discardMulti();
        c.addArrayHeader(commands.size());
        c.executingTransaction = true;
        c.transactionPropagated = false;
        try {
            for (Client.QueuedCommand q : commands) {
                call(c, q.command(), q.args());
            }
        } finally {
            c.executingTransaction = false;
            if (c.transactionPropagated) {
                c.server.propagate(EXEC);
                c.transactionPropagated = false;
            }
        }
    }

    /** An error while queueing makes the whole transaction fail at EXEC (EXECABORT). */
    private static void flagTransaction(Client c) {
        if (c.inMulti) {
            c.multiDirty = true;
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
