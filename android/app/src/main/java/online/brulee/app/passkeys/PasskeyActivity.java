package online.brulee.app.passkeys;

import android.content.Intent;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.Base64;
import android.util.TypedValue;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.annotation.RequiresApi;
import androidx.appcompat.app.AppCompatActivity;
import androidx.credentials.CreatePublicKeyCredentialRequest;
import androidx.credentials.CreatePublicKeyCredentialResponse;
import androidx.credentials.CredentialOption;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.GetPublicKeyCredentialOption;
import androidx.credentials.PublicKeyCredential;
import androidx.credentials.exceptions.CreateCredentialCancellationException;
import androidx.credentials.exceptions.CreateCredentialUnknownException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialUnknownException;
import androidx.credentials.exceptions.domerrors.InvalidStateError;
import androidx.credentials.exceptions.domerrors.SecurityError;
import androidx.credentials.exceptions.publickeycredential.CreatePublicKeyCredentialDomException;
import androidx.credentials.exceptions.publickeycredential.GetPublicKeyCredentialDomException;
import androidx.credentials.provider.CallingAppInfo;
import androidx.credentials.provider.PendingIntentHandler;
import androidx.credentials.provider.ProviderCreateCredentialRequest;
import androidx.credentials.provider.ProviderGetCredentialRequest;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import online.brulee.app.R;
import online.brulee.app.vault.BiometricGate;
import online.brulee.app.vault.SecretStore;
import online.brulee.core.Derive;
import online.brulee.core.Passkey;

/**
 * Creates or uses a passkey for the request Android hands over: unlocks the
 * chosen identity the way it's locked (biometrics, PIN, master password, or
 * nothing), derives the passkey from the identity's key (core/passkey.ts,
 * Passkey.java: the same on every platform), answers, and queues an event so
 * the app files the passkey into the identity's record.
 *
 * The origin comes from Android, never from the request: a browser on
 * Google's privileged list vouches for the web origin (checked against the
 * rpId here); any other app is identified by its signing certificate
 * ("android:apk-key-hash:…"), which the site's server checks.
 */
