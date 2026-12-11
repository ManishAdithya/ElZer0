package io.github.manishadithya.redis.command;

import io.github.manishadithya.redis.RedisException;

import java.nio.charset.StandardCharsets;

/** Helpers for interpreting raw byte[] arguments. */
public final class Args {

    private Args() {
    }

    public static String str(byte[] arg) {
        return new String(arg, StandardCharsets.UTF_8);
    }

    public static byte[] bytes(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }

    public static String lowerAscii(byte[] arg) {
        char[] chars = new char[arg.length];
        for (int i = 0; i < arg.length; i++) {
            int c = arg[i] & 0xff;
            chars[i] = (char) (c >= 'A' && c <= 'Z' ? c + 32 : c);
        }
        return new String(chars);
    }

    /** Case-insensitive compare of a raw argument against an upper-case ASCII keyword. */
    public static boolean is(byte[] arg, String keyword) {
        int n = keyword.length();
        if (arg.length != n) {
            return false;
        }
        for (int i = 0; i < n; i++) {
            int c = arg[i];
            if (c >= 'a' && c <= 'z') {
                c -= 32;
            }
            if (c != keyword.charAt(i)) {
                return false;
            }
        }
        return true;
    }

    /** Parses a signed 64-bit integer exactly like Redis's string2ll (no spaces, no '+', no leading zeros). */
    public static long parseLong(byte[] arg) {
        Long v = tryParseLong(arg);
        if (v == null) {
            throw RedisException.notInteger();
        }
        return v;
    }

    public static Long tryParseLong(byte[] a) {
        int n = a.length;
        if (n == 0 || n > 20) {
            return null;
        }
        if (n == 1 && a[0] == '0') {
            return 0L;
        }
        int i = 0;
        boolean negative = false;
        if (a[0] == '-') {
            negative = true;
            i = 1;
            if (n == 1) {
                return null;
            }
        }
        if (a[i] < '1' || a[i] > '9') {
            return null; // rejects leading zeros and non-digits
        }
        long v = 0;
        for (; i < n; i++) {
            int d = a[i] - '0';
            if (d < 0 || d > 9) {
                return null;
            }
            // Accumulate as a negative number so Long.MIN_VALUE is representable.
            if (v < (Long.MIN_VALUE + d) / 10) {
                return null;
            }
            v = v * 10 - d;
        }
        if (!negative) {
            if (v == Long.MIN_VALUE) {
                return null;
            }
            v = -v;
        }
        return v;
    }

    public static double parseDouble(byte[] arg, String errorMessage) {
        try {
            double d = Double.parseDouble(str(arg));
            if (Double.isNaN(d)) {
                throw new RedisException(errorMessage);
            }
            return d;
        } catch (NumberFormatException e) {
            throw new RedisException(errorMessage);
        }
    }

    public static byte[] fromLong(long v) {
        return Long.toString(v).getBytes(StandardCharsets.US_ASCII);
    }
}
