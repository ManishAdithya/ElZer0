package io.github.manishadithya.redis.server;

import io.github.manishadithya.redis.command.CommandRegistry;
import io.github.manishadithya.redis.persistence.AofLoader;
import io.github.manishadithya.redis.persistence.AppendOnlyFile;
import io.github.manishadithya.redis.store.Database;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.StandardSocketOptions;
import java.nio.ByteBuffer;
import java.nio.channels.ClosedSelectorException;
import java.nio.channels.SelectionKey;
import java.nio.channels.Selector;
import java.nio.channels.ServerSocketChannel;
import java.nio.channels.SocketChannel;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.concurrent.CountDownLatch;

/**
 * The server: one thread, one {@link Selector}, many connections.
 *
 * <h2>Why single-threaded?</h2>
 * Like Redis, all commands run on one event-loop thread. Every command therefore sees the
 * dataset atomically, with no locks and no lock contention, and the code stays simple.
 * Redis's bottleneck is usually the network and memory, not the CPU, and each command is
 * microseconds of work. The cost: one slow command (KEYS on a huge dataset) stalls everyone,
 * and one process only uses one core.
 *
 * <h2>One loop iteration</h2>
 * <pre>
 *   beforeSleep()  - flush replies (and the AOF) produced by the previous iteration
 *   select(t)      - sleep until a socket is ready or the next timer is due
 *   handle events  - accept new connections, read and execute commands, finish partial writes
 *   cron()         - every 1000/hz ms: periodic background jobs
 * </pre>
 */
public final class RedisServer {

    /** Bytes requested from the kernel per read. Redis uses the same 16 KB (PROTO_IOBUF_LEN). */
    private static final int READ_CHUNK = 16 * 1024;

    private final ServerConfig config;
    private final CommandDispatcher dispatcher;
    private final Database db = new Database();
    private final PubSub pubSub = new PubSub();
    private final BlockingManager blocking = new BlockingManager(this);
    private final ArrayList<Client> pendingWrites = new ArrayList<>();
    private final ArrayList<Client> clients = new ArrayList<>();
    /** Clients over an output-buffer limit, closed at the start of the next beforeSleep. */
    private ArrayList<Client> closeAsapClients = new ArrayList<>();
    /** Clients whose reads were just resumed and may still hold buffered commands to run. */
    private ArrayList<Client> resumedClients = new ArrayList<>();

    private static final byte[] MAX_CLIENTS_ERROR =
            "-ERR max number of clients reached\r\n".getBytes(StandardCharsets.US_ASCII);
    private static final byte[] PROTECTED_MODE_ERROR = ("-DENIED ElZer0 is running in protected mode because "
            + "protected mode is enabled and no password is set. In this mode connections are only accepted "
            + "from the loopback interface. To connect from other machines, set a password with "
            + "--requirepass <password>, or, only if this host is not reachable from untrusted networks, "
            + "disable protected mode with --protected-mode no.\r\n").getBytes(StandardCharsets.US_ASCII);

    private Selector selector;
    private ServerSocketChannel serverChannel;
    private Thread loopThread;
    private volatile boolean running;
    private final CountDownLatch terminated = new CountDownLatch(1);
    private long nextClientId = 1;
    private int boundPort;

    private AppendOnlyFile aof;
    private boolean loading;
    private final long startTime = System.currentTimeMillis();
    private long totalCommands;
    private long totalConnections;
    private long rejectedConnections;
    private long outputLimitDisconnections;
    private long queryLimitDisconnections;
    private long readPauses;

    public RedisServer(ServerConfig config) {
        this.config = config;
        this.dispatcher = new CommandDispatcher(CommandRegistry.createDefault());
    }

    // ------------------------------------------------------------------ lifecycle

    /** Binds the port and starts the event loop on its own thread. Returns once the port is bound. */
    public synchronized void start() throws IOException {
        if (running) {
            throw new IllegalStateException("already started");
        }
        if (config.appendOnly()) {
            loadAppendOnlyFile();
            aof = AppendOnlyFile.open(config.aofPath(), config.appendFsync());
        }
        selector = Selector.open();
        serverChannel = ServerSocketChannel.open();
        serverChannel.setOption(StandardSocketOptions.SO_REUSEADDR, true);
        serverChannel.bind(new InetSocketAddress(config.bind(), config.port()), 511);
        serverChannel.configureBlocking(false);
        serverChannel.register(selector, SelectionKey.OP_ACCEPT);
        boundPort = ((InetSocketAddress) serverChannel.getLocalAddress()).getPort();
        running = true;
        loopThread = new Thread(this::eventLoop, "event-loop");
        loopThread.start();
        Log.info("Ready to accept connections tcp on %s:%d", config.bind(), boundPort);
        warnAboutExposure();
    }

