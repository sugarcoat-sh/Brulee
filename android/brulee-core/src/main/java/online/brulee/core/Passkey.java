package online.brulee.core;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigInteger;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;

import org.bouncycastle.asn1.ASN1EncodableVector;
import org.bouncycastle.asn1.ASN1Integer;
import org.bouncycastle.asn1.DERSequence;
import org.bouncycastle.asn1.x9.ECNamedCurveTable;
import org.bouncycastle.asn1.x9.X9ECParameters;
import org.bouncycastle.crypto.digests.SHA256Digest;
import org.bouncycastle.crypto.params.ECDomainParameters;
import org.bouncycastle.crypto.params.ECPrivateKeyParameters;
import org.bouncycastle.crypto.signers.ECDSASigner;
import org.bouncycastle.crypto.signers.HMacDSAKCalculator;
import org.bouncycastle.math.ec.ECPoint;

/**
 * Port of core/passkey.ts: derived ES256 passkeys. PasskeyTest checks the
 * vectors in core/vectors.json.
 */
public final class Passkey {
    private Passkey() {}

    public static final byte[] AAGUID = hex("6a2b0c4e9d1f4f7a8c3e5b7d9f1a2c4e");
    private static final int NONCE_BYTES = 16;
    private static final int TAG_BYTES = 16;
    private static final X9ECParameters CURVE = ECNamedCurveTable.getByName("secp256r1");
    private static final ECDomainParameters DOMAIN = new ECDomainParameters(CURVE.getCurve(), CURVE.getG(), CURVE.getN(), CURVE.getH());
    private static final SecureRandom RANDOM = new SecureRandom();

    public static final int UP = 0x01, UV = 0x04, BE = 0x08, BS = 0x10, AT = 0x40;

    public static String normRpId(String rpId) {
        return Derive.jsLower(Derive.jsTrim(rpId));
    }

    /** normUsername in core/derive.ts: trim + lower case. */
    private static String normUser(String username) {
        return Derive.norm(username);
    }

    public static byte[] newNonce() {
        byte[] n = new byte[NONCE_BYTES];
        RANDOM.nextBytes(n);
        return n;
    }

    private static byte[] tag(byte[] I, String username, String rpId, byte[] nonce) {
        byte[] label = Derive.utf8("app-v1:passkey-id:" + normUser(username) + ":" + normRpId(rpId) + ":");
        return Arrays.copyOf(Derive.hmacSha256(I, concat(label, nonce)), TAG_BYTES);
    }

    public static byte[] credentialId(byte[] I, String username, String rpId, byte[] nonce) {
        return concat(new byte[] {1}, nonce, tag(I, username, rpId, nonce));
    }

    /** The nonce in a Brulee credential ID, or null. */
    public static byte[] nonceOf(byte[] credentialId) {
        if (credentialId.length != 1 + NONCE_BYTES + TAG_BYTES || credentialId[0] != 1) return null;
        return Arrays.copyOfRange(credentialId, 1, 1 + NONCE_BYTES);
    }

    public static boolean owns(byte[] I, String username, String rpId, byte[] credentialId) {
        byte[] nonce = nonceOf(credentialId);
        if (nonce == null) return false;
        return MessageDigest.isEqual(Arrays.copyOfRange(credentialId, 1 + NONCE_BYTES, credentialId.length), tag(I, username, rpId, nonce));
    }

    public static BigInteger privateKey(byte[] I, String username, String rpId, byte[] nonce) {
        String nonceB64 = Base64.getUrlEncoder().withoutPadding().encodeToString(nonce);
        byte[] info = Derive.utf8("app-v1:passkey-key:" + normUser(username) + ":" + normRpId(rpId) + ":" + nonceB64);
        byte[] okm = Derive.hkdf(I, new byte[0], info, 48);
        BigInteger n = DOMAIN.getN();
        return new BigInteger(1, okm).mod(n.subtract(BigInteger.ONE)).add(BigInteger.ONE);
    }

    /** Uncompressed SEC1 point, 65 bytes. */
    public static byte[] publicKey(BigInteger d) {
        ECPoint q = DOMAIN.getG().multiply(d).normalize();
        return q.getEncoded(false);
    }

    /* ---- WebAuthn ---- */

