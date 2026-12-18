package online.brulee.app.passkeys;

import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.OutcomeReceiver;

import androidx.annotation.NonNull;
import androidx.annotation.RequiresApi;
import androidx.credentials.exceptions.ClearCredentialException;
import androidx.credentials.exceptions.CreateCredentialException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.provider.BeginCreateCredentialRequest;
import androidx.credentials.provider.BeginCreateCredentialResponse;
import androidx.credentials.provider.BeginCreatePublicKeyCredentialRequest;
import androidx.credentials.provider.BeginGetCredentialOption;
import androidx.credentials.provider.BeginGetCredentialRequest;
import androidx.credentials.provider.BeginGetCredentialResponse;
import androidx.credentials.provider.BeginGetPublicKeyCredentialOption;
import androidx.credentials.provider.CreateEntry;
import androidx.credentials.provider.CredentialEntry;
import androidx.credentials.provider.CredentialProviderService;
import androidx.credentials.provider.ProviderClearCredentialStateRequest;
import androidx.credentials.provider.PublicKeyCredentialEntry;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

import online.brulee.app.vault.SecretStore;
import online.brulee.core.Passkey;

/**
 * Brulee as an Android passkey provider (Android 14+: Settings → Passwords,
 * passkeys & accounts). Nothing secret happens here: this lists what Brulee
 * can offer from the index the app keeps (identities, and each passkey's ID,
 * site and username). Choosing an entry opens {@link PasskeyActivity}, which
 * unlocks the identity with its own lock and derives the key.
 */
@RequiresApi(api = Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
public class BruleeCredentialProvider extends CredentialProviderService {
    private static final AtomicInteger REQUEST_CODES = new AtomicInteger(1);

    @Override
    public void onBeginCreateCredentialRequest(@NonNull BeginCreateCredentialRequest request, @NonNull CancellationSignal cancellationSignal,
                                               @NonNull OutcomeReceiver<BeginCreateCredentialResponse, CreateCredentialException> callback) {
        BeginCreateCredentialResponse.Builder response = new BeginCreateCredentialResponse.Builder();
        if (request instanceof BeginCreatePublicKeyCredentialRequest) {
            SecretStore store = new SecretStore(this);
            JSONArray identities = store.identities();
            for (int i = 0; i < identities.length(); i++) {
                JSONObject identity = identities.optJSONObject(i);
                if (identity == null) continue;
                Intent intent = new Intent(this, PasskeyActivity.class)
                    .setAction(PasskeyActivity.ACTION_CREATE)
                    .putExtra(PasskeyActivity.EXTRA_IDENTITY, identity.optString("id"));
                response.addCreateEntry(new CreateEntry.Builder(identity.optString("name", "Brulee"), pending(intent))
                    .setDescription("Save in Brulee · " + identity.optString("name"))
                    .build());
            }
        }
        callback.onResult(response.build());
    }

    @Override
    public void onBeginGetCredentialRequest(@NonNull BeginGetCredentialRequest request, @NonNull CancellationSignal cancellationSignal,
                                            @NonNull OutcomeReceiver<BeginGetCredentialResponse, GetCredentialException> callback) {
        List<CredentialEntry> entries = new ArrayList<>();
        SecretStore store = new SecretStore(this);
        for (BeginGetCredentialOption option : request.getBeginGetCredentialOptions()) {
            if (!(option instanceof BeginGetPublicKeyCredentialOption)) continue;
            BeginGetPublicKeyCredentialOption publicKey = (BeginGetPublicKeyCredentialOption) option;
            try {
                JSONObject json = new JSONObject(publicKey.getRequestJson());
                String rpId = Passkey.normRpId(json.optString("rpId"));
                Set<String> allowed = new HashSet<>();
                JSONArray allow = json.optJSONArray("allowCredentials");
                if (allow != null) for (int i = 0; i < allow.length(); i++) allowed.add(PasskeyActivity.b64url(PasskeyActivity.unb64url(allow.getJSONObject(i).getString("id"))));
                for (Map.Entry<String, JSONObject> known : knownPasskeys(store, rpId).entrySet()) {
                    JSONObject p = known.getValue();
                    if (!allowed.isEmpty() && !allowed.contains(known.getKey())) continue;
                    JSONObject identity = store.identity(p.optString("identityId"));
                    String identityName = identity != null ? identity.optString("name") : "Brulee";
                    Intent intent = new Intent(this, PasskeyActivity.class)
                        .setAction(PasskeyActivity.ACTION_GET)
                        .putExtra(PasskeyActivity.EXTRA_IDENTITY, p.optString("identityId"))
                        .putExtra(PasskeyActivity.EXTRA_CREDENTIAL, known.getKey())
                        .putExtra(PasskeyActivity.EXTRA_USER_HANDLE, p.optString("userHandle", ""));
                    String username = p.optString("username", identityName);
                    entries.add(new PublicKeyCredentialEntry.Builder(this, username, pending(intent), publicKey)
                        .setDisplayName(p.optString("displayName", "").isEmpty() ? identityName : p.optString("displayName") + " · " + identityName)
                        .build());
                }
            } catch (JSONException | IllegalArgumentException ignored) {
                // Malformed request: nothing to offer for it.
            }
        }
        callback.onResult(new BeginGetCredentialResponse.Builder().setCredentialEntries(entries).build());
    }

    @Override
    public void onClearCredentialStateRequest(@NonNull ProviderClearCredentialStateRequest request, @NonNull CancellationSignal cancellationSignal,
                                              @NonNull OutcomeReceiver<Void, ClearCredentialException> callback) {
        callback.onResult(null); // No sign-in state is kept.
    }

    /** Passkeys for rpId by credential ID: the app's index plus ones created here it hasn't filed yet. */
    static Map<String, JSONObject> knownPasskeys(SecretStore store, String rpId) {
        Map<String, JSONObject> out = new LinkedHashMap<>();
        for (JSONObject service : store.allServices()) {
            JSONArray passkeys = service.optJSONArray("passkeys");
            if (passkeys == null) continue;
            for (int i = 0; i < passkeys.length(); i++) {
                JSONObject p = passkeys.optJSONObject(i);
                if (p == null || !Passkey.normRpId(p.optString("rpId")).equals(rpId)) continue;
                try {
                    out.put(p.optString("credentialId"), new JSONObject(p.toString()).put("identityId", service.optString("identityId")));
                } catch (JSONException ignored) {
                }
            }
        }
        JSONArray events = store.passkeyEvents();
        for (int i = 0; i < events.length(); i++) {
            JSONObject e = events.optJSONObject(i);
            if (e != null && "created".equals(e.optString("type")) && Passkey.normRpId(e.optString("rpId")).equals(rpId)) out.putIfAbsent(e.optString("credentialId"), e);
        }
        return out;
    }

    private PendingIntent pending(Intent intent) {
        return PendingIntent.getActivity(this, REQUEST_CODES.getAndIncrement(), intent, PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
