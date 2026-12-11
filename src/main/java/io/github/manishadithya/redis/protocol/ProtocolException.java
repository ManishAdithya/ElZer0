package io.github.manishadithya.redis.protocol;

/**
 * Malformed input on the wire. The server answers with "-ERR Protocol error: ..." and then
 * closes the connection, because after a framing error it can no longer tell where the
 * next command starts.
 */
public final class ProtocolException extends Exception {

    public ProtocolException(String message) {
        super("Protocol error: " + message);
    }
}
