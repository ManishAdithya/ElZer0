package io.github.manishadithya.redis.integration;

import org.junit.jupiter.api.Test;
import redis.clients.jedis.Jedis;
import redis.clients.jedis.JedisPubSub;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class PubSubIT extends ServerTestBase {

    @Test
    void subscribeAndReceiveOverRawSocket() throws Exception {
        try (RawConnection sub = new RawConnection(server.port())) {
            sub.send("SUBSCRIBE news sports\r\n");
            String confirm = "*3\r\n$9\r\nsubscribe\r\n$4\r\nnews\r\n:1\r\n"
                    + "*3\r\n$9\r\nsubscribe\r\n$6\r\nsports\r\n:2\r\n";
            assertEquals(confirm, sub.expect(confirm));

            assertEquals(1, jedis.publish("news", "hello"));
            assertEquals(0, jedis.publish("weather", "rain"));
            String msg = "*3\r\n$7\r\nmessage\r\n$4\r\nnews\r\n$5\r\nhello\r\n";
            assertEquals(msg, sub.expect(msg));

            sub.send("UNSUBSCRIBE news\r\n");
            String unsub = "*3\r\n$11\r\nunsubscribe\r\n$4\r\nnews\r\n:1\r\n";
            assertEquals(unsub, sub.expect(unsub));
            assertEquals(0, jedis.publish("news", "nobody listening"));
            assertEquals(1, jedis.publish("sports", "goal"));
            String goal = "*3\r\n$7\r\nmessage\r\n$6\r\nsports\r\n$4\r\ngoal\r\n";
            assertEquals(goal, sub.expect(goal));
        }
    }

    @Test
    void subscribedClientCanOnlyRunPubSubCommands() throws Exception {
        try (RawConnection sub = new RawConnection(server.port())) {
            sub.send("SUBSCRIBE ch\r\n");
            sub.expect("*3\r\n$9\r\nsubscribe\r\n$2\r\nch\r\n:1\r\n");
            sub.send("GET k\r\n");
            String err = "-ERR Can't execute 'get': only (P|S)SUBSCRIBE / (P|S)UNSUBSCRIBE / PING / QUIT / RESET"
                    + " are allowed in this context\r\n";
            assertEquals(err, sub.expect(err));
            sub.send("PING\r\n");
            String pong = "*2\r\n$4\r\npong\r\n$0\r\n\r\n";
            assertEquals(pong, sub.expect(pong));
            sub.send("UNSUBSCRIBE\r\n"); // no args = all channels
            String unsub = "*3\r\n$11\r\nunsubscribe\r\n$2\r\nch\r\n:0\r\n";
            assertEquals(unsub, sub.expect(unsub));
            sub.send("PING\r\n"); // back to normal mode
            assertEquals("+PONG\r\n", sub.expect("+PONG\r\n"));
        }
    }

    @Test
    void patternSubscriptions() throws Exception {
        try (RawConnection sub = new RawConnection(server.port())) {
            sub.send("PSUBSCRIBE news.*\r\n");
            sub.expect("*3\r\n$10\r\npsubscribe\r\n$6\r\nnews.*\r\n:1\r\n");
            assertEquals(1, jedis.publish("news.tech", "java"));
            String msg = "*4\r\n$8\r\npmessage\r\n$6\r\nnews.*\r\n$9\r\nnews.tech\r\n$4\r\njava\r\n";
            assertEquals(msg, sub.expect(msg));
        }
    }

    @Test
    void fanOutToManyJedisSubscribers() throws Exception {
        int subscribers = 5;
        CountDownLatch subscribed = new CountDownLatch(subscribers);
        CountDownLatch received = new CountDownLatch(subscribers * 3);
        List<String> messages = new CopyOnWriteArrayList<>();
        List<Thread> threads = new java.util.ArrayList<>();
        List<JedisPubSub> handlers = new java.util.ArrayList<>();
        for (int i = 0; i < subscribers; i++) {
            JedisPubSub handler = new JedisPubSub() {
                @Override
                public void onSubscribe(String channel, int count) {
                    subscribed.countDown();
                }

                @Override
                public void onMessage(String channel, String message) {
                    messages.add(message);
                    received.countDown();
                }
            };
            handlers.add(handler);
            Thread t = new Thread(() -> {
                try (Jedis j = newJedis()) {
                    j.subscribe(handler, "events");
                }
            });
            t.start();
            threads.add(t);
        }
        assertTrue(subscribed.await(5, TimeUnit.SECONDS));
        assertEquals(subscribers, jedis.publish("events", "one"));
        jedis.publish("events", "two");
        jedis.publish("events", "three");
        assertTrue(received.await(5, TimeUnit.SECONDS));
        assertEquals(subscribers * 3, messages.size());
        for (JedisPubSub h : handlers) {
            h.unsubscribe();
        }
        for (Thread t : threads) {
            t.join(5000);
        }
    }

    @Test
    void disconnectedSubscriberIsCleanedUp() throws Exception {
        RawConnection sub = new RawConnection(server.port());
        sub.send("SUBSCRIBE ch\r\n");
        sub.expect("*3\r\n$9\r\nsubscribe\r\n$2\r\nch\r\n:1\r\n");
        sub.close();
        long deadline = System.currentTimeMillis() + 2000;
        while (jedis.publish("ch", "x") != 0 && System.currentTimeMillis() < deadline) {
            Thread.sleep(10);
        }
        assertEquals(0, jedis.publish("ch", "x"));
    }
}
