package io.github.manishadithya.redis.integration;

import io.github.manishadithya.redis.server.ServerConfig;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import redis.clients.jedis.DefaultJedisClientConfig;
import redis.clients.jedis.HostAndPort;
import redis.clients.jedis.Jedis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

class AuthIT {

    static final String PASSWORD = "correct-horse-battery-staple";

    @Nested
    class WithPassword extends ServerTestBase {

        @Override
        protected ServerConfig config() {
            return super.config().requirepass(PASSWORD);
        }

        @Override
        protected Jedis newJedis() {
            return new Jedis(new HostAndPort("127.0.0.1", server.port()),
                    DefaultJedisClientConfig.builder().password(PASSWORD).timeoutMillis(5000).build());
        }

        @Test
        void commandsAreRefusedUntilAuth() throws Exception {
            try (RawConnection c = new RawConnection(server.port())) {
                c.send("PING\r\n");
                assertEquals("-NOAUTH Authentication required.\r\n", c.expect("-NOAUTH Authentication required.\r\n"));
                c.send("SET k v\r\n");
                assertEquals("-NOAUTH Authentication required.\r\n", c.expect("-NOAUTH Authentication required.\r\n"));

                String wrong = "-WRONGPASS invalid username-password pair or user is disabled.\r\n";
                c.send("AUTH nope\r\n");
                assertEquals(wrong, c.expect(wrong));
                c.send("AUTH admin " + PASSWORD + "\r\n");
                assertEquals(wrong, c.expect(wrong), "only the default user exists");

                c.send("AUTH " + PASSWORD + "\r\nPING\r\n");
                assertEquals("+OK\r\n+PONG\r\n", c.expect("+OK\r\n+PONG\r\n"));
            }
            assertFalse(jedis.exists("k"), "the unauthenticated SET never ran");
        }

        @Test
        void redis6StyleAuthWithDefaultUser() throws Exception {
            try (RawConnection c = new RawConnection(server.port())) {
                c.send("AUTH default " + PASSWORD + "\r\nECHO hi\r\n");
                assertEquals("+OK\r\n$2\r\nhi\r\n", c.expect("+OK\r\n$2\r\nhi\r\n"));
            }
        }

        @Test
        void quitWorksBeforeAuth() throws Exception {
            try (RawConnection c = new RawConnection(server.port())) {
                c.send("QUIT\r\n");
                assertEquals("+OK\r\n", c.expect("+OK\r\n"));
            }
        }

        @Test
        void jedisWithThePasswordWorksAndConfigDoesNotLeakIt() {
            jedis.set("k", "v");
            assertEquals("v", jedis.get("k"));
            assertFalse(jedis.configGet("*").containsKey("requirepass"));
            assertFalse(jedis.configGet("*").containsValue(PASSWORD));
        }
    }

    @Nested
    class WithoutPassword extends ServerTestBase {

        @Test
        void authWithoutAConfiguredPasswordIsAnError() throws Exception {
            try (RawConnection c = new RawConnection(server.port())) {
                String err = "-ERR AUTH <password> called without any password configured for the default user. "
                        + "Are you sure your configuration is correct?\r\n";
                c.send("AUTH anything\r\n");
                assertEquals(err, c.expect(err));
                c.send("AUTH default anything\r\nPING\r\n");
                assertEquals("+OK\r\n+PONG\r\n", c.expect("+OK\r\n+PONG\r\n"));
            }
        }

        @Test
        void loopbackClientsAreAcceptedByProtectedMode() {
            assertEquals("PONG", jedis.ping());
            assertEquals("yes", jedis.configGet("protected-mode").get("protected-mode"));
        }
    }
}
