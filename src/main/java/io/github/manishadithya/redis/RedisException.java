package io.github.manishadithya.redis;

/**
 * An error that is reported to the client as a RESP error reply. The message must start with
 * the error code, exactly as Redis sends it, e.g. "ERR syntax error" or "WRONGTYPE ...".
 *
 * <p>Stack traces are disabled: these are expected, user-caused errors (bad arguments, wrong
 * types) that happen on the hot path, and filling in a stack trace is the expensive part of
 * throwing an exception.
 */
public class RedisException extends RuntimeException {

    public RedisException(String message) {
        super(message, null, false, false);
    }

    public static RedisException syntax() {
        return new RedisException("ERR syntax error");
    }

    public static RedisException notInteger() {
        return new RedisException("ERR value is not an integer or out of range");
    }
}
