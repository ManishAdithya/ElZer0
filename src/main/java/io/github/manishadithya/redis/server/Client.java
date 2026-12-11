package io.github.manishadithya.redis.server;

import io.github.manishadithya.redis.protocol.ByteBuf;
import io.github.manishadithya.redis.protocol.RespParser;
import io.github.manishadithya.redis.protocol.RespWriter;
import io.github.manishadithya.redis.store.Database;

import java.nio.channels.SelectionKey;
import java.nio.channels.SocketChannel;
import java.nio.charset.StandardCharsets;

/**
 * Per-connection state. Everything here is touched only by the event-loop thread, so there
 * is no synchronization anywhere.
 *
 * <p>Replies are never written to the socket directly. They are appended to {@link #out};
 * the first reply also puts the client on the server's "pending writes" list, and the event
 * loop flushes all pending clients once per iteration (just before it goes back to sleep in
 * select()). This batches the replies of pipelined commands into a single write() syscall,
 * and lets one client's command (e.g. PUBLISH) produce output for other clients safely.
 */
public final class Client {

    private static final int INITIAL_BUFFER = 4 * 1024;

    final long id;
    final SocketChannel channel; // null for the internal client used to replay the AOF
    SelectionKey selectionKey;
    final RedisServer server;

    final ByteBuf in = new ByteBuf(INITIAL_BUFFER);
    final ByteBuf out = new ByteBuf(INITIAL_BUFFER);
    final RespParser parser = new RespParser();

    boolean pendingWrite;   // already on server.pendingWrites
    boolean closeAfterReply;
    boolean closed;
    String addressString = "internal";

    /**
     * What to write to the AOF for the command being executed. The dispatcher sets it to the
     * original arguments before each write command; the command may replace it (e.g. EXPIRE
     * rewrites itself as PEXPIREAT with an absolute time) or clear it (no-op writes).
     */
    byte[][] propagate;

    Client(long id, SocketChannel channel, RedisServer server) {
        this.id = id;
        this.channel = channel;
        this.server = server;
    }

    public long id() {
        return id;
    }

    public RedisServer server() {
        return server;
    }

    public Database db() {
        return server.db();
    }

    /** Log {@code args} to the AOF instead of the command as received. */
    public void propagateAs(byte[][] args) {
        propagate = args;
    }

    /** The command did not change anything: don't log it to the AOF. */
    public void suppressPropagation() {
        propagate = null;
    }

    public boolean isSubscribed() {
        return false;
    }

    /** Reply is sent, then the connection is closed (QUIT, protocol errors). */
    public void closeAfterReply() {
        closeAfterReply = true;
    }

    // ------------------------------------------------------------------ reply helpers

    private ByteBuf reply() {
        if (!pendingWrite && server != null && channel != null) {
            pendingWrite = true;
            server.addPendingWrite(this);
        }
        return out;
    }

    public void addOk() {
        RespWriter.ok(reply());
    }

    public void addSimple(String s) {
        RespWriter.simpleString(reply(), s);
    }

    public void addError(String message) {
        RespWriter.error(reply(), message);
    }

    public void addInteger(long v) {
        RespWriter.integer(reply(), v);
    }

    public void addBulk(byte[] v) {
        RespWriter.bulk(reply(), v);
    }

    public void addBulk(String v) {
        RespWriter.bulk(reply(), v == null ? null : v.getBytes(StandardCharsets.UTF_8));
    }

    public void addNullBulk() {
        RespWriter.nullBulk(reply());
    }

    public void addArrayHeader(int n) {
        RespWriter.arrayHeader(reply(), n);
    }

    public void addNullArray() {
        RespWriter.nullArray(reply());
    }

    @Override
    public String toString() {
        return "client#" + id + "@" + addressString;
    }
}
