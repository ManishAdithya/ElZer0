package io.github.manishadithya.redis.command;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.Locale;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;

class CommandRegistryTest {

    private final CommandRegistry registry = CommandRegistry.createDefault();

    private static byte[] b(String s) {
        return s.getBytes(StandardCharsets.US_ASCII);
    }

    @Test
    void lookupIsCaseInsensitive() {
        Command get = registry.lookup(b("get"));
        assertEquals("get", get.name());
        assertSame(get, registry.lookup(b("GET")));
        assertSame(get, registry.lookup(b("gEt")));
    }

    @Test
    void everyRegisteredCommandIsFoundByTheByteTable() {
        for (Command c : registry.all()) {
            assertSame(c, registry.lookup(b(c.name())));
            assertSame(c, registry.lookup(b(c.name().toUpperCase(Locale.ROOT))));
        }
    }

    @Test
    void unknownNamesAreNotFound() {
        assertNull(registry.lookup(b("nosuchcommand")));
        assertNull(registry.lookup(b("ge")));
        assertNull(registry.lookup(b("gett")));
        assertNull(registry.lookup(b("")));
        assertNull(registry.lookup(new byte[] {(byte) 0xff, 0}));
    }
}
