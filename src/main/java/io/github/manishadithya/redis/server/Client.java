package io.github.manishadithya.redis.server;

import io.github.manishadithya.redis.protocol.ByteBuf;
import io.github.manishadithya.redis.protocol.RespParser;
import io.github.manishadithya.redis.protocol.RespWriter;
import io.github.manishadithya.redis.store.Database;

import io.github.manishadithya.redis.store.ByteString;

import java.nio.channels.SelectionKey;
import java.nio.channels.SocketChannel;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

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

    /** False until AUTH succeeds, when the server has a password. */
    boolean authenticated;

    // ---- memory safety (see RedisServer.checkOutputLimit and CommandDispatcher.processInput)
    /** OP_READ is switched off because this client isn't reading its replies (backpressure). */
    boolean readPaused;
    /** Over an output limit: replies are discarded and the connection closes before the next write. */
    boolean closeAsap;
    /** When the reply backlog first reached the soft limit, 0 while below it. */
    long softLimitSince;

    /**
     * What to write to the AOF for the command being executed. The dispatcher sets it to the
     * original arguments before each write command; the command may replace it (e.g. EXPIRE
     * rewrites itself as PEXPIREAT with an absolute time) or clear it (no-op writes).
     */
    byte[][] propagate;

    // ---- pub/sub: non-empty means the connection is in subscribed mode
    final Set<ByteString> channels = new HashSet<>();
    final Set<ByteString> patterns = new HashSet<>();

    // ---- BLPOP/BRPOP state, managed by BlockingManager. blockedKeys != null means blocked.
    ByteString[] blockedKeys;
    long blockDeadline; // absolute ms, 0 = no timeout
    boolean blockLeft;

    // ---- MULTI/EXEC state
    record QueuedCommand(io.github.manishadithya.redis.command.Command command, byte[][] args) {
    }

    boolean inMulti;
    boolean multiDirty;               // a command failed to queue: EXEC must abort
    ArrayList<QueuedCommand> queued;
    boolean executingTransaction;     // inside EXEC right now
    boolean transactionPropagated;    // MULTI already written to the AOF for this EXEC

    Client(long id, SocketChannel channel, RedisServer server) {
        this.id = id;
        this.channel = channel;
        this.server = server;
        // The internal AOF-replay client (no socket) is trusted.
        this.authenticated = channel == null || server.config().requirepass() == null;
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

    /** In RESP2, a client with at least one subscription may only run (P)(UN)SUBSCRIBE, PING and QUIT. */
    public boolean isSubscribed() {
        return !channels.isEmpty() || !patterns.isEmpty();
    }

    public int subscriptionCount() {
        return channels.size() + patterns.size();
    }

    public Set<ByteString> subscribedChannels() {
        return Collections.unmodifiableSet(channels);
    }

    public Set<ByteString> subscribedPatterns() {
        return Collections.unmodifiableSet(patterns);
    }

    public boolean isAuthenticated() {
        return authenticated;
    }

    public void setAuthenticated(boolean authenticated) {
        this.authenticated = authenticated;
    }

    OutputBufferLimit outputLimit() {
        return server.config().outputLimit(isSubscribed()
                ? OutputBufferLimit.ClientClass.PUBSUB : OutputBufferLimit.ClientClass.NORMAL);
    }

    public boolean isBlocked() {
        return blockedKeys != null;
    }

    public boolean isInMulti() {
        return inMulti;
    }

    /** True while EXEC is running the queued commands (blocking commands must not block then). */
    public boolean isExecutingTransaction() {
        return executingTransaction;
    }

    public boolean isMultiDirty() {
        return multiDirty;
    }

    public void beginMulti() {
        inMulti = true;
        multiDirty = false;
        queued = new ArrayList<>();
    }

    public void discardMulti() {
        inMulti = false;
        multiDirty = false;
        queued = null;
    }

    /** Reply is sent, then the connection is closed (QUIT, protocol errors). */
    public void closeAfterReply() {
        closeAfterReply = true;
    }

    // ------------------------------------------------------------------ reply helpers

    /**
     * Every reply goes through here. Before appending, it checks the unsent backlog against the
     * output-buffer limits. In the common case that is one comparison; the clock is only read
     * once the backlog is already past the lower limit.
     *
     * <p>A client over its limit is not closed on the spot: we may be in the middle of another
     * client's command (PUBLISH writing to every subscriber). It's flagged, its backlog dropped,
     * and the event loop closes it before the next write. Until then its replies go nowhere,
     * reusing the emptied buffer so memory can't grow again.
     */
    private ByteBuf reply() {
        if (channel == null) {
            return out;
        }
        if (closeAsap) {
            out.clear();
            return out;
        }
        if (!pendingWrite) {
            pendingWrite = true;
            server.addPendingWrite(this);
        }
        OutputBufferLimit limit = outputLimit();
        if (out.readableBytes() >= limit.firstThreshold()) {
            server.checkOutputLimit(this, limit);
            if (closeAsap) {
                out.clear();
            }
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
