package io.github.manishadithya.redis.server;

import io.github.manishadithya.redis.persistence.FsyncPolicy;

import java.nio.file.Path;

/**
 * Server settings, parsed from command-line arguments in Redis style:
 * {@code --port 6380 --appendonly yes --appendfsync always}.
 */
public final class ServerConfig {

    private int port = 6379;
    private String bind = "0.0.0.0";
    private int hz = 10;
    private boolean appendOnly = false;
    private FsyncPolicy appendFsync = FsyncPolicy.EVERYSEC;
    private String appendFilename = "appendonly.aof";
    private String dir = ".";
    private int autoAofRewritePercentage = 100;
    private long autoAofRewriteMinSize = 64L * 1024 * 1024;

    public static ServerConfig fromArgs(String[] args) {
        ServerConfig c = new ServerConfig();
        for (int i = 0; i < args.length; i++) {
            String opt = args[i];
            if (opt.equals("-h") || opt.equals("--help")) {
                throw new IllegalArgumentException(usage());
            }
            if (!opt.startsWith("--") || i + 1 >= args.length) {
                throw new IllegalArgumentException("Bad option '" + opt + "'\n" + usage());
            }
            String value = args[++i];
            switch (opt.substring(2).toLowerCase(java.util.Locale.ROOT)) {
                case "port" -> c.port(parseInt(opt, value, 0, 65535));
                case "bind" -> c.bind(value);
                case "hz" -> c.hz(parseInt(opt, value, 1, 500));
                case "appendonly" -> c.appendOnly(parseYesNo(opt, value));
                case "appendfsync" -> c.appendFsync(FsyncPolicy.parse(value));
                case "appendfilename" -> c.appendFilename(value);
                case "dir" -> c.dir(value);
                case "auto-aof-rewrite-percentage" -> c.autoAofRewritePercentage(parseInt(opt, value, 0, 1_000_000));
                case "auto-aof-rewrite-min-size" -> c.autoAofRewriteMinSize(parseSize(opt, value));
                default -> throw new IllegalArgumentException("Unknown option '" + opt + "'\n" + usage());
            }
        }
        return c;
    }

    public static String usage() {
        return """
                Usage: java -jar redis-clone.jar [options]
                  --port <n>                    TCP port, 0 = pick a free port (default 6379)
                  --bind <addr>                 address to listen on (default 0.0.0.0)
                  --hz <n>                      background task frequency per second (default 10)
                  --appendonly yes|no           enable AOF persistence (default no)
                  --appendfsync always|everysec|no   fsync policy (default everysec)
                  --appendfilename <name>       AOF file name (default appendonly.aof)
                  --dir <path>                  directory for the AOF (default .)
                  --auto-aof-rewrite-percentage <n>  growth that triggers a rewrite, 0 = off (default 100)
                  --auto-aof-rewrite-min-size <bytes|Nkb|Nmb|Ngb>  minimum size for auto rewrite (default 64mb)""";
    }

    private static boolean parseYesNo(String opt, String value) {
        return switch (value.toLowerCase(java.util.Locale.ROOT)) {
            case "yes" -> true;
            case "no" -> false;
            default -> throw new IllegalArgumentException("Invalid value '" + value + "' for " + opt + ", expected yes or no");
        };
    }

    private static long parseSize(String opt, String value) {
        String v = value.toLowerCase(java.util.Locale.ROOT);
        long mult = 1;
        if (v.endsWith("gb")) {
            mult = 1L << 30;
        } else if (v.endsWith("mb")) {
            mult = 1L << 20;
        } else if (v.endsWith("kb")) {
            mult = 1L << 10;
        }
        if (mult > 1) {
            v = v.substring(0, v.length() - 2);
        }
        try {
            return Math.multiplyExact(Long.parseLong(v), mult);
        } catch (NumberFormatException | ArithmeticException e) {
            throw new IllegalArgumentException("Invalid size '" + value + "' for " + opt);
        }
    }

    private static int parseInt(String opt, String value, int min, int max) {
        try {
            int v = Integer.parseInt(value);
            if (v < min || v > max) {
                throw new NumberFormatException();
            }
            return v;
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("Invalid value '" + value + "' for " + opt);
        }
    }

    public int port() {
        return port;
    }

    public ServerConfig port(int port) {
        this.port = port;
        return this;
    }

    public String bind() {
        return bind;
    }

    public ServerConfig bind(String bind) {
        this.bind = bind;
        return this;
    }

    public int hz() {
        return hz;
    }

    public boolean appendOnly() {
        return appendOnly;
    }

    public ServerConfig appendOnly(boolean appendOnly) {
        this.appendOnly = appendOnly;
        return this;
    }

    public FsyncPolicy appendFsync() {
        return appendFsync;
    }

    public ServerConfig appendFsync(FsyncPolicy appendFsync) {
        this.appendFsync = appendFsync;
        return this;
    }

    public String appendFilename() {
        return appendFilename;
    }

    public ServerConfig appendFilename(String appendFilename) {
        this.appendFilename = appendFilename;
        return this;
    }

    public String dir() {
        return dir;
    }

    public ServerConfig dir(String dir) {
        this.dir = dir;
        return this;
    }

    public Path aofPath() {
        return Path.of(dir).resolve(appendFilename);
    }

    public int autoAofRewritePercentage() {
        return autoAofRewritePercentage;
    }

    public ServerConfig autoAofRewritePercentage(int percentage) {
        this.autoAofRewritePercentage = percentage;
        return this;
    }

    public long autoAofRewriteMinSize() {
        return autoAofRewriteMinSize;
    }

    public ServerConfig autoAofRewriteMinSize(long bytes) {
        this.autoAofRewriteMinSize = bytes;
        return this;
    }

    public ServerConfig hz(int hz) {
        this.hz = hz;
        return this;
    }
}
