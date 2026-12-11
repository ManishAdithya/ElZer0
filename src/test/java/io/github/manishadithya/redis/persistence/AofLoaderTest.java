package io.github.manishadithya.redis.persistence;

import io.github.manishadithya.redis.protocol.RespWriter;
import io.github.manishadithya.redis.server.Log;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AofLoaderTest {

    @TempDir
    Path dir;

    @BeforeAll
    static void quiet() {
        Log.setQuiet(true);
    }

    private static byte[] cmds(String[]... commands) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (String[] c : commands) {
            out.write(RespWriter.encodeCommand(c));
        }
        return out.toByteArray();
    }

    private static List<String> load(Path file) throws IOException {
        List<String> seen = new ArrayList<>();
        AofLoader.load(file, args -> {
            StringBuilder sb = new StringBuilder();
            for (byte[] a : args) {
                sb.append(sb.isEmpty() ? "" : " ").append(new String(a, StandardCharsets.UTF_8));
            }
            seen.add(sb.toString());
        });
        return seen;
    }

    @Test
    void replaysEveryCommandInOrder() throws IOException {
        Path f = dir.resolve("a.aof");
        Files.write(f, cmds(new String[] {"SET", "a", "1"}, new String[] {"RPUSH", "l", "x", "y"}, new String[] {"DEL", "a"}));
        assertEquals(List.of("SET a 1", "RPUSH l x y", "DEL a"), load(f));
    }

    @Test
    void missingFileIsAnEmptyDataset() throws IOException {
        assertEquals(List.of(), load(dir.resolve("nope.aof")));
    }

    @Test
    void truncatedLastCommandIsDroppedAndFileRepaired() throws IOException {
        byte[] good = cmds(new String[] {"SET", "a", "1"}, new String[] {"SET", "b", "2"});
        byte[] partial = cmds(new String[] {"SET", "c", "hello"});
        // Simulate a crash at every possible point inside the last command.
        for (int cut = 1; cut < partial.length; cut++) {
            Path f = dir.resolve("t" + cut + ".aof");
            byte[] content = new byte[good.length + cut];
            System.arraycopy(good, 0, content, 0, good.length);
            System.arraycopy(partial, 0, content, good.length, cut);
            Files.write(f, content);

            assertEquals(List.of("SET a 1", "SET b 2"), load(f), "cut at " + cut);
            assertEquals(good.length, Files.size(f), "file truncated to the last complete command");
        }
    }

    @Test
    void unfinishedTransactionIsDroppedEntirely() throws IOException {
        Path f = dir.resolve("multi.aof");
        byte[] before = cmds(new String[] {"SET", "a", "1"});
        byte[] tx = cmds(new String[] {"MULTI"}, new String[] {"SET", "b", "2"}, new String[] {"INCR", "n"});
        byte[] content = new byte[before.length + tx.length];
        System.arraycopy(before, 0, content, 0, before.length);
        System.arraycopy(tx, 0, content, before.length, tx.length);
        Files.write(f, content); // MULTI ... but no EXEC: crashed mid-transaction

        AofLoader.Result r = AofLoader.load(f, args -> { });
        assertTrue(r.truncated());
        assertEquals(before.length, Files.size(f), "everything from MULTI on is removed");
    }

    @Test
    void completeTransactionIsKept() throws IOException {
        Path f = dir.resolve("multi-ok.aof");
        Files.write(f, cmds(new String[] {"MULTI"}, new String[] {"SET", "b", "2"}, new String[] {"EXEC"}));
        assertEquals(List.of("MULTI", "SET b 2", "EXEC"), load(f));
        AofLoader.Result r = AofLoader.load(f, args -> { });
        assertFalse(r.truncated());
    }

    @Test
    void corruptionInTheMiddleFailsLoudly() throws IOException {
        Path f = dir.resolve("bad.aof");
        byte[] a = cmds(new String[] {"SET", "a", "1"});
        byte[] b = cmds(new String[] {"SET", "b", "2"});
        byte[] junk = "garbage\r\n".getBytes(StandardCharsets.US_ASCII);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(a);
        out.write(junk);
        out.write(b);
        Files.write(f, out.toByteArray());
        IOException e = assertThrows(IOException.class, () -> load(f));
        assertTrue(e.getMessage().contains("Bad file format"), e.getMessage());
    }
}
