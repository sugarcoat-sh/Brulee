package online.brulee.core;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Base64;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.bouncycastle.crypto.generators.Argon2BytesGenerator;
import org.bouncycastle.crypto.params.Argon2Parameters;

/**
 * Port of core/derive.ts. Every output must match the TypeScript byte for
 * byte; DeriveTest checks it against core/vectors.json. Only what the apps and
 * autofill need: I, service passwords, legacy passwords, keyCheck, PIN keys.
 */
public final class Derive {
    private Derive() {}

    public static final String ARGON2_SALT = "app-v1:argon2id";
    public static final int ARGON2_MEMORY_KIB = 64 * 1024;
    public static final int ARGON2_ITERATIONS = 3;
    public static final int LEGACY_ITERATIONS = 65_536;

    private static final String BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    private static final String SYMBOLS = "!#$%&*+-=?@^_";

    /** Character presets, as in PRESETS. */
    public enum Preset {
        base58(BASE58, true, true, true, false, new int[] {16, 20, 24, 32}),
        symbols(BASE58 + SYMBOLS, true, true, true, true, new int[] {16, 20, 24, 32}),
        pin("0123456789", false, false, false, false, new int[] {4, 6, 8});

        final String alphabet;
        final boolean upper, lower, digit, symbol;
        final int[] lengths;

        Preset(String alphabet, boolean upper, boolean lower, boolean digit, boolean symbol, int[] lengths) {
            this.alphabet = alphabet;
            this.upper = upper;
            this.lower = lower;
            this.digit = digit;
            this.symbol = symbol;
            this.lengths = lengths;
        }
    }

    /* ---- primitives ---- */

    public static byte[] utf8(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }

