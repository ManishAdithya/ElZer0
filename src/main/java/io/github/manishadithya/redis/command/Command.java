package io.github.manishadithya.redis.command;

import io.github.manishadithya.redis.server.Client;

import java.util.Set;

/**
 * A Redis command. Implementations write exactly one reply to the client (an array counts as
 * one reply) or throw {@link io.github.manishadithya.redis.RedisException} to reply with an error.
 */
public interface Command {

    /** Lower-case command name, e.g. "get". */
    String name();

    /**
     * Redis arity convention, counting the command name itself: {@code N > 0} means exactly
     * N arguments, {@code -N} means at least N. GET is 2, SET is -3, MSET is -3.
     */
    int arity();

    Set<CommandFlag> flags();

    void execute(Client client, byte[][] args);

    default boolean has(CommandFlag flag) {
        return flags().contains(flag);
    }

    default boolean arityMatches(int argc) {
        int arity = arity();
        return arity > 0 ? argc == arity : argc >= -arity;
    }
}
