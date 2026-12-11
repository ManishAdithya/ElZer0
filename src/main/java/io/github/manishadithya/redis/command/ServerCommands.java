package io.github.manishadithya.redis.command;

import io.github.manishadithya.redis.RedisException;
import io.github.manishadithya.redis.persistence.AppendOnlyFile;
import io.github.manishadithya.redis.server.Client;
import io.github.manishadithya.redis.server.OutputBufferLimit;
import io.github.manishadithya.redis.server.RedisServer;
import io.github.manishadithya.redis.server.ServerConfig;
import io.github.manishadithya.redis.store.GlobMatcher;

import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/** BGREWRITEAOF, CONFIG GET, INFO. */
final class ServerCommands {

    private ServerCommands() {
    }

    static void register(CommandRegistry r) {
        r.register("bgrewriteaof", 1, (c, a) -> {
            c.server().startAofRewrite();
            c.addSimple("Background append only file rewriting started");
        });

        r.register("config", -2, ServerCommands::config);
        r.register("info", -1, ServerCommands::info);
    }

    /** CONFIG GET pattern [pattern ...]. redis-benchmark and many clients query this on connect. */
    private static void config(Client c, byte[][] a) {
        if (!Args.is(a[1], "GET")) {
            throw new RedisException("ERR CONFIG " + Args.str(a[1]) + " is not supported by this server (only CONFIG GET)");
        }
        if (a.length < 3) {
            throw new RedisException("ERR wrong number of arguments for 'config|get' command");
        }
        Map<String, String> params = parameters(c.server().config());
        Map<String, String> matched = new LinkedHashMap<>();
        for (int i = 2; i < a.length; i++) {
            byte[] pattern = Args.lowerAscii(a[i]).getBytes(java.nio.charset.StandardCharsets.UTF_8);
            for (Map.Entry<String, String> e : params.entrySet()) {
                if (GlobMatcher.matches(pattern, e.getKey().getBytes(java.nio.charset.StandardCharsets.UTF_8))) {
                    matched.put(e.getKey(), e.getValue());
                }
            }
        }
        c.addArrayHeader(matched.size() * 2);
        for (Map.Entry<String, String> e : matched.entrySet()) {
            c.addBulk(e.getKey());
            c.addBulk(e.getValue());
        }
    }

    private static Map<String, String> parameters(ServerConfig cfg) {
        Map<String, String> p = new LinkedHashMap<>();
        p.put("port", String.valueOf(cfg.port()));
        p.put("bind", cfg.bind());
        p.put("protected-mode", cfg.protectedMode() ? "yes" : "no");
        // requirepass is deliberately not exposed: a secret shouldn't be one CONFIG GET * away.
        p.put("maxclients", String.valueOf(cfg.maxclients()));
        p.put("client-query-buffer-limit", String.valueOf(cfg.clientQueryBufferLimit()));
        p.put("output-backpressure-size", String.valueOf(cfg.outputBackpressureSize()));
        p.put("client-output-buffer-limit",
                "normal " + cfg.outputLimit(OutputBufferLimit.ClientClass.NORMAL).configString()
                        + " pubsub " + cfg.outputLimit(OutputBufferLimit.ClientClass.PUBSUB).configString());
        p.put("hz", String.valueOf(cfg.hz()));
        p.put("appendonly", cfg.appendOnly() ? "yes" : "no");
        p.put("appendfsync", cfg.appendFsync().configName());
        p.put("appendfilename", cfg.appendFilename());
        p.put("dir", cfg.dir());
        p.put("auto-aof-rewrite-percentage", String.valueOf(cfg.autoAofRewritePercentage()));
        p.put("auto-aof-rewrite-min-size", String.valueOf(cfg.autoAofRewriteMinSize()));
        p.put("save", ""); // no RDB snapshots
        p.put("databases", "1");
        return p;
    }

    /** INFO [section]: a subset of Redis's fields, in the same "key:value" text format. */
    private static void info(Client c, byte[][] a) {
        String section = a.length > 1 ? Args.str(a[1]).toLowerCase(Locale.ROOT) : "all";
        RedisServer s = c.server();
        StringBuilder sb = new StringBuilder();
        boolean all = section.equals("all") || section.equals("default") || section.equals("everything");
        if (all || section.equals("server")) {
            sb.append("# Server\r\n")
                    .append("redis_version:7.2.0-java-clone\r\n")
                    .append("redis_mode:standalone\r\n")
                    .append("process_id:").append(ProcessHandle.current().pid()).append("\r\n")
                    .append("tcp_port:").append(s.port()).append("\r\n")
                    .append("uptime_in_seconds:").append(s.uptimeMillis() / 1000).append("\r\n")
                    .append("java_version:").append(Runtime.version()).append("\r\n\r\n");
        }
        if (all || section.equals("clients")) {
            sb.append("# Clients\r\n")
                    .append("connected_clients:").append(s.connectedClients()).append("\r\n")
                    .append("blocked_clients:").append(s.blocking().blockedClientCount()).append("\r\n")
                    .append("client_recent_max_input_buffer:").append(s.maxInputBuffer()).append("\r\n")
                    .append("client_recent_max_output_buffer:").append(s.maxOutputBuffer()).append("\r\n")
                    .append("clients_read_paused:").append(s.readPausedClients()).append("\r\n")
                    .append("maxclients:").append(s.config().maxclients()).append("\r\n")
                    .append("pubsub_channels:").append(s.pubSub().channelCount()).append("\r\n\r\n");
        }
        if (all || section.equals("persistence")) {
            AppendOnlyFile aof = s.aof();
            sb.append("# Persistence\r\n")
                    .append("loading:0\r\n")
                    .append("aof_enabled:").append(aof != null ? 1 : 0).append("\r\n")
                    .append("aof_rewrite_in_progress:").append(aof != null && aof.rewriteInProgress() ? 1 : 0).append("\r\n")
                    .append("aof_rewrites:").append(aof == null ? 0 : aof.rewritesCompleted()).append("\r\n")
                    .append("aof_current_size:").append(aof == null ? 0 : aof.currentSize()).append("\r\n")
                    .append("aof_last_write_status:").append(aof != null && aof.lastWriteError() != null ? "err" : "ok")
                    .append("\r\n\r\n");
        }
        if (all || section.equals("stats")) {
            sb.append("# Stats\r\n")
                    .append("total_connections_received:").append(s.totalConnections()).append("\r\n")
                    .append("total_commands_processed:").append(s.totalCommands()).append("\r\n")
                    .append("rejected_connections:").append(s.rejectedConnections()).append("\r\n")
                    .append("client_output_buffer_limit_disconnections:").append(s.outputLimitDisconnections()).append("\r\n")
                    .append("client_query_buffer_limit_disconnections:").append(s.queryLimitDisconnections()).append("\r\n")
                    .append("total_read_pauses:").append(s.readPauses()).append("\r\n")
                    .append("expired_keys:").append(c.db().expiredKeys()).append("\r\n\r\n");
        }
        if (all || section.equals("keyspace")) {
            sb.append("# Keyspace\r\n");
            if (c.db().size() > 0) {
                sb.append("db0:keys=").append(c.db().size())
                        .append(",expires=").append(c.db().volatileKeyCount()).append(",avg_ttl=0\r\n");
            }
        }
        c.addBulk(sb.toString());
    }
}
