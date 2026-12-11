package io.github.manishadithya.redis.server;

import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/** Minimal logger in Redis's log line style: "pid:M 11 Dec 2026 09:00:00.000 * message". */
public final class Log {

    private static final DateTimeFormatter FORMAT =
            DateTimeFormatter.ofPattern("dd MMM yyyy HH:mm:ss.SSS", Locale.ENGLISH);
    private static final long PID = ProcessHandle.current().pid();
    private static volatile boolean quiet = Boolean.getBoolean("redisclone.quiet");

    private Log() {
    }

    public static void setQuiet(boolean q) {
        quiet = q;
    }

    public static void info(String format, Object... args) {
        log('*', format, args);
    }

    public static void warn(String format, Object... args) {
        log('#', format, args);
    }

    private static void log(char level, String format, Object... args) {
        if (quiet && level == '*') {
            return;
        }
        String msg = args.length == 0 ? format : String.format(format, args);
        String line = PID + ":M " + LocalDateTime.now().format(FORMAT) + " " + level + " " + msg;
        if (level == '#') {
            System.err.println(line);
        } else {
            System.out.println(line);
        }
    }
}
