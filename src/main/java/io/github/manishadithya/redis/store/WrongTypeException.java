package io.github.manishadithya.redis.store;

import io.github.manishadithya.redis.RedisException;

public final class WrongTypeException extends RedisException {

    public static final String MESSAGE = "WRONGTYPE Operation against a key holding the wrong kind of value";

    public WrongTypeException() {
        super(MESSAGE);
    }
}
