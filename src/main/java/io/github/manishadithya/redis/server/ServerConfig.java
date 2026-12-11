package io.github.manishadithya.redis.server;

import io.github.manishadithya.redis.persistence.FsyncPolicy;

import java.nio.file.Path;

/**
 * Server settings, parsed from command-line arguments in Redis style:
 * {@code --port 6380 --appendonly yes --appendfsync always}.
 */
public final class ServerConfig {

    private int port = 6379;
    /** Loopback by default: exposing the server to the network has to be a deliberate choice. */
    private String bind = "127.0.0.1";
    private boolean protectedMode = true;
    private String requirepass;
    private int maxclients = 10_000;
    private long clientQueryBufferLimit = 1L << 30;
    private long outputBackpressureSize = 1L << 20;
    private OutputBufferLimit normalOutputLimit = new OutputBufferLimit(256L << 20, 64L << 20, 60);
    private OutputBufferLimit pubsubOutputLimit = new OutputBufferLimit(32L << 20, 8L << 20, 60);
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
                case "protected-mode" -> c.protectedMode(parseYesNo(opt, value));
                case "requirepass" -> c.requirepass(value);
                case "maxclients" -> c.maxclients(parseInt(opt, value, 1, 1_000_000));
                case "client-query-buffer-limit" -> c.clientQueryBufferLimit(parseSize(opt, value));
                case "output-backpressure-size" -> c.outputBackpressureSize(parseSize(opt, value));
                case "client-output-buffer-limit" -> c.parseOutputLimit(opt, value);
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
                  --bind <addr>                 address to listen on (default 127.0.0.1)
                  --protected-mode yes|no       without a password, refuse non-loopback clients (default yes)
                  --requirepass <password>      require AUTH (or set ELZER0_REQUIREPASS to keep it out of ps)
                  --maxclients <n>              maximum simultaneous connections (default 10000)
                  --client-query-buffer-limit <size>  max unprocessed input per client (default 1gb)
                  --output-backpressure-size <size>   stop reading from a client whose unsent replies
                                                reach this size, 0 = off (default 1mb)
                  --client-output-buffer-limit "<normal|pubsub> <hard> <soft> <seconds>"
                                                disconnect slow consumers (defaults:
                                                normal 256mb 64mb 60, pubsub 32mb 8mb 60)
                  --hz <n>                      background task frequency per second (default 10)
                  --appendonly yes|no           enable AOF persistence (default no)
                  --appendfsync always|everysec|no   fsync policy (default everysec)
                  --appendfilename <name>       AOF file name (default appendonly.aof)
                  --dir <path>                  directory for the AOF (default .)
                  --auto-aof-rewrite-percentage <n>  growth that triggers a rewrite, 0 = off (default 100)
                  --auto-aof-rewrite-min-size <bytes|Nkb|Nmb|Ngb>  minimum size for auto rewrite (default 64mb)""";
    }

    private void parseOutputLimit(String opt, String value) {
        String[] p = value.trim().split("\\s+");
        if (p.length != 4) {
            throw new IllegalArgumentException("Invalid value '" + value + "' for " + opt
                    + ", expected \"<normal|pubsub> <hard> <soft> <soft-seconds>\"");
        }
        OutputBufferLimit limit = new OutputBufferLimit(parseSize(opt, p[1]), parseSize(opt, p[2]),
                parseInt(opt, p[3], 0, Integer.MAX_VALUE));
        outputLimit(OutputBufferLimit.ClientClass.parse(p[0]), limit);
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
            long n = Math.multiplyExact(Long.parseLong(v), mult);
            if (n < 0) {
                throw new NumberFormatException();
            }
            return n;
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

    public boolean protectedMode() {
        return protectedMode;
    }

    public ServerConfig protectedMode(boolean protectedMode) {
        this.protectedMode = protectedMode;
        return this;
    }

    /** The password clients must send with AUTH, or null when authentication is off. */
    public String requirepass() {
        return requirepass;
    }

    public ServerConfig requirepass(String requirepass) {
        this.requirepass = requirepass == null || requirepass.isEmpty() ? null : requirepass;
        return this;
    }

    public int maxclients() {
        return maxclients;
    }

    public ServerConfig maxclients(int maxclients) {
        this.maxclients = maxclients;
        return this;
    }

    public long clientQueryBufferLimit() {
        return clientQueryBufferLimit;
    }

    public ServerConfig clientQueryBufferLimit(long bytes) {
        if (bytes < 1L << 20) {
            // Must hold at least one ordinary command; Redis enforces the same 1mb floor.
            throw new IllegalArgumentException("client-query-buffer-limit must be at least 1mb");
        }
        this.clientQueryBufferLimit = bytes;
        return this;
    }

    public long outputBackpressureSize() {
        return outputBackpressureSize;
    }

    public ServerConfig outputBackpressureSize(long bytes) {
        this.outputBackpressureSize = bytes;
        return this;
    }

    public OutputBufferLimit outputLimit(OutputBufferLimit.ClientClass cls) {
        return cls == OutputBufferLimit.ClientClass.PUBSUB ? pubsubOutputLimit : normalOutputLimit;
    }

    public ServerConfig outputLimit(OutputBufferLimit.ClientClass cls, OutputBufferLimit limit) {
        if (cls == OutputBufferLimit.ClientClass.PUBSUB) {
            pubsubOutputLimit = limit;
        } else {
            normalOutputLimit = limit;
        }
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
