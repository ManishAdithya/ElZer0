package io.github.manishadithya.redis.command;

import io.github.manishadithya.redis.server.Client;

import java.util.Collection;
import java.util.Collections;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;

/** Maps command names (case-insensitive) to {@link Command}s. */
public final class CommandRegistry {

    @FunctionalInterface
    public interface Handler {
        void execute(Client client, byte[][] args);
    }

    /** A command backed by a lambda; most commands are a few lines and don't need a class each. */
    record SimpleCommand(String name, int arity, Set<CommandFlag> flags, Handler handler) implements Command {
        @Override
        public void execute(Client client, byte[][] args) {
            handler.execute(client, args);
        }
    }

    private final Map<String, Command> commands = new HashMap<>();

    public static CommandRegistry createDefault() {
        CommandRegistry r = new CommandRegistry();
        ConnectionCommands.register(r);
        StringCommands.register(r);
        KeyCommands.register(r);
        ListCommands.register(r);
        HashCommands.register(r);
        SetCommands.register(r);
        ServerCommands.register(r);
        PubSubCommands.register(r);
        TransactionCommands.register(r);
        return r;
    }

    public void register(Command command) {
        if (commands.putIfAbsent(command.name(), command) != null) {
            throw new IllegalStateException("duplicate command " + command.name());
        }
    }

    public void register(String name, int arity, Handler handler, CommandFlag... flags) {
        Set<CommandFlag> set = flags.length == 0 ? EnumSet.noneOf(CommandFlag.class) : EnumSet.of(flags[0], flags);
        register(new SimpleCommand(name, arity, Collections.unmodifiableSet(set), handler));
    }

    public Command lookup(byte[] name) {
        return commands.get(Args.lowerAscii(name));
    }

    public Command lookup(String name) {
        return commands.get(name.toLowerCase(java.util.Locale.ROOT));
    }

    public Collection<Command> all() {
        return Collections.unmodifiableCollection(commands.values());
    }
}
