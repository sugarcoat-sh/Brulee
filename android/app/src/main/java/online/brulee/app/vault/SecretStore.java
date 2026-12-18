package online.brulee.app.vault;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.security.keystore.UserNotAuthenticatedException;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.spec.MGF1ParameterSpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.OAEPParameterSpec;
import javax.crypto.spec.PSource;
import javax.crypto.spec.SecretKeySpec;

import online.brulee.core.Derive;

/**
 * Where identity locks and the autofill index live on Android, shared by the
 * app (through BruleeNativePlugin) and the autofill service.
 *
 * Keys in the Android Keystore (never exportable):
 *  - brulee.device    AES-256-GCM, no user presence. Seals "none" secrets,
 *                       the inner layer of "pin" secrets, and the index.
 *  - brulee.biometric RSA-2048 OAEP. Anyone can wrap with the public half;
 *                       unwrapping needs strong biometrics in the last 15 s,
 *                       so one prompt opens every biometric identity. Dropped
 *                       by the OS if the enrolled biometrics change.
 *
 * Secret records (SharedPreferences "brulee_native", key secret.<id>):
 *  - none:      { kind, iv, ct }              ct = AES-GCM(device, plaintext)
 *  - pin:       { kind, salt, iv, ct }        ct = AES-GCM(Argon2id("app-v1:pin:"+pin, salt), {iv, ct} of the device layer)
 *  - biometric: { kind, wrapped, iv, ct }     ct = AES-GCM(random data key), data key RSA-wrapped
 * Plaintext is {"I": base64, "master": string}, AAD "app-v1:identity-cache:<id>",
 * the same as the web locks.
 */
public final class SecretStore {
    public static final String PIN = "pin";
    public static final String NONE = "none";
    public static final String BIOMETRIC = "biometric";

    /** Validity of one biometric prompt for the biometric key. */
    public static final int BIOMETRIC_WINDOW_SECONDS = 15;

    private static final String DEVICE_KEY = "brulee.device";
    private static final String BIOMETRIC_KEY = "brulee.biometric";
    private static final String PREFS = "brulee_native";
    private static final SecureRandom RANDOM = new SecureRandom();

    /** Wrong PIN, cancelled prompt, invalidated key, missing record. */
    public static final class LockException extends Exception {
        public LockException(String message) {
            super(message);
        }
    }

    /** {I, master} for one identity. */
    public static final class Secret {
        public final byte[] I;
        public final String master;

        public Secret(byte[] I, String master) {
            this.I = I;
            this.master = master;
        }

        public void wipe() {
            Arrays.fill(I, (byte) 0);
        }
    }

    private final SharedPreferences prefs;

