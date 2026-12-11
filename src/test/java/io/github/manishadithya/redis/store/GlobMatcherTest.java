package io.github.manishadithya.redis.store;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertEquals;

class GlobMatcherTest {

    @ParameterizedTest
    @CsvSource({
            "*, anything, true",
            "*, '', true",
            "h?llo, hello, true",
            "h?llo, hllo, false",
            "h*llo, heeeello, true",
            "h*llo, hello world, false",
            "h[ae]llo, hallo, true",
            "h[ae]llo, hillo, false",
            "h[^e]llo, hallo, true",
            "h[^e]llo, hello, false",
            "h[a-c]llo, hbllo, true",
            "h[a-c]llo, hdllo, false",
            "user:*:name, user:42:name, true",
            "user:*:name, user:42:email, false",
            "a\\*b, a*b, true",
            "a\\*b, axb, false",
            "**x, abcx, true",
            "*a*b*, xxaxxbxx, true",
            "*a*b*, xxbxxaxx, false",
    })
    void matches(String pattern, String input, boolean expected) {
        assertEquals(expected, GlobMatcher.matches(
                pattern.getBytes(StandardCharsets.UTF_8), input.getBytes(StandardCharsets.UTF_8)));
    }
}
