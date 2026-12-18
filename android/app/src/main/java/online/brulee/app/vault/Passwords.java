package online.brulee.app.vault;

import org.json.JSONObject;

import online.brulee.core.Derive;

/** A service's password from an index entry (same inputs as vault.passwordAsync). */
public final class Passwords {
    private Passwords() {}

    public static String forService(SecretStore.Secret secret, JSONObject service) {
        String name = service.optString("derivationName", service.optString("domain"));
        if (service.optBoolean("legacy")) return Derive.legacyPassword(secret.master, name);
        return Derive.servicePassword(secret.I, name,
            Derive.Preset.valueOf(service.optString("preset", "base58")),
            service.optInt("length", 20),
            service.optInt("counter", 1));
    }
}
