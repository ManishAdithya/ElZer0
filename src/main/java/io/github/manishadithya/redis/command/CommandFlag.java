package io.github.manishadithya.redis.command;

public enum CommandFlag {
    /** Modifies the dataset: gets appended to the AOF. */
    WRITE,
    /** Allowed while the connection is in pub/sub (subscribed) mode. */
    PUBSUB,
    /** MULTI / EXEC / DISCARD: executed immediately even inside a transaction, never queued. */
    TX_CONTROL,
    /** Allowed before AUTH when the server has a password (AUTH itself, QUIT). */
    NO_AUTH
}