    public SecretStore(Context context) {
        prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /* ------------------------------------------------------------ */
    /* Secrets                                                       */
    /* ------------------------------------------------------------ */

    public void store(String identityId, String kind, Secret secret, String pin) throws LockException {
        try {
            byte[] plaintext = encode(secret);
            JSONObject record = new JSONObject().put("kind", kind);
            switch (kind) {
                case NONE: {
                    byte[][] sealed = aesSeal(deviceKey(), plaintext, aad(identityId));
                    record.put("iv", b64(sealed[0])).put("ct", b64(sealed[1]));
                    break;
                }
                case PIN: {
                    if (pin == null || !pin.matches("\\d{4,12}")) throw new LockException("Use a PIN of 4–12 digits.");
                    byte[][] inner = aesSeal(deviceKey(), plaintext, aad(identityId));
                    byte[] innerJson = new JSONObject().put("iv", b64(inner[0])).put("ct", b64(inner[1])).toString().getBytes(StandardCharsets.UTF_8);
                    byte[] salt = random(16);
                    byte[] key = Derive.pinKey(pin, salt);
                    byte[][] outer = aesSeal(new SecretKeySpec(key, "AES"), innerJson, aad(identityId));
                    Arrays.fill(key, (byte) 0);
                    record.put("salt", b64(salt)).put("iv", b64(outer[0])).put("ct", b64(outer[1]));
                    break;
                }
                case BIOMETRIC: {
                    byte[] dataKey = random(32);
                    byte[][] sealed = aesSeal(new SecretKeySpec(dataKey, "AES"), plaintext, aad(identityId));
                    byte[] wrapped = rsaWrap(biometricPublicKey(), dataKey);
                    Arrays.fill(dataKey, (byte) 0);
                    record.put("wrapped", b64(wrapped)).put("iv", b64(sealed[0])).put("ct", b64(sealed[1]));
                    break;
                }
                default:
                    throw new LockException("Unknown lock " + kind);
            }
            Arrays.fill(plaintext, (byte) 0);
            prefs.edit().putString("secret." + identityId, record.toString()).apply();
        } catch (GeneralSecurityException | JSONException e) {
            throw new LockException("Couldn’t save the lock on this device: " + e.getMessage());
        }
    }

    public void remove(String identityId) {
        prefs.edit().remove("secret." + identityId).remove("services." + identityId).apply();
    }

    /** The lock kind stored for an identity, or null (master-only or unknown). */
    public String kindOf(String identityId) {
        String json = prefs.getString("secret." + identityId, null);
        if (json == null) return null;
        try {
            return new JSONObject(json).getString("kind");
        } catch (JSONException e) {
            return null;
        }
    }

    /**
     * Opens one identity. A biometric record needs a successful BiometricPrompt
     * in the last BIOMETRIC_WINDOW_SECONDS; a PIN record needs the PIN (slow:
     * Argon2id, call off the UI thread).
     */
    public Secret load(String identityId, String pin) throws LockException {
        String json = prefs.getString("secret." + identityId, null);
        if (json == null) throw new LockException("This device has no saved unlock for that identity.");
        try {
            JSONObject record = new JSONObject(json);
            byte[] aad = aad(identityId);
            switch (record.getString("kind")) {
                case NONE:
                    return decode(aesOpen(deviceKey(), unb64(record.getString("iv")), unb64(record.getString("ct")), aad));
                case PIN: {
                    if (pin == null || pin.isEmpty()) throw new LockException("Enter the PIN.");
                    byte[] key = Derive.pinKey(pin, unb64(record.getString("salt")));
                    byte[] innerJson;
                    try {
                        innerJson = aesOpen(new SecretKeySpec(key, "AES"), unb64(record.getString("iv")), unb64(record.getString("ct")), aad);
                    } catch (AEADBadTagException e) {
                        throw new LockException("Wrong PIN.");
                    } finally {
                        Arrays.fill(key, (byte) 0);
                    }
                    JSONObject inner = new JSONObject(new String(innerJson, StandardCharsets.UTF_8));
                    return decode(aesOpen(deviceKey(), unb64(inner.getString("iv")), unb64(inner.getString("ct")), aad));
                }
                case BIOMETRIC: {
                    byte[] dataKey = rsaUnwrap(unb64(record.getString("wrapped")));
                    try {
                        return decode(aesOpen(new SecretKeySpec(dataKey, "AES"), unb64(record.getString("iv")), unb64(record.getString("ct")), aad));
                    } finally {
                        Arrays.fill(dataKey, (byte) 0);
                    }
                }
                default:
                    throw new LockException("Unknown lock.");
            }
        } catch (UserNotAuthenticatedException e) {
            throw new LockException("Biometric unlock was cancelled.");
        } catch (KeyPermanentlyInvalidatedException e) {
            throw new LockException("Your fingerprints or face changed, so biometric unlock was reset. Use the master password.");
        } catch (AEADBadTagException e) {
            throw new LockException("This device can no longer open its saved copy.");
        } catch (GeneralSecurityException | JSONException e) {
            throw new LockException("Unlock failed: " + e.getMessage());
        }
    }

    /* ------------------------------------------------------------ */
    /* Autofill index (device-sealed, no secrets)                    */
    /* ------------------------------------------------------------ */

    public void setIdentities(JSONArray identities) throws LockException {
        putSealed("identities", identities.toString());
    }

    public JSONArray identities() {
        String json = getSealed("identities");
        try {
            return json == null ? new JSONArray() : new JSONArray(json);
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    public void setServices(String identityId, JSONArray services) throws LockException {
        if (services.length() == 0) prefs.edit().remove("services." + identityId).apply();
        else putSealed("services." + identityId, services.toString());
    }

    /** Every indexed service, each tagged with "identityId". */
    public List<JSONObject> allServices() {
        List<JSONObject> out = new ArrayList<>();
        JSONArray ids = identities();
        for (int i = 0; i < ids.length(); i++) {
            String id = ids.optJSONObject(i).optString("id");
            String json = getSealed("services." + id);
            if (json == null) continue;
            try {
                JSONArray list = new JSONArray(json);
                for (int j = 0; j < list.length(); j++) out.add(list.getJSONObject(j).put("identityId", id));
            } catch (JSONException ignored) {
            }
        }
        return out;
    }

    /* ------------------------------------------------------------ */
    /* Passkey events (created/used by the provider, for the app)    */
    /* ------------------------------------------------------------ */

    /** Queued until the identity is next open in the app, which writes them into its record. */
    public synchronized void addPasskeyEvent(JSONObject event) throws LockException {
        JSONArray events = passkeyEvents();
        events.put(event);
        putSealed("passkeyEvents", events.toString());
    }

    /** Events for these identities, removed from the queue. */
    public synchronized JSONArray takePasskeyEvents(java.util.Collection<String> identityIds) throws LockException {
        JSONArray all = passkeyEvents();
        JSONArray taken = new JSONArray();
        JSONArray kept = new JSONArray();
        for (int i = 0; i < all.length(); i++) {
            JSONObject e = all.optJSONObject(i);
            if (e == null) continue;
            (identityIds.contains(e.optString("identityId")) ? taken : kept).put(e);
        }
        if (taken.length() > 0) putSealed("passkeyEvents", kept.toString());
        return taken;
    }

    public synchronized JSONArray passkeyEvents() {
        String json = getSealed("passkeyEvents");
        try {
            return json == null ? new JSONArray() : new JSONArray(json);
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    public JSONObject identity(String id) {
        JSONArray ids = identities();
        for (int i = 0; i < ids.length(); i++) {
            JSONObject identity = ids.optJSONObject(i);
            if (identity != null && id.equals(identity.optString("id"))) return identity;
        }
        return null;
    }

    private void putSealed(String key, String value) throws LockException {
        try {
            byte[][] sealed = aesSeal(deviceKey(), value.getBytes(StandardCharsets.UTF_8), ("app-v1:index:" + key).getBytes(StandardCharsets.UTF_8));
            prefs.edit().putString(key, b64(sealed[0]) + "." + b64(sealed[1])).apply();
        } catch (GeneralSecurityException e) {
            throw new LockException("Couldn’t save: " + e.getMessage());
        }
    }

    private String getSealed(String key) {
        String stored = prefs.getString(key, null);
        if (stored == null) return null;
        try {
            String[] parts = stored.split("\\.", 2);
            byte[] pt = aesOpen(deviceKey(), unb64(parts[0]), unb64(parts[1]), ("app-v1:index:" + key).getBytes(StandardCharsets.UTF_8));
            return new String(pt, StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | RuntimeException e) {
            return null;
        }
    }

    /* ------------------------------------------------------------ */
    /* Keystore                                                      */
    /* ------------------------------------------------------------ */

    private static KeyStore keyStore() throws GeneralSecurityException {
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            return ks;
        } catch (java.io.IOException e) {
            throw new GeneralSecurityException(e);
        }
    }

    private static synchronized SecretKey deviceKey() throws GeneralSecurityException {
        KeyStore ks = keyStore();
        if (ks.containsAlias(DEVICE_KEY)) return (SecretKey) ks.getKey(DEVICE_KEY, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(DEVICE_KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return generator.generateKey();
    }

    /** Creates the biometric key pair if it's missing (or was invalidated). */
    private static synchronized PublicKey biometricPublicKey() throws GeneralSecurityException {
        KeyStore ks = keyStore();
        if (ks.containsAlias(BIOMETRIC_KEY)) {
            // Probe: an invalidated key throws on init; recreate it then.
            try {
                Cipher probe = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
                probe.init(Cipher.DECRYPT_MODE, (PrivateKey) ks.getKey(BIOMETRIC_KEY, null), oaep());
                return ks.getCertificate(BIOMETRIC_KEY).getPublicKey();
            } catch (KeyPermanentlyInvalidatedException e) {
                ks.deleteEntry(BIOMETRIC_KEY);
            } catch (UserNotAuthenticatedException e) {
                return ks.getCertificate(BIOMETRIC_KEY).getPublicKey();
            }
        }
        KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(BIOMETRIC_KEY, KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(2048)
            .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA1)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            spec.setUserAuthenticationParameters(BIOMETRIC_WINDOW_SECONDS, KeyProperties.AUTH_BIOMETRIC_STRONG);
        } else {
            spec.setUserAuthenticationValidityDurationSeconds(BIOMETRIC_WINDOW_SECONDS);
        }
        KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore");
        generator.initialize(spec.build());
        return generator.generateKeyPair().getPublic();
    }

    /** Keystore RSA-OAEP only supports MGF1 with SHA-1 on most devices. */
    private static OAEPParameterSpec oaep() {
        return new OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT);
    }

    private static byte[] rsaWrap(PublicKey keystorePublic, byte[] data) throws GeneralSecurityException {
        // Encrypt with a software copy of the public key: needs no authentication.
        PublicKey pub = KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(keystorePublic.getEncoded()));
        Cipher cipher = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
        cipher.init(Cipher.ENCRYPT_MODE, pub, oaep());
        return cipher.doFinal(data);
    }

    private static byte[] rsaUnwrap(byte[] wrapped) throws GeneralSecurityException, LockException {
        KeyStore ks = keyStore();
        if (!ks.containsAlias(BIOMETRIC_KEY)) throw new LockException("Biometric unlock was reset on this device. Use the master password.");
        Cipher cipher = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
        cipher.init(Cipher.DECRYPT_MODE, (PrivateKey) ks.getKey(BIOMETRIC_KEY, null), oaep());
        return cipher.doFinal(wrapped);
    }

    /* ------------------------------------------------------------ */
    /* Helpers                                                       */
    /* ------------------------------------------------------------ */

    private static byte[][] aesSeal(SecretKey key, byte[] plaintext, byte[] aad) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        byte[] iv;
        if (key instanceof SecretKeySpec) {
            iv = random(12);
            cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(128, iv));
        } else {
            // Keystore keys pick their own IV (caller-provided IVs are refused).
            cipher.init(Cipher.ENCRYPT_MODE, key);
            iv = cipher.getIV();
        }
        cipher.updateAAD(aad);
        return new byte[][] {iv, cipher.doFinal(plaintext)};
    }

    private static byte[] aesOpen(SecretKey key, byte[] iv, byte[] ciphertext, byte[] aad) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
        cipher.updateAAD(aad);
        return cipher.doFinal(ciphertext);
    }

    private static byte[] aad(String identityId) {
        return ("app-v1:identity-cache:" + identityId).getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] encode(Secret s) throws JSONException {
        return new JSONObject().put("I", b64(s.I)).put("master", s.master).toString().getBytes(StandardCharsets.UTF_8);
    }

    private static Secret decode(byte[] bytes) throws JSONException {
        JSONObject o = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
        Arrays.fill(bytes, (byte) 0);
        return new Secret(unb64(o.getString("I")), o.getString("master"));
    }

    private static byte[] random(int n) {
        byte[] b = new byte[n];
        RANDOM.nextBytes(b);
        return b;
    }

    public static String b64(byte[] b) {
        return Base64.encodeToString(b, Base64.NO_WRAP);
    }

    public static byte[] unb64(String s) {
        return Base64.decode(s, Base64.DEFAULT);
    }
}
