package io.github.manishadithya.redis.persistence;

import io.github.manishadithya.redis.command.Args;
import io.github.manishadithya.redis.protocol.ByteBuf;
import io.github.manishadithya.redis.protocol.ProtocolException;
import io.github.manishadithya.redis.protocol.RespParser;
import io.github.manishadithya.redis.server.Log;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.function.Consumer;

/**
 * Replays an AOF at startup by feeding each command to the normal command executor.
 *
 * <h2>Truncated last entry</h2>
 * If the server (or the machine) dies in the middle of a write, the file can end with half a
 * command, e.g. {@code *3\r\n$3\r\nSET\r\n$1\r\nk\r\n$5\r\nhel}. Everything before it is valid,
 * and that half command was never acknowledged to the client (replies are sent only after the
 * AOF write). So, like Redis with {@code aof-load-truncated yes}, we load everything up to the
 * last complete command, log a warning, and cut the garbage off the file so future appends start
 * at a clean command boundary.
 *
 * <p>Same for a transaction that was cut off: if the file ends after MULTI but before EXEC, the
 * whole partial transaction is dropped (truncated from the MULTI on), preserving atomicity.
 *
 * <p>Corruption in the <em>middle</em> of the file is different: that is not a crash artifact,
 * so loading fails loudly rather than silently dropping data.
 */
public final class AofLoader {

    public record Result(long commands, long bytesLoaded, boolean truncated) {
    }

    private AofLoader() {
    }

    public static Result load(Path path, Consumer<byte[][]> executor) throws IOException {
        if (!Files.exists(path)) {
            return new Result(0, 0, false);
        }
        try (FileChannel ch = FileChannel.open(path, StandardOpenOption.READ, StandardOpenOption.WRITE)) {
            long fileSize = ch.size();
            ByteBuf buf = new ByteBuf(64 * 1024);
            RespParser parser = new RespParser();
            long consumed = 0;        // file offset of buf.readIndex()
            long lastGood = 0;        // file offset just after the last complete command
            long multiStart = -1;     // file offset of an open MULTI, -1 if none
            long commands = 0;

            boolean eof = false;
            while (!eof) {
                buf.ensureWritable(64 * 1024);
                int n = ch.read(ByteBuffer.wrap(buf.array(), buf.writeIndex(), buf.writableBytes()));
                if (n < 0) {
                    eof = true;
                    continue;
                }
                buf.advanceWriter(n);
                while (buf.isReadable()) {
                    if (!parser.inMiddleOfCommand() && buf.getByte(buf.readIndex()) != '*') {
                        throw badFormat(path, consumed, "expected '*'");
                    }
                    int before = buf.readableBytes();
                    byte[][] args;
                    try {
                        args = parser.parseCommand(buf);
                    } catch (ProtocolException e) {
                        throw badFormat(path, consumed, e.getMessage());
                    }
                    consumed += before - buf.readableBytes();
                    if (args == null) {
                        break; // need more bytes (or this is the truncated tail)
                    }
                    if (args.length == 0) {
                        lastGood = consumed;
                        continue;
                    }
                    if (Args.is(args[0], "MULTI")) {
                        multiStart = lastGood;
                    } else if (Args.is(args[0], "EXEC")) {
                        multiStart = -1;
                    }
                    executor.accept(args);
                    commands++;
                    lastGood = consumed;
                }
            }

            long keepUpTo = multiStart >= 0 ? multiStart : lastGood;
            boolean truncated = keepUpTo < fileSize;
            if (truncated) {
                Log.warn("!!! Warning: short read while loading the AOF file %s !!!", path);
                Log.warn("AOF loaded anyway: dropping the last %d bytes (incomplete %s at offset %d)",
                        fileSize - keepUpTo, multiStart >= 0 ? "MULTI/EXEC block" : "command", keepUpTo);
                ch.truncate(keepUpTo);
                ch.force(true);
            }
            return new Result(commands, keepUpTo, truncated);
        }
    }

    private static IOException badFormat(Path path, long offset, String detail) {
        return new IOException("Bad file format reading the append only file " + path
                + " at offset " + offset + ": " + detail);
    }
}
