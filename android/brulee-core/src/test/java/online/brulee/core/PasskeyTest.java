package online.brulee.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.math.BigInteger;
import java.nio.file.Files;
import java.nio.file.Path;

import org.bouncycastle.asn1.ASN1Integer;
import org.bouncycastle.asn1.ASN1Sequence;
import org.bouncycastle.asn1.x9.ECNamedCurveTable;
import org.bouncycastle.asn1.x9.X9ECParameters;
import org.bouncycastle.crypto.params.ECDomainParameters;
import org.bouncycastle.crypto.params.ECPublicKeyParameters;
import org.bouncycastle.crypto.signers.ECDSASigner;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** core/vectors.json "passkeys", and a sign/verify round trip. */
public class PasskeyTest {
    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }

    @Test
    public void vectors() throws Exception {
        JSONObject vectors = new JSONObject(Files.readString(Path.of(System.getProperty("vectors"))));
        JSONArray v1 = vectors.getJSONArray("v1");
        JSONArray list = vectors.getJSONArray("passkeys");
        for (int i = 0; i < list.length(); i++) {
            JSONObject p = list.getJSONObject(i);
            byte[] I = null;
            for (int j = 0; j < v1.length(); j++) {
                if (v1.getJSONObject(j).getString("username").equals(p.getString("username"))) {
                    I = Passkey.hex(v1.getJSONObject(j).getString("I"));
                    break;
                }
            }
            byte[] nonce = Passkey.hex(p.getString("nonce"));
            byte[] id = Passkey.credentialId(I, p.getString("username"), p.getString("rpId"), nonce);
            assertEquals(p.toString(), p.getString("credentialId"), hex(id));
            BigInteger d = Passkey.privateKey(I, p.getString("username"), p.getString("rpId"), nonce);
            assertEquals(p.toString(), p.getString("publicKey"), hex(Passkey.publicKey(d)));
            assertTrue(Passkey.owns(I, p.getString("username"), p.getString("rpId"), id));
            assertFalse(Passkey.owns(I, p.getString("username"), "other.example", id));
        }
    }

    @Test
    public void signsVerifiably() throws Exception {
        byte[] I = new byte[32];
        BigInteger d = Passkey.privateKey(I, "alice", "example.com", new byte[16]);
        byte[] authData = Passkey.authenticatorData("example.com", null, null);
        byte[] cdh = Derive.sha256(Passkey.clientDataJSON("webauthn.get", new byte[] {1, 2, 3}, "https://example.com"));
        byte[] sig = Passkey.sign(d, authData, cdh);
        ASN1Sequence seq = ASN1Sequence.getInstance(sig);
        X9ECParameters c = ECNamedCurveTable.getByName("secp256r1");
        ECDomainParameters dom = new ECDomainParameters(c.getCurve(), c.getG(), c.getN(), c.getH());
        ECDSASigner verifier = new ECDSASigner();
        verifier.init(false, new ECPublicKeyParameters(c.getCurve().decodePoint(Passkey.publicKey(d)), dom));
        assertTrue(verifier.verifySignature(Derive.sha256(Passkey.concat(authData, cdh)),
            ASN1Integer.getInstance(seq.getObjectAt(0)).getValue(), ASN1Integer.getInstance(seq.getObjectAt(1)).getValue()));
        assertEquals(37, authData.length);
    }
}
