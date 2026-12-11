package io.github.manishadithya.redis.protocol;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;

/**
 * The five RESP2 data types as an algebraic data type.
 *
 * <pre>
 *   +OK\r\n                      SimpleString
 *   -ERR something\r\n           Error
 *   :42\r\n                      Integer
 *   $5\r\nhello\r\n              BulkString      ($-1\r\n = null bulk string)
 *   *2\r\n$1\r\na\r\n:1\r\n      Array           (*-1\r\n = null array)
 * </pre>
 *
 * The server's hot path does not build these objects (it parses straight into
 * {@code byte[][]} argument arrays and writes replies straight into the output buffer);
 * this type is used for the general-purpose parser/encoder, tests and tooling.
 */
public sealed interface RespValue {

    record SimpleString(String value) implements RespValue {
    }

    record Error(String message) implements RespValue {
    }

    record Integer(long value) implements RespValue {
    }

    /** {@code value == null} represents the RESP2 null bulk string. */
    record BulkString(byte[] value) implements RespValue {

        public static BulkString of(String s) {
            return new BulkString(s.getBytes(StandardCharsets.UTF_8));
        }

        public boolean isNull() {
            return value == null;
        }

        public String asString() {
            return value == null ? null : new String(value, StandardCharsets.UTF_8);
        }

        // Records compare arrays by identity, so override equality to compare contents.
        @Override
        public boolean equals(Object o) {
            return o instanceof BulkString b && Arrays.equals(value, b.value);
        }

        @Override
        public int hashCode() {
            return Arrays.hashCode(value);
        }

        @Override
        public String toString() {
            return "BulkString[" + asString() + "]";
        }
    }

    /** {@code elements == null} represents the RESP2 null array. */
    record Array(List<RespValue> elements) implements RespValue {

        public static Array of(RespValue... values) {
            return new Array(List.of(values));
        }

        public boolean isNull() {
            return elements == null;
        }
    }
}