    /** Deployment safeguards: say loudly when the configuration exposes data to the network. */
    private void warnAboutExposure() {
        boolean loopbackOnly;
        try {
            loopbackOnly = InetAddress.getByName(config.bind()).isLoopbackAddress();
        } catch (IOException e) {
            loopbackOnly = false;
        }
        if (config.requirepass() == null && !loopbackOnly) {
            if (config.protectedMode()) {
                Log.warn("WARNING: listening on %s with no password. Protected mode will refuse every client "
                        + "that is not on loopback; set --requirepass to allow remote clients.", config.bind());
            } else {
                Log.warn("WARNING: listening on %s with no password and protected mode off. Anyone who can "
                        + "reach this port can read, change and delete all data.", config.bind());
            }
        }
        if (config.requirepass() != null && config.requirepass().length() < 16) {
            Log.warn("WARNING: requirepass is shorter than 16 characters. AUTH is not rate limited, so use a "
                    + "long random password.");
        }
        if (config.requirepass() != null && !loopbackOnly) {
            Log.warn("Note: RESP is plain text. AUTH stops strangers, not eavesdroppers: use a private network "
                    + "or a TLS tunnel for remote clients.");
        }
    }

    /**
     * Protected mode (as in Redis): with no password set, only loopback clients may connect,
     * so a server accidentally bound to a public interface does not hand its data to anyone.
     */
    static boolean deniedByProtectedMode(ServerConfig config, InetAddress remote) {
        return config.protectedMode() && config.requirepass() == null
                && remote != null && !remote.isLoopbackAddress();
    }

    /** Stops the loop and waits for it to finish shutting down. Safe to call from any thread, more than once. */
    public void stop() {
        if (!running) {
            return;
        }
        running = false;
        selector.wakeup();
        awaitTermination();
    }

