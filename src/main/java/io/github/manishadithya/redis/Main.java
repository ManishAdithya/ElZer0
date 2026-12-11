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
        RedisServer server = new RedisServer(config);
        // Ctrl+C / SIGTERM: stop the loop cleanly (flushes and fsyncs the AOF when enabled).
        Runtime.getRuntime().addShutdownHook(new Thread(server::stop, "shutdown"));
        try {
            server.start();
        } catch (java.io.IOException e) {
            Log.warn("Could not start server on port %d: %s", config.port(), e.getMessage());
            System.exit(1);
        }
        server.awaitTermination();
    }
}