    public static byte[] hmacSha256(byte[] key, byte[] data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            // HMAC pads short keys with zeros, so an empty key is 32 zero bytes
            // (javax.crypto refuses a zero-length key).
            mac.init(new SecretKeySpec(key.length == 0 ? new byte[32] : key, "HmacSHA256"));
            return mac.doFinal(data);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    /** RFC 5869 HKDF-SHA256. An empty salt means HashLen zero bytes, as in noble. */
    public static byte[] hkdf(byte[] ikm, byte[] salt, byte[] info, int length) {
        byte[] prk = hmacSha256(salt.length == 0 ? new byte[32] : salt, ikm);
        byte[] out = new byte[length];
        byte[] t = new byte[0];
        int pos = 0;
        for (int i = 1; pos < length; i++) {
            byte[] input = new byte[t.length + info.length + 1];
            System.arraycopy(t, 0, input, 0, t.length);
            System.arraycopy(info, 0, input, t.length, info.length);
            input[input.length - 1] = (byte) i;
            t = hmacSha256(prk, input);
            int n = Math.min(t.length, length - pos);
            System.arraycopy(t, 0, out, pos, n);
            pos += n;
        }
        return out;
    }

    public static byte[] sha256(byte[] data) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(data);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    public static byte[] argon2id(byte[] password, byte[] salt, int memoryKiB, int iterations) {
        Argon2Parameters params = new Argon2Parameters.Builder(Argon2Parameters.ARGON2_id)
            .withVersion(Argon2Parameters.ARGON2_VERSION_13)
            .withIterations(iterations)
            .withMemoryAsKB(memoryKiB)
            .withParallelism(1)
            .withSalt(salt)
            .build();
        Argon2BytesGenerator generator = new Argon2BytesGenerator();
        generator.init(params);
        byte[] out = new byte[32];
        generator.generateBytes(password, out);
        return out;
    }

    /* ---- JavaScript string semantics ---- */

    /** String.prototype.trim(): JS whitespace and line terminators (wider than Java's strip()). */
    public static String jsTrim(String s) {
        int start = 0, end = s.length();
        while (start < end && isJsSpace(s.charAt(start))) start++;
        while (end > start && isJsSpace(s.charAt(end - 1))) end--;
        return s.substring(start, end);
    }

    private static boolean isJsSpace(char c) {
        return c == '\t' || c == '\n' || c == 0x0B || c == '\f' || c == '\r' || c == ' '
            || c == 0x00A0 || c == 0xFEFF || c == 0x2028 || c == 0x2029
            || Character.getType(c) == Character.SPACE_SEPARATOR;
    }

    public static String jsLower(String s) {
        return s.toLowerCase(java.util.Locale.ROOT);
    }

    public static String norm(String s) {
        return jsLower(jsTrim(s));
    }

    /* ---- derivations ---- */

    /** The slow step. Never on the UI thread. */
    public static byte[] deriveI(String master) {
        return argon2id(utf8(master), utf8(ARGON2_SALT), ARGON2_MEMORY_KIB, ARGON2_ITERATIONS);
    }

    /** PIN lock key: Argon2id("app-v1:pin:" + pin, random salt), full cost. */
    public static byte[] pinKey(String pin, byte[] salt) {
        return argon2id(utf8("app-v1:pin:" + pin), salt, ARGON2_MEMORY_KIB, ARGON2_ITERATIONS);
    }

    public static String keyCheck(byte[] I, String username) {
        byte[] mac = hmacSha256(I, utf8("app-v1:key-check:" + norm(username)));
        return Base64.getEncoder().encodeToString(mac);
    }

    public static byte[] serviceSeed(byte[] I, String serviceName, int counter) {
        return hmacSha256(I, utf8("app-v1:service:" + norm(serviceName) + ":" + counter));
    }

    public static String servicePassword(byte[] I, String serviceName, Preset preset, int length, int counter) {
        boolean allowed = false;
        for (int l : preset.lengths) allowed |= l == length;
        if (!allowed) throw new IllegalArgumentException("Length " + length + " isn't offered by " + preset);
        if (counter < 1) throw new IllegalArgumentException("Counter must be a positive integer");

        byte[] seed = serviceSeed(I, serviceName, counter);
        int n = preset.alphabet.length();
        int limit = 256 - (256 % n);
        for (int attempt = 0; attempt < 1000; attempt++) {
            byte[] stream = hkdf(seed, new byte[0], utf8("app-v1:charset:" + preset.name() + ":" + length + ":" + attempt), 255);
            StringBuilder password = new StringBuilder(length);
            for (byte b : stream) {
                int v = b & 0xff;
                if (v >= limit) continue;
                password.append(preset.alphabet.charAt(v % n));
                if (password.length() == length) break;
            }
            if (password.length() == length && satisfies(preset, password)) return password.toString();
        }
        throw new IllegalStateException("Could not derive a password");
    }

    private static boolean satisfies(Preset preset, CharSequence p) {
        boolean upper = false, lower = false, digit = false, symbol = false;
        for (int i = 0; i < p.length(); i++) {
            char c = p.charAt(i);
            if (c >= 'A' && c <= 'Z') upper = true;
            else if (c >= 'a' && c <= 'z') lower = true;
            else if (c >= '0' && c <= '9') digit = true;
            else symbol = true;
        }
        return (!preset.upper || upper) && (!preset.lower || lower) && (!preset.digit || digit) && (!preset.symbol || symbol);
    }

    private static final char[] HEX = "0123456789abcdef".toCharArray();

    /** hashpass.online: master + "-" + service.toLowerCase(), sha256-hex 65,536 times. */
    public static String legacyPassword(String master, String serviceName) {
        String combined = master + "-" + jsLower(serviceName);
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] input = utf8(combined);
            char[] hex = new char[64];
            for (int i = 0; i < LEGACY_ITERATIONS; i++) {
                byte[] d = md.digest(input);
                for (int j = 0; j < 32; j++) {
                    hex[j * 2] = HEX[(d[j] >> 4) & 0xf];
                    hex[j * 2 + 1] = HEX[d[j] & 0xf];
                }
                input = new String(hex).getBytes(StandardCharsets.US_ASCII);
            }
            char[] chars = new String(hex, 0, 16).toCharArray();
            chars[0] = 'z';
            chars[4] = '7';
            chars[9] = 'H';
            chars[15] = '!';
            return new String(chars);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