@RequiresApi(api = Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
public class PasskeyActivity extends AppCompatActivity {
    static final String ACTION_CREATE = "online.brulee.app.passkeys.CREATE";
    static final String ACTION_GET = "online.brulee.app.passkeys.GET";
    static final String EXTRA_IDENTITY = "identityId";
    static final String EXTRA_CREDENTIAL = "credentialId";
    static final String EXTRA_USER_HANDLE = "userHandle";

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private SecretStore store;
    private LinearLayout root;
    private TextView error;
    private ProgressBar progress;
    private boolean create;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        store = new SecretStore(this);
        create = ACTION_CREATE.equals(getIntent().getAction());
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(20);
        root.setPadding(pad, pad, pad, pad);
        setContentView(root, new ViewGroup.LayoutParams(dp(340), ViewGroup.LayoutParams.WRAP_CONTENT));

        String identityId = getIntent().getStringExtra(EXTRA_IDENTITY);
        JSONObject identity = identityId == null ? null : store.identity(identityId);
        if (identity == null) {
            fail("That identity isn’t on this device any more.");
            return;
        }
        final Request request;
        try {
            request = create ? createRequest() : getRequest();
        } catch (Exception e) {
            fail(e.getMessage() != null ? e.getMessage() : "Brulee couldn’t read this request.");
            return;
        }
        if (request.securityError != null) {
            securityError(request.securityError);
            return;
        }
        root.addView(heading(create ? "Save passkey" : "Sign in with passkey"));
        root.addView(caption(request.rpId + " · " + identity.optString("name")));
        unlock(identityId, identity, request);
    }

    /* ---- requests ---- */

    private static final class Request {
        String rpId;
        String origin;
        /** From a privileged browser, which builds clientDataJSON itself. */
        byte[] clientDataHash;
        JSONObject json;
        String securityError;
    }

    private Request createRequest() throws Exception {
        ProviderCreateCredentialRequest provider = PendingIntentHandler.retrieveProviderCreateCredentialRequest(getIntent());
        if (provider == null || !(provider.getCallingRequest() instanceof CreatePublicKeyCredentialRequest)) throw new IllegalStateException("Not a passkey request.");
        CreatePublicKeyCredentialRequest calling = (CreatePublicKeyCredentialRequest) provider.getCallingRequest();
        Request r = new Request();
        r.json = new JSONObject(calling.getRequestJson());
        r.rpId = Passkey.normRpId(r.json.getJSONObject("rp").getString("id"));
        r.clientDataHash = calling.getClientDataHash();
        origin(r, provider.getCallingAppInfo());
        JSONArray algs = r.json.optJSONArray("pubKeyCredParams");
        boolean es256 = algs == null || algs.length() == 0;
        if (algs != null) for (int i = 0; i < algs.length(); i++) if (algs.getJSONObject(i).optInt("alg") == -7) es256 = true;
        if (!es256) throw new IllegalStateException("This site doesn’t accept the passkey type Brulee makes (ES256).");
        return r;
    }

    private Request getRequest() throws Exception {
        ProviderGetCredentialRequest provider = PendingIntentHandler.retrieveProviderGetCredentialRequest(getIntent());
        if (provider == null) throw new IllegalStateException("Not a passkey request.");
        GetPublicKeyCredentialOption option = null;
        for (CredentialOption o : provider.getCredentialOptions()) if (o instanceof GetPublicKeyCredentialOption) option = (GetPublicKeyCredentialOption) o;
        if (option == null) throw new IllegalStateException("Not a passkey request.");
        Request r = new Request();
        r.json = new JSONObject(option.getRequestJson());
        r.rpId = Passkey.normRpId(r.json.getString("rpId"));
        r.clientDataHash = option.getClientDataHash();
        origin(r, provider.getCallingAppInfo());
        return r;
    }

    private void origin(Request r, CallingAppInfo caller) throws Exception {
        String allowlist;
        try (InputStream in = getResources().openRawResource(R.raw.privileged_browsers)) {
            allowlist = new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
        String webOrigin = null;
        try {
            webOrigin = caller.getOrigin(allowlist);
        } catch (IllegalStateException e) {
            // A browser not on the list claiming a web origin.
            r.securityError = "Brulee doesn’t recognise " + caller.getPackageName() + " as a browser.";
            return;
        }
        if (webOrigin != null) {
            String host = android.net.Uri.parse(webOrigin).getHost();
            if (host == null || !rpIdAllowed(r.rpId, host)) {
                r.securityError = "This page can’t use passkeys for " + r.rpId + ".";
                return;
            }
            r.origin = webOrigin.replaceAll("/$", "");
        } else {
            r.origin = "android:apk-key-hash:" + b64url(Derive.sha256(signingCert(caller.getSigningInfo())));
        }
    }

    private static byte[] signingCert(SigningInfo info) {
        Signature[] signers = info.hasMultipleSigners() ? info.getApkContentsSigners() : info.getSigningCertificateHistory();
        return signers[0].toByteArray();
    }

    /** Same rule as core/passkey.ts rpIdAllowed. */
    static boolean rpIdAllowed(String rpId, String host) {
        String rp = Passkey.normRpId(rpId);
        String h = host.toLowerCase(java.util.Locale.ROOT);
        if (rp.isEmpty() || (!rp.contains(".") && !rp.equals("localhost"))) return false;
        return h.equals(rp) || h.endsWith("." + rp);
    }

    /* ---- unlock ---- */

    private interface Opener {
        SecretStore.Secret open() throws Exception;
    }

    private void unlock(String identityId, JSONObject identity, Request request) {
        String kind = store.kindOf(identityId);
        if (kind == null) kind = "master";
        switch (kind) {
            case SecretStore.NONE:
                work(identity, request, () -> store.load(identityId, null));
                break;
            case SecretStore.BIOMETRIC:
                root.addView(button("Unlock with biometrics", v -> biometric(identityId, identity, request)));
                biometric(identityId, identity, request);
                break;
            case SecretStore.PIN:
                entry("PIN", true, pin -> work(identity, request, () -> store.load(identityId, pin)));
                break;
            default:
                entry("Master password", false, master -> work(identity, request, () -> {
                    byte[] I = Derive.deriveI(master);
                    String expected = identity.optString("keyCheck", "");
                    if (!expected.isEmpty() && !expected.equals(Derive.keyCheck(I, identity.optString("username")))) {
                        Arrays.fill(I, (byte) 0);
                        throw new SecretStore.LockException("That isn’t this identity’s master password.");
                    }
                    return new SecretStore.Secret(I, master);
                }));
                break;
        }
    }

    private void biometric(String identityId, JSONObject identity, Request request) {
        BiometricGate.prompt(this, "Unlock " + identity.optString("name"), request.rpId, (ok, message) -> {
            if (ok) work(identity, request, () -> store.load(identityId, null));
            else showError(message);
        });
    }

    private void entry(String label, boolean numeric, java.util.function.Consumer<String> submit) {
        EditText field = new EditText(this);
        field.setHint(label);
        field.setSingleLine(true);
        field.setInputType(numeric
            ? InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD
            : InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        field.setImeOptions(EditorInfo.IME_ACTION_DONE);
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        root.addView(field);
        Button go = button("Unlock", v -> {
            if (!field.getText().toString().isEmpty()) submit.accept(field.getText().toString());
        });
        root.addView(go);
        field.setOnEditorActionListener((v, id, e) -> go.performClick());
        field.requestFocus();
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE);
    }

    private void work(JSONObject identity, Request request, Opener opener) {
        showError(null);
        if (progress == null) {
            progress = new ProgressBar(this);
            root.addView(progress);
        }
        progress.setVisibility(View.VISIBLE);
        worker.execute(() -> {
            SecretStore.Secret secret = null;
            try {
                secret = opener.open();
                String username = identity.optString("username");
                String identityId = identity.optString("id");
                if (create) {
                    String json = register(secret.I, username, identityId, request);
                    ui.post(() -> {
                        if (json == null) return;
                        Intent result = new Intent();
                        PendingIntentHandler.setCreateCredentialResponse(result, new CreatePublicKeyCredentialResponse(json));
                        setResult(RESULT_OK, result);
                        finish();
                    });
                } else {
                    String json = assert_(secret.I, username, identityId, request);
                    ui.post(() -> {
                        Intent result = new Intent();
                        PendingIntentHandler.setGetCredentialResponse(result, new GetCredentialResponse(new PublicKeyCredential(json)));
                        setResult(RESULT_OK, result);
                        finish();
                    });
                }
            } catch (Exception e) {
                String message = e.getMessage() != null ? e.getMessage() : "Something went wrong.";
                ui.post(() -> {
                    progress.setVisibility(View.GONE);
                    showError(message);
                });
            } finally {
                if (secret != null) secret.wipe();
            }
        });
    }

    /* ---- WebAuthn ---- */

    private String register(byte[] I, String username, String identityId, Request r) throws Exception {
        JSONArray exclude = r.json.optJSONArray("excludeCredentials");
        if (exclude != null) {
            for (int i = 0; i < exclude.length(); i++) {
                byte[] id = unb64url(exclude.getJSONObject(i).getString("id"));
                if (Passkey.owns(I, username, r.rpId, id)) {
                    ui.post(() -> {
                        Intent result = new Intent();
                        PendingIntentHandler.setCreateCredentialException(result,
                            new CreatePublicKeyCredentialDomException(new InvalidStateError(), "This identity already has a passkey for this account."));
                        setResult(RESULT_OK, result);
                        finish();
                    });
                    return null;
                }
            }
        }
        byte[] nonce = Passkey.newNonce();
        byte[] credentialId = Passkey.credentialId(I, username, r.rpId, nonce);
        BigInteger d = Passkey.privateKey(I, username, r.rpId, nonce);
        byte[] publicKey = Passkey.publicKey(d);
        byte[] authData = Passkey.authenticatorData(r.rpId, credentialId, publicKey);
        JSONObject user = r.json.getJSONObject("user");
        byte[] clientData = Passkey.clientDataJSON("webauthn.create", unb64url(r.json.getString("challenge")), r.origin);

        JSONObject event = new JSONObject()
            .put("type", "created")
            .put("identityId", identityId)
            .put("rpId", r.rpId)
            .put("credentialId", b64url(credentialId))
            .put("userHandle", b64url(unb64url(user.getString("id"))))
            .put("username", user.optString("name"))
            .put("createdAt", System.currentTimeMillis())
            .put("createdOn", "android");
        if (!user.optString("displayName").isEmpty()) event.put("displayName", user.optString("displayName"));
        store.addPasskeyEvent(event);

        JSONObject response = new JSONObject()
            .put("clientDataJSON", b64url(clientData))
            .put("attestationObject", b64url(Passkey.attestationObject(authData)))
            .put("authenticatorData", b64url(authData))
            .put("transports", new JSONArray().put("internal").put("hybrid"))
            .put("publicKey", b64url(Passkey.spki(publicKey)))
            .put("publicKeyAlgorithm", -7);
        return credentialJson(credentialId, response);
    }

    private String assert_(byte[] I, String username, String identityId, Request r) throws Exception {
        String credentialB64 = getIntent().getStringExtra(EXTRA_CREDENTIAL);
        byte[] credentialId = credentialB64 == null ? null : unb64url(credentialB64);
        byte[] nonce = credentialId == null ? null : Passkey.nonceOf(credentialId);
        if (nonce == null || !Passkey.owns(I, username, r.rpId, credentialId)) throw new IllegalStateException("That passkey isn’t this identity’s.");
        BigInteger d = Passkey.privateKey(I, username, r.rpId, nonce);
        byte[] authData = Passkey.authenticatorData(r.rpId, null, null);
        byte[] clientData = Passkey.clientDataJSON("webauthn.get", unb64url(r.json.getString("challenge")), r.origin);
        byte[] hash = r.clientDataHash != null ? r.clientDataHash : Derive.sha256(clientData);
        byte[] signature = Passkey.sign(d, authData, hash);

        store.addPasskeyEvent(new JSONObject()
            .put("type", "used")
            .put("identityId", identityId)
            .put("credentialId", b64url(credentialId))
            .put("usedAt", System.currentTimeMillis()));

        JSONObject response = new JSONObject()
            .put("clientDataJSON", b64url(clientData))
            .put("authenticatorData", b64url(authData))
            .put("signature", b64url(signature));
        String userHandle = getIntent().getStringExtra(EXTRA_USER_HANDLE);
        if (userHandle != null && !userHandle.isEmpty()) response.put("userHandle", userHandle);
        return credentialJson(credentialId, response);
    }

    private static String credentialJson(byte[] credentialId, JSONObject response) throws Exception {
        return new JSONObject()
            .put("id", b64url(credentialId))
            .put("rawId", b64url(credentialId))
            .put("type", "public-key")
            .put("authenticatorAttachment", "platform")
            .put("response", response)
            .put("clientExtensionResults", new JSONObject())
            .toString();
    }

    static String b64url(byte[] bytes) {
        return Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    static byte[] unb64url(String text) {
        return Base64.decode(text.trim().replace('+', '-').replace('/', '_'), Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    /* ---- endings ---- */

    private void fail(String message) {
        Intent result = new Intent();
        if (create) PendingIntentHandler.setCreateCredentialException(result, new CreateCredentialUnknownException(message));
        else PendingIntentHandler.setGetCredentialException(result, new GetCredentialUnknownException(message));
        setResult(RESULT_OK, result);
        finish();
    }

    private void securityError(String message) {
        Intent result = new Intent();
        if (create) PendingIntentHandler.setCreateCredentialException(result, new CreatePublicKeyCredentialDomException(new SecurityError(), message));
        else PendingIntentHandler.setGetCredentialException(result, new GetPublicKeyCredentialDomException(new SecurityError(), message));
        setResult(RESULT_OK, result);
        finish();
    }

    @Override
    public void onBackPressed() {
        Intent result = new Intent();
        if (create) PendingIntentHandler.setCreateCredentialException(result, new CreateCredentialCancellationException("Cancelled."));
        else PendingIntentHandler.setGetCredentialException(result, new GetCredentialCancellationException("Cancelled."));
        setResult(RESULT_OK, result);
        super.onBackPressed();
    }

    /* ---- views ---- */

    private void showError(String message) {
        if (error == null) {
            error = new TextView(this);
            error.setTextColor(0xFFDC2626);
            error.setPadding(0, dp(8), 0, 0);
            root.addView(error);
        }
        error.setText(message == null ? "" : message);
        error.setVisibility(message == null ? View.GONE : View.VISIBLE);
    }

    private TextView heading(String text) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        view.setTypeface(view.getTypeface(), android.graphics.Typeface.BOLD);
        return view;
    }

    private TextView caption(String text) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setAlpha(0.7f);
        view.setPadding(0, dp(4), 0, dp(12));
        return view;
    }

    private Button button(String text, View.OnClickListener listener) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        button.setOnClickListener(listener);
        return button;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onDestroy() {
        worker.shutdownNow();
        super.onDestroy();
    }
}
