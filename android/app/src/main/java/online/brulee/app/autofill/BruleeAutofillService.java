package online.brulee.app.autofill;

import android.annotation.TargetApi;
import android.app.PendingIntent;
import android.app.assist.AssistStructure;
import android.content.Intent;
import android.content.IntentSender;
import android.os.Build;
import android.os.CancellationSignal;
import android.service.autofill.AutofillService;
import android.service.autofill.Dataset;
import android.service.autofill.FillCallback;
import android.service.autofill.FillContext;
import android.service.autofill.FillRequest;
import android.service.autofill.FillResponse;
import android.service.autofill.SaveCallback;
import android.service.autofill.SaveRequest;
import android.view.autofill.AutofillId;
import android.view.autofill.AutofillValue;
import android.widget.RemoteViews;

import androidx.annotation.NonNull;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import online.brulee.app.R;
import online.brulee.app.vault.Passwords;
import online.brulee.app.vault.SecretStore;

/**
 * Android autofill. Offers the services that match the app or site, following
 * each identity's lock: identities with no lock fill straight from the list;
 * PIN, biometric and master-password identities open UnlockActivity first.
 * A last "Search Brulee" entry opens the picker for anything not matched.
 *
 * Passwords are derived on demand (they are never stored), so there is
 * nothing to save: onSaveRequest does nothing.
 */
@TargetApi(Build.VERSION_CODES.O)
public class BruleeAutofillService extends AutofillService {
    private static final int MAX_MATCHES = 8;

    @Override
    public void onFillRequest(@NonNull FillRequest request, @NonNull CancellationSignal cancellationSignal, @NonNull FillCallback callback) {
        List<FillContext> contexts = request.getFillContexts();
        AssistStructure structure = contexts.get(contexts.size() - 1).getStructure();
        ParsedStructure parsed = new ParsedStructure(structure);
        if (parsed.isEmpty() || getPackageName().equals(parsed.packageName)) {
            callback.onSuccess(null);
            return;
        }

        SecretStore store = new SecretStore(this);
        FillResponse.Builder response = new FillResponse.Builder();
        Map<String, SecretStore.Secret> open = new HashMap<>();
        int count = 0;
        try {
            for (JSONObject service : store.allServices()) {
                if (count >= MAX_MATCHES || cancellationSignal.isCanceled()) break;
                if (!Matcher.matches(service, parsed.webDomain, parsed.packageName)) continue;
                String identityId = service.getString("identityId");
                JSONObject identity = store.identity(identityId);
                String identityName = identity != null ? identity.optString("name", "Identity") : "Identity";
                JSONArray usernames = service.optJSONArray("usernames");
                // Passkey-only services (no password usernames) have nothing to fill.
                int n = usernames == null ? 0 : usernames.length();
                for (int u = 0; u < n && count < MAX_MATCHES; u++) {
                    String username = n > 0 ? usernames.getString(u) : "";
                    RemoteViews row = row(username.isEmpty() ? service.optString("name") : username, service.optString("name") + " · " + identityName);

                    SecretStore.Secret secret = null;
                    if (SecretStore.NONE.equals(store.kindOf(identityId))) {
                        if (!open.containsKey(identityId)) {
                            try {
                                open.put(identityId, store.load(identityId, null));
                            } catch (SecretStore.LockException e) {
                                open.put(identityId, null);
                            }
                        }
                        secret = open.get(identityId);
                    }

                    Dataset.Builder dataset = new Dataset.Builder(row);
                    if (secret != null) {
                        String password = Passwords.forService(secret, service);
                        for (AutofillId id : parsed.usernames) dataset.setValue(id, AutofillValue.forText(username));
                        for (AutofillId id : parsed.passwords) dataset.setValue(id, AutofillValue.forText(password));
                    } else {
                        for (AutofillId id : parsed.allIds()) dataset.setValue(id, null);
                        dataset.setAuthentication(unlockIntent(parsed, identityId, service.getString("id"), username, count));
                    }
                    response.addDataset(dataset.build());
                    count++;
                }
            }

            Dataset.Builder search = new Dataset.Builder(row("Search Brulee…", count == 0 ? "No saved match for this app" : "Other services and identities"));
            for (AutofillId id : parsed.allIds()) search.setValue(id, null);
            search.setAuthentication(unlockIntent(parsed, null, null, null, 99));
            response.addDataset(search.build());

            callback.onSuccess(response.build());
        } catch (Exception e) {
            callback.onFailure(e.getMessage());
        } finally {
            for (SecretStore.Secret s : open.values()) if (s != null) s.wipe();
        }
    }

    @Override
    public void onSaveRequest(@NonNull SaveRequest request, @NonNull SaveCallback callback) {
        callback.onSuccess();
    }

    private RemoteViews row(String title, String subtitle) {
        RemoteViews views = new RemoteViews(getPackageName(), R.layout.autofill_item);
        views.setTextViewText(R.id.autofill_title, title);
        views.setTextViewText(R.id.autofill_subtitle, subtitle);
        return views;
    }

    private IntentSender unlockIntent(ParsedStructure parsed, String identityId, String serviceId, String username, int requestCode) {
        Intent intent = new Intent(this, UnlockActivity.class)
            .putExtra(UnlockActivity.EXTRA_IDENTITY, identityId)
            .putExtra(UnlockActivity.EXTRA_SERVICE, serviceId)
            .putExtra(UnlockActivity.EXTRA_USERNAME, username)
            .putExtra(UnlockActivity.EXTRA_WEB_DOMAIN, parsed.webDomain)
            .putExtra(UnlockActivity.EXTRA_PACKAGE, parsed.packageName)
            .putParcelableArrayListExtra(UnlockActivity.EXTRA_USERNAME_IDS, parsed.usernames)
            .putParcelableArrayListExtra(UnlockActivity.EXTRA_PASSWORD_IDS, parsed.passwords);
        int flags = PendingIntent.FLAG_CANCEL_CURRENT;
        // The system adds the assist structure to this intent, so it must be mutable.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
        return PendingIntent.getActivity(this, requestCode, intent, flags).getIntentSender();
    }
}