    public static byte[] coseKey(byte[] publicKey) {
        Cbor c = new Cbor();
        c.map(5);
        c.integer(1); c.integer(2);
        c.integer(3); c.integer(-7);
        c.integer(-1); c.integer(1);
        c.integer(-2); c.bytes(Arrays.copyOfRange(publicKey, 1, 33));
        c.integer(-3); c.bytes(Arrays.copyOfRange(publicKey, 33, 65));
        return c.toBytes();
    }

    /** With credentialId/publicKey: registration data (AT); without: an assertion. */
    public static byte[] authenticatorData(String rpId, byte[] credentialId, byte[] publicKey) {
        byte[] rpIdHash = Derive.sha256(Derive.utf8(normRpId(rpId)));
        int flags = UP | UV | BE | BS;
        if (credentialId == null) return concat(rpIdHash, new byte[] {(byte) flags}, new byte[4]);
        byte[] length = {(byte) (credentialId.length >> 8), (byte) credentialId.length};
        return concat(rpIdHash, new byte[] {(byte) (flags | AT)}, new byte[4], AAGUID, length, credentialId, coseKey(publicKey));
    }

    public static byte[] attestationObject(byte[] authData) {
        Cbor c = new Cbor();
        c.map(3);
        c.text("fmt"); c.text("none");
        c.text("attStmt"); c.map(0);
        c.text("authData"); c.bytes(authData);
        return c.toBytes();
    }

    /** ECDSA-SHA256 (RFC 6979 nonces) over authData ‖ clientDataHash, DER encoded. */
    public static byte[] sign(BigInteger d, byte[] authData, byte[] clientDataHash) {
        byte[] digest = Derive.sha256(concat(authData, clientDataHash));
        ECDSASigner signer = new ECDSASigner(new HMacDSAKCalculator(new SHA256Digest()));
        signer.init(true, new ECPrivateKeyParameters(d, DOMAIN));
        BigInteger[] rs = signer.generateSignature(digest);
        BigInteger halfN = DOMAIN.getN().shiftRight(1);
        if (rs[1].compareTo(halfN) > 0) rs[1] = DOMAIN.getN().subtract(rs[1]);
        ASN1EncodableVector v = new ASN1EncodableVector();
        v.add(new ASN1Integer(rs[0]));
        v.add(new ASN1Integer(rs[1]));
        try {
            return new DERSequence(v).getEncoded();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    /** clientDataJSON as browsers write it. */
    public static byte[] clientDataJSON(String type, byte[] challenge, String origin) {
        String c = Base64.getUrlEncoder().withoutPadding().encodeToString(challenge);
        return Derive.utf8("{\"type\":\"" + type + "\",\"challenge\":\"" + c + "\",\"origin\":\"" + jsonEscape(origin) + "\",\"crossOrigin\":false}");
    }

    private static String jsonEscape(String s) {
        return s.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    /* ---- helpers ---- */

    /** SPKI DER of a P-256 public key (what getPublicKey() returns in browsers). */
    public static byte[] spki(byte[] publicKey) {
        return concat(hex("3059301306072a8648ce3d020106082a8648ce3d030107034200"), publicKey);
    }

    static byte[] concat(byte[]... parts) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (byte[] p : parts) out.write(p, 0, p.length);
        return out.toByteArray();
    }

    static byte[] hex(String h) {
        byte[] out = new byte[h.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(h.substring(i * 2, i * 2 + 2), 16);
        return out;
    }

    /** The few CBOR items WebAuthn needs. */
    static final class Cbor {
        private final ByteArrayOutputStream out = new ByteArrayOutputStream();

        private void head(int major, long value) {
            if (value < 24) out.write((major << 5) | (int) value);
            else if (value < 0x100) { out.write((major << 5) | 24); out.write((int) value); }
            else if (value < 0x10000) { out.write((major << 5) | 25); out.write((int) (value >> 8)); out.write((int) value & 0xff); }
            else { out.write((major << 5) | 26); for (int s = 24; s >= 0; s -= 8) out.write((int) (value >> s) & 0xff); }
        }

        void integer(long v) {
            if (v >= 0) head(0, v);
            else head(1, -1 - v);
        }

        void bytes(byte[] b) {
            head(2, b.length);
            out.write(b, 0, b.length);
        }

        void text(String s) {
            byte[] b = Derive.utf8(s);
            head(3, b.length);
            out.write(b, 0, b.length);
        }

        void map(int size) {
            head(5, size);
        }

        byte[] toBytes() {
            return out.toByteArray();
        }
    }
}
