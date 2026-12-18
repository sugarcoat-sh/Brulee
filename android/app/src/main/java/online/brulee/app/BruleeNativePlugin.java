package online.brulee.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.view.autofill.AutofillManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONException;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import online.brulee.app.vault.BiometricGate;
import online.brulee.app.vault.SecretStore;

/** The JavaScript side is src/lib/native.ts. */
@CapacitorPlugin(name = "BruleeNative")
public class BruleeNativePlugin extends Plugin {
    /** Argon2 (PIN locks) and Keystore work stay off the UI and plugin threads. */
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private SecretStore store;

    @Override
    public void load() {
        store = new SecretStore(getContext());
    }

    @PluginMethod
    public void capabilities(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("platform", "android");
        ret.put("biometric", BiometricGate.available(getContext()));
        boolean autofill = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O;
        ret.put("autofill", autofill);
        if (autofill) {
            AutofillManager manager = getContext().getSystemService(AutofillManager.class);
            ret.put("autofillEnabled", manager != null && manager.hasEnabledAutofillServices());
        } else {
            ret.put("autofillEnabled", false);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void storeSecret(PluginCall call) {
        String id = call.getString("identityId");
        String kind = call.getString("kind");
        String I = call.getString("I");
        String master = call.getString("master");
        String pin = call.getString("pin");
        if (id == null || kind == null || I == null || master == null) {
            call.reject("Missing arguments");
            return;
        }
        if (SecretStore.BIOMETRIC.equals(kind) && !BiometricGate.available(getContext())) {
            call.reject("Set up a fingerprint or face unlock on this device first.");
            return;
        }
        worker.execute(() -> {
            try {
                store.store(id, kind, new SecretStore.Secret(SecretStore.unb64(I), master), pin);
                call.resolve();
            } catch (SecretStore.LockException e) {
                call.reject(e.getMessage());
            }
        });
    }

    @PluginMethod
    public void loadSecrets(PluginCall call) {
        JSArray idArray = call.getArray("identityIds");
        String pin = call.getString("pin");
        List<String> ids;
        try {
            ids = idArray.toList();
        } catch (JSONException e) {
            call.reject("Bad identityIds");
            return;
        }
        boolean needsBiometric = false;
        for (String id : ids) needsBiometric |= SecretStore.BIOMETRIC.equals(store.kindOf(id));

        Runnable open = () -> worker.execute(() -> {
            JSObject secrets = new JSObject();
            String firstError = null;
            for (String id : ids) {
                try {
                    SecretStore.Secret s = store.load(id, pin);
                    JSObject one = new JSObject();
                    one.put("I", SecretStore.b64(s.I));
                    one.put("master", s.master);
                    secrets.put(id, one);
                    s.wipe();
                } catch (SecretStore.LockException e) {
                    if (firstError == null) firstError = e.getMessage();
                }
            }
            if (secrets.length() == 0 && firstError != null) {
                call.reject(firstError);
                return;
            }
            JSObject ret = new JSObject();
            ret.put("secrets", secrets);
            call.resolve(ret);
        });

        if (!needsBiometric) {
            open.run();
            return;
        }
        getActivity().runOnUiThread(() -> BiometricGate.prompt(getActivity(), call.getString("reason", "Unlock Brulee"), null, (ok, error) -> {
            if (ok) open.run();
            else call.reject(error != null ? error : "Biometric unlock was cancelled.");
        }));
    }

    @PluginMethod
    public void removeSecret(PluginCall call) {
        String id = call.getString("identityId");
        if (id != null) store.remove(id);
        call.resolve();
    }

    @PluginMethod
    public void setIdentities(PluginCall call) {
        JSArray identities = call.getArray("identities");
        try {
            store.setIdentities(identities != null ? identities : new JSONArray());
            call.resolve();
        } catch (SecretStore.LockException e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void setServices(PluginCall call) {
        String id = call.getString("identityId");
        JSArray services = call.getArray("services");
        if (id == null) {
            call.reject("Missing identityId");
            return;
        }
        try {
            store.setServices(id, services != null ? services : new JSONArray());
            call.resolve();
        } catch (SecretStore.LockException e) {
            call.reject(e.getMessage());
        }
    }

    /** Passkeys the provider created or used since; returned once, then dropped. */
    @PluginMethod
    public void takePasskeyEvents(PluginCall call) {
        JSArray ids = call.getArray("identityIds");
        java.util.List<String> list = new java.util.ArrayList<>();
        if (ids != null) for (int i = 0; i < ids.length(); i++) list.add(ids.optString(i));
        try {
            JSObject result = new JSObject();
            result.put("events", store.takePasskeyEvents(list));
            call.resolve(result);
        } catch (SecretStore.LockException e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void openAutofillSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.reject("Autofill needs Android 8 or later.");
            return;
        }
        Intent intent = new Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE, Uri.parse("package:" + getContext().getPackageName()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
        } catch (RuntimeException e) {
            getContext().startActivity(new Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
        call.resolve();
    }
}
