package io.github.manishadithya.redis.persistence;

import io.github.manishadithya.redis.protocol.ByteBuf;
import io.github.manishadithya.redis.protocol.RespWriter;
import io.github.manishadithya.redis.store.ByteString;
import io.github.manishadithya.redis.store.RedisHash;
import io.github.manishadithya.redis.store.RedisList;
import io.github.manishadithya.redis.store.RedisSet;
import io.github.manishadithya.redis.store.SnapshotEntry;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Map;

/**
 * Writes the shortest command sequence that recreates a snapshot. A key that was INCRed a
 * million times becomes a single SET; a list built by 10,000 LPUSH/LPOP becomes a few RPUSHes.
 * Runs on the rewrite thread and only touches the snapshot, never live data.
 */
final class AofRewriter {

    /** Elements per RPUSH/HSET/SADD command, like Redis's AOF_REWRITE_ITEMS_PER_CMD. */
    static final int ITEMS_PER_COMMAND = 64;

    private static final byte[] SET = ascii("SET");
    private static final byte[] RPUSH = ascii("RPUSH");
    private static final byte[] HSET = ascii("HSET");
    private static final byte[] SADD = ascii("SADD");
    private static final byte[] PEXPIREAT = ascii("PEXPIREAT");

    private AofRewriter() {
    }

    static void write(List<SnapshotEntry> snapshot, Path target) throws IOException {
        try (FileChannel ch = FileChannel.open(target, StandardOpenOption.CREATE,
                StandardOpenOption.TRUNCATE_EXISTING, StandardOpenOption.WRITE)) {
            ByteBuf out = new ByteBuf(256 * 1024);
            for (SnapshotEntry e : snapshot) {
                writeEntry(out, e);
                if (out.readableBytes() >= 128 * 1024) {
                    drain(out, ch);
                }
            }
            drain(out, ch);
            ch.force(true);
        }
    }

    private static void writeEntry(ByteBuf out, SnapshotEntry e) {
        byte[] key = e.key().bytes();
        switch (e.value()) {
            case byte[] v -> RespWriter.command(out, new byte[][] {SET, key, v});
            case RedisList list -> batched(out, RPUSH, key, list.iterator(), 1, list.size());
            case RedisSet set -> {
                Iterator<ByteString> it = set.iterator();
                batched(out, SADD, key, new Iterator<>() {
                    public boolean hasNext() {
                        return it.hasNext();
                    }

                    public byte[] next() {
                        return it.next().bytes();
                    }
                }, 1, set.size());
            }
            case RedisHash hash -> {
                Iterator<Map.Entry<ByteString, byte[]>> it = hash.entrySet().iterator();
                List<byte[]> flat = new ArrayList<>(hash.size() * 2);
                while (it.hasNext()) {
                    Map.Entry<ByteString, byte[]> f = it.next();
                    flat.add(f.getKey().bytes());
                    flat.add(f.getValue());
                }
                batched(out, HSET, key, flat.iterator(), 2, hash.size());
            }
            default -> throw new IllegalStateException("unknown value type " + e.value().getClass());
        }
        if (e.expireAt() >= 0) {
            RespWriter.command(out, new byte[][] {PEXPIREAT, key, ascii(Long.toString(e.expireAt()))});
        }
    }

    /** Emits CMD key item item ... with at most ITEMS_PER_COMMAND items (x width) per command. */
    private static void batched(ByteBuf out, byte[] cmd, byte[] key, Iterator<byte[]> items, int width, int count) {
        int remaining = count;
        while (remaining > 0) {
            int n = Math.min(remaining, ITEMS_PER_COMMAND);
            byte[][] args = new byte[2 + n * width][];
            args[0] = cmd;
            args[1] = key;
            for (int i = 2; i < args.length; i++) {
                args[i] = items.next();
            }
            RespWriter.command(out, args);
            remaining -= n;
        }
    }

    private static void drain(ByteBuf out, FileChannel ch) throws IOException {
        while (out.isReadable()) {
            out.advanceReader(ch.write(ByteBuffer.wrap(out.array(), out.readIndex(), out.readableBytes())));
        }
    }

    private static byte[] ascii(String s) {
        return s.getBytes(StandardCharsets.US_ASCII);
    }
}