    public void awaitTermination() {
        try {
            terminated.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    public int port() {
        return boundPort;
    }

    public ServerConfig config() {
        return config;
    }

    public Database db() {
        return db;
    }

    public AppendOnlyFile aof() {
        return aof;
    }

    public PubSub pubSub() {
        return pubSub;
    }

    public BlockingManager blocking() {
        return blocking;
    }

    public int connectedClients() {
        return clients.size();
    }

    public long totalCommands() {
        return totalCommands;
    }

    public long totalConnections() {
        return totalConnections;
    }

    public long rejectedConnections() {
        return rejectedConnections;
    }

    public long outputLimitDisconnections() {
        return outputLimitDisconnections;
    }

    public long queryLimitDisconnections() {
        return queryLimitDisconnections;
    }

    public long readPauses() {
        return readPauses;
    }

    /** Largest unsent reply backlog of any client right now (INFO clients). */
    public long maxOutputBuffer() {
        long max = 0;
        for (Client c : clients) {
            max = Math.max(max, c.out.readableBytes());
        }
        return max;
    }

    /** Largest unprocessed input of any client right now (INFO clients). */
    public long maxInputBuffer() {
        long max = 0;
        for (Client c : clients) {
            max = Math.max(max, c.in.readableBytes());
        }
        return max;
    }

    public int readPausedClients() {
        int n = 0;
        for (Client c : clients) {
            if (c.readPaused) {
                n++;
            }
        }
        return n;
    }

    public long uptimeMillis() {
        return System.currentTimeMillis() - startTime;
    }

    void commandExecuted() {
        totalCommands++;
    }

    /** Called after every write command that changed the dataset, with what should be logged. */
    void propagate(byte[][] args) {
        if (aof != null && !loading) {
            aof.append(args);
        }
    }

    /**
     * Replays the AOF through the normal command path using an internal client with no socket.
     * Runs before the port is bound, so no client can observe a half-loaded dataset.
     */
    private void loadAppendOnlyFile() throws IOException {
        long t0 = System.currentTimeMillis();
        Client loader = new Client(0, null, this);
        loading = true;
        try {
            AofLoader.Result r = AofLoader.load(config.aofPath(), args -> {
                dispatcher.execute(loader, args);
                loader.out.clear(); // replies go nowhere
            });
            if (r.commands() > 0 || r.truncated()) {
                Log.info("DB loaded from append only file: %d commands, %d keys in %.3f seconds",
                        r.commands(), db.size(), (System.currentTimeMillis() - t0) / 1000.0);
            }
        } finally {
            loading = false;
        }
    }

    /** EXEC for the given client (the dispatcher owns command execution). */
    public void execTransaction(Client c) {
        dispatcher.exec(c);
    }

    /** BGREWRITEAOF: snapshot on the loop thread, serialize on the rewrite thread. */
    public void startAofRewrite() {
        if (aof == null) {
            throw new io.github.manishadithya.redis.RedisException("ERR AOF is disabled (start the server with --appendonly yes)");
        }
        if (aof.rewriteInProgress()) {
            throw new io.github.manishadithya.redis.RedisException("ERR Background append only file rewriting already in progress");
        }
        aof.startRewrite(db.snapshot());
    }

    // ------------------------------------------------------------------ event loop

    private void eventLoop() {
        long cronIntervalMs = 1000L / config.hz();
        long nextCron = System.currentTimeMillis() + cronIntervalMs;
        try {
            while (running) {
                beforeSleep();
                // Sleep until the next cron tick or the earliest BLPOP timeout, whichever is first.
                long wakeAt = Math.min(nextCron, blocking.nextDeadline());
                long timeout = Math.max(1, wakeAt - System.currentTimeMillis());
                // The Consumer form of select() hands ready keys over directly, without filling and
                // iterating the selected-key HashSet (one less iterator allocation per iteration).
                if (resumedClients.isEmpty()) {
                    selector.select(this::handleKey, timeout);
                } else {
                    // Resumed clients have buffered commands to run: poll the sockets, don't sleep.
                    selector.selectNow(this::handleKey);
                }
                long now = System.currentTimeMillis();
                blocking.expireTimeouts(now);
                if (now >= nextCron) {
                    cron();
                    nextCron = now + cronIntervalMs;
                }
            }
        } catch (IOException | ClosedSelectorException e) {
            if (running) {
                Log.warn("Event loop failed: %s", e);
            }
        } finally {
            shutdown();
            terminated.countDown();
        }
    }

    private void handleKey(SelectionKey key) {
        if (!key.isValid()) {
            return;
        }
        if (key.isAcceptable()) {
            acceptAll();
            return;
        }
        Client c = (Client) key.attachment();
        try {
            if (key.isReadable()) {
                handleRead(c);
            }
            if (!c.closed && key.isValid() && key.isWritable()) {
                writeToClient(c);
            }
        } catch (IOException e) {
            // Connection reset by peer and friends: just drop the client.
            closeClient(c);
        }
    }

    private void acceptAll() {
        while (true) {
            SocketChannel ch;
            try {
                ch = serverChannel.accept();
                if (ch == null) {
                    return; // no more pending connections
                }
                ch.configureBlocking(false);
                // Replies are small and latency matters more than packet count: disable Nagle.
                ch.setOption(StandardSocketOptions.TCP_NODELAY, true);
            } catch (IOException e) {
                Log.warn("Accept failed: %s", e.getMessage());
                return;
            }
            InetAddress remote;
            try {
                remote = ((InetSocketAddress) ch.getRemoteAddress()).getAddress();
            } catch (IOException e) {
                closeQuietly(ch);
                continue;
            }
            if (clients.size() >= config.maxclients()) {
                rejectConnection(ch, MAX_CLIENTS_ERROR);
                continue;
            }
            if (deniedByProtectedMode(config, remote)) {
                rejectConnection(ch, PROTECTED_MODE_ERROR);
                continue;
            }
            Client c = new Client(nextClientId++, ch, this);
            try {
                c.addressString = String.valueOf(ch.getRemoteAddress());
                c.selectionKey = ch.register(selector, SelectionKey.OP_READ, c);
            } catch (IOException e) {
                closeQuietly(ch);
                continue;
            }
            clients.add(c);
            totalConnections++;
        }
    }

    /** Best-effort error line to a connection we refuse, then close. Never blocks the loop. */
    private void rejectConnection(SocketChannel ch, byte[] error) {
        rejectedConnections++;
        try {
            ch.write(ByteBuffer.wrap(error));
        } catch (IOException ignored) {
            // the client gets a reset instead of the message
        }
        closeQuietly(ch);
    }

    /**
     * Reads once from the socket into the client's query buffer and executes every complete
     * command found there.
     *
     * <p>Bytes go straight into the client's own buffer (no intermediate copy). We read once
     * per readiness event rather than looping until EAGAIN: if more data is waiting, the
     * selector reports the socket ready again on the next iteration, and meanwhile other
     * clients get their turn, so one fast writer cannot starve the rest (fairness).
     */
    private void handleRead(Client c) throws IOException {
        c.in.ensureWritable(READ_CHUNK);
        int n = c.channel.read(c.in.nioWritable());
        if (n < 0) {
            closeClient(c); // orderly shutdown by the peer
            return;
        }
        if (n == 0) {
            return;
        }
        c.in.advanceWriter(n);
        dispatcher.processInput(c);
        // Whatever is left is a partial command, or input queued behind a blocked or paused
        // client. Cap it: otherwise one connection could stream gigabytes into our memory
        // (a giant fake bulk length, or pipelining forever behind a BLPOP).
        if (!c.closed && c.in.readableBytes() > config.clientQueryBufferLimit()) {
            queryLimitDisconnections++;
            Log.warn("Closing client that reached max query buffer length: %s (qbuf=%d)", c, c.in.readableBytes());
            closeClient(c);
        }
    }

    /**
     * Backpressure: the client is sending commands faster than it reads the replies. Stop
     * reading from its socket. Its requests then pile up in the kernel, the TCP window closes,
     * and the client's own writes block: the slow side is slowed down instead of our memory
     * absorbing the difference. Commands already buffered stay put until the backlog drains
     * (see writeToClient).
     */
    void pauseReads(Client c) {
        if (c.readPaused || c.closed || c.selectionKey == null) {
            return;
        }
        c.readPaused = true;
        readPauses++;
        SelectionKey key = c.selectionKey;
        key.interestOps(key.interestOps() & ~SelectionKey.OP_READ);
    }

    private void resumeReads(Client c) {
        c.readPaused = false;
        SelectionKey key = c.selectionKey;
        key.interestOps(key.interestOps() | SelectionKey.OP_READ);
        if (c.in.isReadable()) {
            resumedClients.add(c);
        }
    }

    /**
     * Called from the reply path when a client's backlog is past the lower of its limits.
     * Applies Redis's rules: at the hard limit, disconnect now; at the soft limit, start a
     * timer and disconnect if the backlog is still that big {@code softSeconds} later.
     */
    void checkOutputLimit(Client c, OutputBufferLimit limit) {
        long used = c.out.readableBytes();
        boolean hard = limit.hard() > 0 && used >= limit.hard();
        boolean soft = false;
        if (limit.soft() > 0 && used >= limit.soft()) {
            long now = System.currentTimeMillis();
            if (c.softLimitSince == 0) {
                c.softLimitSince = now;
            }
            soft = now - c.softLimitSince >= limit.softSeconds() * 1000L;
        } else {
            c.softLimitSince = 0;
        }
        if (hard || soft) {
            outputLimitDisconnections++;
            Log.warn("Client %s scheduled to be closed for overcoming of output buffer limits (%s limit, %d bytes)",
                    c, hard ? "hard" : "soft", used);
            c.closeAsap = true;
            closeAsapClients.add(c);
        }
    }

    void addPendingWrite(Client c) {
        pendingWrites.add(c);
    }

    /**
     * Runs right before the loop blocks in select(). Flushes every client that has replies
     * waiting. Most replies fit in the socket's send buffer and are written here directly,
     * without ever registering interest in OP_WRITE (that would cost an extra select round-trip).
     */
    private void beforeSleep() {
        // Clients whose backlog drained: run the commands that waited in their query buffer.
        if (!resumedClients.isEmpty()) {
            ArrayList<Client> resumed = resumedClients;
            resumedClients = new ArrayList<>();
            for (Client c : resumed) {
                if (!c.closed) {
                    dispatcher.processInput(c);
                }
            }
        }
        // Clients that were just unblocked may have more commands pipelined behind their BLPOP.
        // Running them can unblock others in turn, so drain until nothing is left.
        Client unblocked;
        while ((unblocked = blocking.pollUnblocked()) != null) {
            if (!unblocked.closed) {
                dispatcher.processInput(unblocked);
            }
        }
        // AOF first, replies second: a client must never see +OK for a write that could still
        // be lost because it was only in our memory. (With appendfsync always this fsyncs here.)
        if (aof != null) {
            aof.flush();
        }
        if (!closeAsapClients.isEmpty()) {
            ArrayList<Client> doomed = closeAsapClients;
            closeAsapClients = new ArrayList<>();
            for (Client c : doomed) {
                closeClient(c);
            }
        }
        if (pendingWrites.isEmpty()) {
            return;
        }
        // Index loop: writing may close clients, but never adds to pendingWrites.
        for (int i = 0; i < pendingWrites.size(); i++) {
            Client c = pendingWrites.get(i);
            c.pendingWrite = false;
            if (c.closed) {
                continue;
            }
            try {
                writeToClient(c);
            } catch (IOException e) {
                closeClient(c);
            }
        }
        pendingWrites.clear();
    }

    /**
     * Writes as much of the reply buffer as the kernel accepts. If the socket's send buffer is
     * full (slow reader, or a huge reply), we keep the rest and ask the selector to tell us
     * when the socket is writable again (OP_WRITE). Once drained, we stop watching OP_WRITE,
     * otherwise select() would return immediately forever (a writable socket is almost always
     * writable) and the loop would spin at 100% CPU.
     */
    private void writeToClient(Client c) throws IOException {
        while (c.out.isReadable()) {
            int n = c.channel.write(c.out.nioReadable());
            if (n == 0) {
                break; // kernel send buffer is full
            }
            c.out.advanceReader(n);
        }
        long left = c.out.readableBytes();
        OutputBufferLimit limit = c.outputLimit();
        if (left < limit.soft()) {
            c.softLimitSince = 0; // the client caught up: the soft-limit clock starts over
        }
        if (c.readPaused && left <= config.outputBackpressureSize() / 2) {
            // Hysteresis: resume at half the threshold, not just below it, so a client hovering
            // around the limit doesn't flip OP_READ on and off for every reply.
            resumeReads(c);
        }
        SelectionKey key = c.selectionKey;
        if (c.out.isReadable()) {
            if ((key.interestOps() & SelectionKey.OP_WRITE) == 0) {
                key.interestOps(key.interestOps() | SelectionKey.OP_WRITE);
            }
        } else {
            if ((key.interestOps() & SelectionKey.OP_WRITE) != 0) {
                key.interestOps(key.interestOps() & ~SelectionKey.OP_WRITE);
            }
            if (c.closeAfterReply) {
                closeClient(c);
                return;
            }
            c.out.shrinkIfIdle(1024 * 1024, 4 * 1024);
        }
    }

    /** Periodic background work ("serverCron" in Redis), runs hz times per second. */
    private void cron() {
        // Active expiry may use at most 25% of the cron interval (Redis: ACTIVE_EXPIRE_CYCLE_SLOW_TIME_PERC).
        long budgetNanos = 1_000_000_000L / config.hz() / 4;
        db.activeExpireCycle(budgetNanos);
        if (aof != null) {
            aof.checkRewriteDone();
            if (aof.shouldAutoRewrite(config.autoAofRewriteMinSize(), config.autoAofRewritePercentage())) {
                Log.info("Starting automatic rewriting of AOF on %d%% growth", config.autoAofRewritePercentage());
                aof.startRewrite(db.snapshot());
            }
        }
        for (Client c : clients) {
            c.in.shrinkIfIdle(1024 * 1024, 4 * 1024);
        }
    }

    void closeClient(Client c) {
        if (c.closed) {
            return;
        }
        c.closed = true;
        clients.remove(c);
        pubSub.removeClient(c);
        blocking.removeClient(c);
        if (c.selectionKey != null) {
            c.selectionKey.cancel();
        }
        closeQuietly(c.channel);
    }

    private void shutdown() {
        Log.info("Shutting down");
        for (Client c : new ArrayList<>(clients)) {
            closeClient(c);
        }
        closeQuietly(serverChannel);
        try {
            selector.close();
        } catch (IOException ignored) {
            // nothing useful to do
        }
        if (aof != null) {
            try {
                aof.close(); // final write + fsync
            } catch (IOException e) {
                Log.warn("Error closing the AOF: %s", e.getMessage());
            }
        }
    }

    private static void closeQuietly(java.io.Closeable c) {
        if (c == null) {
            return;
        }
        try {
            c.close();
        } catch (IOException ignored) {
            // nothing useful to do
        }
    }
}
