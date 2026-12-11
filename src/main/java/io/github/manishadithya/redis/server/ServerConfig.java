package io.github.manishadithya.redis.server;

/**
 * Server settings, parsed from command-line arguments in Redis style:
 * {@code --port 6380 --bind 127.0.0.1}.
 */
public final class ServerConfig {

    private int port = 6379;
    private String bind = "0.0.0.0";
    private int hz = 10;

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
                  --hz <n>                      background task frequency per second (default 10)""";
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

    public ServerConfig hz(int hz) {
        this.hz = hz;
        return this;
    }
}
