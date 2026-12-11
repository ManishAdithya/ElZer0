package io.github.manishadithya.redis;

import io.github.manishadithya.redis.server.Log;
import io.github.manishadithya.redis.server.RedisServer;
import io.github.manishadithya.redis.server.ServerConfig;

public final class Main {

    private Main() {
    }

    public static void main(String[] args) throws Exception {
        ServerConfig config;
        try {
            config = ServerConfig.fromArgs(args);
        } catch (IllegalArgumentException e) {
            System.err.println(e.getMessage());
            System.exit(1);
            return;
        }
        // A password on the command line is visible to every user via ps; the environment isn't.
        String envPass = System.getenv("ELZER0_REQUIREPASS");
        if (config.requirepass() == null && envPass != null) {
            config.requirepass(envPass);
        }
        RedisServer server = new RedisServer(config);
        // Ctrl+C / SIGTERM: stop the loop cleanly (flushes and fsyncs the AOF when enabled).
        Runtime.getRuntime().addShutdownHook(new Thread(server::stop, "shutdown"));
        try {
            server.start();
        } catch (java.io.IOException e) {
            Log.warn("Could not start server on port %d: %s", config.port(), e.getMessage());
            if (String.valueOf(e.getMessage()).contains("loopback connection")) {
                // On Windows, Selector.open() creates an AF_UNIX socket file in %TEMP%; some
                // machines block that. Pointing the JDK at another directory fixes it.
                Log.warn("Windows hint: run with -Djdk.net.unixdomain.tmpdir=. "
                        + "(the JDK could not create its internal socket in %TEMP%)");
            }
            System.exit(1);
        }
        server.awaitTermination();
    }
}
