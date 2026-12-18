package online.brulee.core;

import static org.junit.Assert.assertEquals;

import java.nio.file.Files;
import java.nio.file.Path;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.BeforeClass;
import org.junit.Test;

/** Every platform must reproduce core/vectors.json exactly. */
public class DeriveTest {
    private static JSONObject vectors;

    @BeforeClass
    public static void load() throws Exception {
        vectors = new JSONObject(Files.readString(Path.of(System.getProperty("vectors"))));
    }

    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }

    private static byte[] unhex(String h) {
        byte[] out = new byte[h.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(h.substring(i * 2, i * 2 + 2), 16);
        return out;
    }

    @Test
    public void legacy() {
        JSONArray list = vectors.getJSONArray("legacy");
        for (int i = 0; i < list.length(); i++) {
            JSONObject v = list.getJSONObject(i);
            assertEquals(v.toString(), v.getString("password"), Derive.legacyPassword(v.getString("master"), v.getString("service")));
        }
    }

    @Test
    public void v1() {
        JSONArray list = vectors.getJSONArray("v1");
        for (int i = 0; i < list.length(); i++) {
            JSONObject v = list.getJSONObject(i);
            byte[] I = Derive.deriveI(v.getString("master"));
            assertEquals("I for " + v.getString("master"), v.getString("I"), hex(I));
            assertEquals("keyCheck", v.getString("keyCheck"), Derive.keyCheck(I, v.getString("username")));
            JSONArray passwords = v.getJSONArray("passwords");
            for (int j = 0; j < passwords.length(); j++) {
                JSONObject p = passwords.getJSONObject(j);
                JSONObject rule = p.getJSONObject("rule");
                String got = Derive.servicePassword(I, p.getString("service"), Derive.Preset.valueOf(rule.getString("preset")), rule.getInt("length"), rule.getInt("counter"));
                assertEquals(p.toString(), p.getString("password"), got);
            }
        }
    }

    @Test
    public void hkdfEmptySaltMatchesZeroSalt() {
        byte[] ikm = unhex("0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b");
        // RFC 5869 test case 3 (empty salt, empty info).
        assertEquals("8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8",
            hex(Derive.hkdf(ikm, new byte[0], new byte[0], 42)));
    }

    @Test
    public void jsTrim() {
        assertEquals("a b", Derive.jsTrim(" ﻿ a b  \t"));
    }
}
