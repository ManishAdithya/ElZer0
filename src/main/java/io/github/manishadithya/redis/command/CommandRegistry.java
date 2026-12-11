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

    /**
     * Case-insensitive, allocation-free lookup table for the hot path. Looking up by String
     * meant lower-casing every incoming command name into a new char[] and String: profiling
     * showed that was about 18% of all bytes allocated by the event loop. Here we hash the raw
     * bytes with ASCII case folding and probe an open-addressing table instead.
     */
    private byte[][] slotNames = new byte[64][];
    private Command[] slotCommands = new Command[64];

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
        if (commands.size() * 2 > slotNames.length) {
            slotNames = new byte[slotNames.length * 2][];
            slotCommands = new Command[slotCommands.length * 2];
            for (Command c : commands.values()) {
                insert(c);
            }
        } else {
            insert(command);
        }
    }

    private void insert(Command command) {
        byte[] name = command.name().getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        int mask = slotNames.length - 1;
        int i = foldedHash(name) & mask;
        while (slotNames[i] != null) {
            i = (i + 1) & mask; // linear probing; the table is kept at most half full
        }
        slotNames[i] = name;
        slotCommands[i] = command;
    }

    private static int foldedHash(byte[] name) {
        int h = 0;
        for (byte b : name) {
            h = 31 * h + (b | 0x20); // ASCII letters: 'A' | 0x20 == 'a'
        }
        return h ^ (h >>> 16);
    }

    private static boolean equalsIgnoreCase(byte[] lowerName, byte[] arg) {
        if (lowerName.length != arg.length) {
            return false;
        }
        for (int i = 0; i < arg.length; i++) {
            int c = arg[i];
            if (c >= 'A' && c <= 'Z') {
                c += 32;
            }
            if (c != lowerName[i]) {
                return false;
            }
        }
        return true;
    }

    public void register(String name, int arity, Handler handler, CommandFlag... flags) {
        Set<CommandFlag> set = flags.length == 0 ? EnumSet.noneOf(CommandFlag.class) : EnumSet.of(flags[0], flags);
        register(new SimpleCommand(name, arity, Collections.unmodifiableSet(set), handler));
    }

    /** Hot path: called for every command received. No allocation. */
    public Command lookup(byte[] name) {
        int mask = slotNames.length - 1;
        int i = foldedHash(name) & mask;
        byte[] candidate;
        while ((candidate = slotNames[i]) != null) {
            if (equalsIgnoreCase(candidate, name)) {
                return slotCommands[i];
            }
            i = (i + 1) & mask;
        }
        return null;
    }

    public Command lookup(String name) {
        return commands.get(name.toLowerCase(java.util.Locale.ROOT));
    }

    public Collection<Command> all() {
        return Collections.unmodifiableCollection(commands.values());
    }
}
