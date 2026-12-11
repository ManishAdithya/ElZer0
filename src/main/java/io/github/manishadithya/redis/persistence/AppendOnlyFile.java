package io.github.manishadithya.redis.persistence;

import io.github.manishadithya.redis.protocol.ByteBuf;
import io.github.manishadithya.redis.protocol.RespWriter;
import io.github.manishadithya.redis.server.Log;
import io.github.manishadithya.redis.store.SnapshotEntry;

import java.io.Closeable;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * The append-only file: every write command, in RESP format, in execution order. Replaying it
 * from the top rebuilds the dataset.
 *
 * <h2>Write path</h2>
 * <ol>
 *   <li>{@link #append} (event loop, per command): encode into an in-memory buffer. No I/O.</li>
 *   <li>{@link #flush} (event loop, once per loop iteration, <em>before</em> replies are sent):
 *       one write() of everything appended during the iteration, then fsync according to the
 *       policy. Grouping all commands of an iteration into a single write and fsync is "group
 *       commit": with appendfsync always, 50 clients writing at once cost one fsync, not 50.</li>
 *   <li>Because flush runs before the replies are written to the sockets, a client never
 *       receives +OK for a write that isn't at least in the OS page cache (or on disk, with
 *       {@code always}).</li>
 * </ol>
 *
 * <h2>Threads</h2>
 * Only the event loop writes. With {@code everysec} a background thread calls fsync once a
 * second (fsync can block for a long time on a busy disk, and we never want the event loop to
 * wait for it). The AOF rewrite also runs on its own thread. {@link #channelLock} protects the
 * moment the file is swapped after a rewrite from a concurrent background fsync.
 */
public final class AppendOnlyFile implements Closeable {

    private final Path path;
    private final Path rewriteTmp;
    private final FsyncPolicy policy;
    private final Object channelLock = new Object();
    private volatile FileChannel channel;

    /** Commands appended during the current loop iteration, written by {@link #flush}. */
    private final ByteBuf buf = new ByteBuf(64 * 1024);

    /**
     * Non-null while a rewrite is running. The rewrite thread writes a snapshot of the dataset as
     * it was when the rewrite started; every write command executed <em>after</em> that is
     * captured here too, and appended to the new file before it replaces the old one, so no
     * write is lost.
     */
    private ByteBuf rewriteBuf;
    private CompletableFuture<Void> rewriteTask;
    private long rewriteStartedAt;

    private volatile boolean needsFsync;
    private final ScheduledExecutorService fsyncThread;
    private final ExecutorService rewriteThread;

    private long currentSize;
    private long sizeAfterLastRewrite;
    private IOException lastWriteError;
    private int rewritesCompleted;

    private AppendOnlyFile(Path path, FsyncPolicy policy) throws IOException {
        this.path = path;
        this.rewriteTmp = path.resolveSibling(path.getFileName() + ".rewrite.tmp");
        this.policy = policy;
        this.channel = openForAppend(path);
        this.currentSize = channel.size();
        this.sizeAfterLastRewrite = currentSize;
        this.rewriteThread = Executors.newSingleThreadExecutor(daemon("aof-rewrite"));
        if (policy == FsyncPolicy.EVERYSEC) {
            fsyncThread = Executors.newSingleThreadScheduledExecutor(daemon("aof-fsync"));
            fsyncThread.scheduleWithFixedDelay(this::backgroundFsync, 1, 1, TimeUnit.SECONDS);
        } else {
            fsyncThread = null;
        }
    }

    public static AppendOnlyFile open(Path path, FsyncPolicy policy) throws IOException {
        Path parent = path.toAbsolutePath().getParent();
        if (parent != null) {
            Files.createDirectories(parent);
        }
        return new AppendOnlyFile(path, policy);
    }

    private static FileChannel openForAppend(Path p) throws IOException {
        return FileChannel.open(p, StandardOpenOption.CREATE, StandardOpenOption.WRITE, StandardOpenOption.APPEND);
    }

    public Path path() {
        return path;
    }

    public FsyncPolicy policy() {
        return policy;
    }

    // ------------------------------------------------------------------ write path

    /** Event loop: queue one command for the next flush. */
    public void append(byte[][] args) {
        RespWriter.command(buf, args);
        if (rewriteBuf != null) {
            RespWriter.command(rewriteBuf, args);
        }
    }

    /**
     * Event loop, once per iteration before replies go out: write the buffered commands to the
     * file and fsync if the policy says so.
     *
     * <p>If the write fails (disk full...), the data stays in the buffer and is retried on the
     * next iteration, and {@link #lastWriteError()} makes the server refuse new writes so we
     * never acknowledge something we couldn't persist (Redis replies MISCONF in that case).
     */
    public void flush() {
        if (!buf.isReadable()) {
            return;
        }
        try {
            FileChannel ch = channel;
            while (buf.isReadable()) {
                int n = ch.write(ByteBuffer.wrap(buf.array(), buf.readIndex(), buf.readableBytes()));
                buf.advanceReader(n);
                currentSize += n;
            }
            switch (policy) {
                case ALWAYS -> ch.force(false); // block until it's on disk: durability first
                case EVERYSEC -> needsFsync = true; // the background thread will pick it up
                case NO -> {
                    // leave it to the OS
                }
            }
            if (lastWriteError != null) {
                Log.info("AOF write error resolved, accepting writes again");
            }
            lastWriteError = null;
        } catch (IOException e) {
            if (lastWriteError == null) {
                Log.warn("Error writing to the AOF file: %s", e.getMessage());
            }
            lastWriteError = e;
        }
    }

    private void backgroundFsync() {
        if (!needsFsync) {
            return;
        }
        needsFsync = false;
        synchronized (channelLock) {
            try {
                channel.force(false);
            } catch (IOException e) {
                needsFsync = true;
                Log.warn("Background AOF fsync failed: %s", e.getMessage());
            }
        }
    }

    public IOException lastWriteError() {
        return lastWriteError;
    }

    public long currentSize() {
        return currentSize;
    }

    // ------------------------------------------------------------------ rewrite

    public boolean rewriteInProgress() {
        return rewriteTask != null;
    }

    public int rewritesCompleted() {
        return rewritesCompleted;
    }

    /**
     * Event loop: start compacting the AOF. The snapshot was taken on the event loop just before
     * this call; serializing it happens on the rewrite thread. From this moment, appended
     * commands are also captured in {@link #rewriteBuf}.
     */
    public void startRewrite(List<SnapshotEntry> snapshot) {
        if (rewriteInProgress()) {
            throw new IllegalStateException("rewrite already in progress");
        }
        rewriteBuf = new ByteBuf(64 * 1024);
        rewriteStartedAt = System.currentTimeMillis();
        rewriteTask = CompletableFuture.runAsync(() -> {
            try {
                AofRewriter.write(snapshot, rewriteTmp);
            } catch (IOException e) {
                throw new CompletionException(e);
            }
        }, rewriteThread);
        Log.info("Background append only file rewriting started (%d keys)", snapshot.size());
    }

    /**
     * Event loop, called from the cron: if the rewrite thread has finished, append the writes
     * that happened meanwhile and atomically replace the old file with the new one.
     *
     * <p>Order matters: first flush the main buffer to the <em>old</em> file (those commands are
     * also in rewriteBuf), then append rewriteBuf to the new file and fsync it, and only then
     * rename it over the old file. A crash at any point leaves either the complete old file or
     * the complete new file, never a mix. Because this runs on the event loop, no command can
     * sneak in between these steps.
     */
    public void checkRewriteDone() {
        if (rewriteTask == null || !rewriteTask.isDone()) {
            return;
        }
        CompletableFuture<Void> task = rewriteTask;
        rewriteTask = null;
        ByteBuf tail = rewriteBuf;
        rewriteBuf = null;
        try {
            task.join();
        } catch (CompletionException e) {
            Log.warn("Background AOF rewrite failed: %s", e.getCause());
            deleteQuietly(rewriteTmp);
            return;
        }
        try {
            flush();
            try (FileChannel tmp = openForAppend(rewriteTmp)) {
                while (tail.isReadable()) {
                    tail.advanceReader(tmp.write(ByteBuffer.wrap(tail.array(), tail.readIndex(), tail.readableBytes())));
                }
                tmp.force(true);
            }
            synchronized (channelLock) {
                // Windows refuses to replace a file that is still open, so close it first.
                channel.close();
                try {
                    Files.move(rewriteTmp, path, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
                } finally {
                    channel = openForAppend(path);
                }
            }
            currentSize = channel.size();
            sizeAfterLastRewrite = currentSize;
            rewritesCompleted++;
            Log.info("Background AOF rewrite finished successfully in %d ms, new size %d bytes",
                    System.currentTimeMillis() - rewriteStartedAt, currentSize);
        } catch (IOException e) {
            Log.warn("Could not install rewritten AOF: %s", e.getMessage());
            deleteQuietly(rewriteTmp);
        }
    }

    /**
     * Redis's auto-aof-rewrite: rewrite when the file is at least {@code minSize} bytes and has
     * grown by {@code percentage}% since the last rewrite (or since startup).
     */
    public boolean shouldAutoRewrite(long minSize, int percentage) {
        if (rewriteInProgress() || percentage <= 0 || currentSize < minSize) {
            return false;
        }
        long base = Math.max(1, sizeAfterLastRewrite);
        return (currentSize - base) * 100 / base >= percentage;
    }

    // ------------------------------------------------------------------ shutdown

    /** Flush, fsync and close. Waits for a running rewrite so its thread doesn't write after us. */
    @Override
    public void close() throws IOException {
        flush();
        if (fsyncThread != null) {
            fsyncThread.shutdownNow();
        }
        rewriteThread.shutdownNow();
        synchronized (channelLock) {
            if (channel.isOpen()) {
                channel.force(true);
                channel.close();
            }
        }
        if (rewriteTask != null) {
            deleteQuietly(rewriteTmp);
        }
    }

    private static void deleteQuietly(Path p) {
        try {
            Files.deleteIfExists(p);
        } catch (IOException ignored) {
            // best effort
        }
    }

    private static java.util.concurrent.ThreadFactory daemon(String name) {
        return r -> {
            Thread t = new Thread(r, name);
            t.setDaemon(true);
            return t;
        };
    }
}
