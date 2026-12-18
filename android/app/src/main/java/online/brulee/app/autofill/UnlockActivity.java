package online.brulee.app.autofill;

import android.annotation.TargetApi;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.service.autofill.Dataset;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.autofill.AutofillId;
import android.view.autofill.AutofillManager;
import android.view.autofill.AutofillValue;
import android.view.inputmethod.EditorInfo;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.RemoteViews;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import online.brulee.app.R;
import online.brulee.app.vault.BiometricGate;
import online.brulee.app.vault.Passwords;
import online.brulee.app.vault.SecretStore;
import online.brulee.core.Derive;

/**
 * Autofill's authentication step. With a service, unlocks its identity the way
 * the identity is locked (biometric prompt, PIN, master password, or nothing)
 * and returns the filled dataset. Without one, first shows a searchable list
 * of every indexed service.
 */
@TargetApi(Build.VERSION_CODES.O)
public class UnlockActivity extends AppCompatActivity {
    static final String EXTRA_IDENTITY = "identityId";
    static final String EXTRA_SERVICE = "serviceId";
    static final String EXTRA_USERNAME = "username";
    static final String EXTRA_WEB_DOMAIN = "webDomain";
    static final String EXTRA_PACKAGE = "packageName";
    static final String EXTRA_USERNAME_IDS = "usernameIds";
    static final String EXTRA_PASSWORD_IDS = "passwordIds";

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private SecretStore store;
    private ArrayList<AutofillId> usernameIds;
    private ArrayList<AutofillId> passwordIds;
    private LinearLayout root;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Nothing here should end up in screenshots or the recents thumbnail.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        setTitle("Brulee");
        store = new SecretStore(this);
        Intent intent = getIntent();
        usernameIds = intent.getParcelableArrayListExtra(EXTRA_USERNAME_IDS);
        passwordIds = intent.getParcelableArrayListExtra(EXTRA_PASSWORD_IDS);
        if (usernameIds == null) usernameIds = new ArrayList<>();
        if (passwordIds == null) passwordIds = new ArrayList<>();

        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(20);
        root.setPadding(pad, pad, pad, pad);
        setContentView(root, new ViewGroup.LayoutParams(dp(340), ViewGroup.LayoutParams.WRAP_CONTENT));

        String serviceId = intent.getStringExtra(EXTRA_SERVICE);
        if (serviceId == null) {
            showPicker(intent.getStringExtra(EXTRA_WEB_DOMAIN), intent.getStringExtra(EXTRA_PACKAGE));
            return;
        }
        for (JSONObject service : store.allServices()) {
            if (serviceId.equals(service.optString("id")) && service.optString("identityId").equals(intent.getStringExtra(EXTRA_IDENTITY))) {
                unlockFor(service, intent.getStringExtra(EXTRA_USERNAME));
                return;
            }
        }
        cancel();
    }

    /* ---- picker ---- */

    private static final class Choice {
        final JSONObject service;
        final String username;
        final String label;

        Choice(JSONObject service, String username, String label) {
            this.service = service;
            this.username = username;
            this.label = label;
        }

        @Override
        public String toString() {
            return label;
        }
    }

    private void showPicker(String webDomain, String packageName) {
        root.removeAllViews();
        root.addView(heading("Fill from Brulee"));
        if (webDomain != null) root.addView(caption(Matcher.host(webDomain)));

        List<Choice> all = new ArrayList<>();
        List<Choice> rest = new ArrayList<>();
        for (JSONObject service : store.allServices()) {
            JSONObject identity = store.identity(service.optString("identityId"));
            String identityName = identity != null ? identity.optString("name") : "";
            JSONArray usernames = service.optJSONArray("usernames");
            int n = usernames == null ? 0 : usernames.length();
            for (int u = 0; u < n; u++) {
                String username = n > 0 ? usernames.optString(u) : "";
                String label = service.optString("name") + (username.isEmpty() ? "" : "  ·  " + username) + "\n" + identityName;
                Choice choice = new Choice(service, username, label);
                (Matcher.matches(service, webDomain, packageName) ? all : rest).add(choice);
            }
        }
        all.addAll(rest);
        if (all.isEmpty()) {
            root.addView(caption("No services yet. Open an identity in the Brulee app first, so autofill knows its services."));
            root.addView(button("Close", v -> cancel()));
            return;
        }

        EditText search = new EditText(this);
        search.setHint("Search");
        search.setSingleLine(true);
        root.addView(search);

        ListView list = new ListView(this);
        ArrayAdapter<Choice> adapter = new ArrayAdapter<>(this, android.R.layout.simple_list_item_1, new ArrayList<>(all));
        list.setAdapter(adapter);
        root.addView(list, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(320)));
        list.setOnItemClickListener((parent, view, position, id) -> {
            Choice choice = adapter.getItem(position);
            if (choice != null) unlockFor(choice.service, choice.username);
        });
        search.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) {}
            @Override
            public void afterTextChanged(Editable s) {
                String q = s.toString().trim().toLowerCase(Locale.ROOT);
                adapter.clear();
                for (Choice c : all) if (q.isEmpty() || c.label.toLowerCase(Locale.ROOT).contains(q) || c.service.optString("domain").contains(q)) adapter.add(c);
            }
        });
    }

    /* ---- unlock ---- */

    private void unlockFor(JSONObject service, String username) {
        String identityId = service.optString("identityId");
        JSONObject identity = store.identity(identityId);
        String identityName = identity != null ? identity.optString("name", "Identity") : "Identity";
        String kind = store.kindOf(identityId);
        if (kind == null) kind = "master";

        root.removeAllViews();
        root.addView(heading(service.optString("name")));
        root.addView(caption((username == null || username.isEmpty() ? "" : username + " · ") + identityName));

        switch (kind) {
            case SecretStore.NONE:
                work(service, username, () -> store.load(identityId, null));
                break;
            case SecretStore.BIOMETRIC:
                root.addView(button("Unlock with biometrics", v -> promptBiometric(service, username, identityId, identityName)));
                promptBiometric(service, username, identityId, identityName);
                break;
            case SecretStore.PIN:
                entry(service, username, "PIN", true, pin -> store.load(identityId, pin));
                break;
            default:
                entry(service, username, "Master password", false, master -> {
                    byte[] I = Derive.deriveI(master);
                    String expected = identity != null ? identity.optString("keyCheck", "") : "";
                    String user = identity != null ? identity.optString("username", "") : "";
                    if (!expected.isEmpty() && !expected.equals(Derive.keyCheck(I, user))) {
                        java.util.Arrays.fill(I, (byte) 0);
                        throw new SecretStore.LockException("That isn’t this identity’s master password.");
                    }
                    return new SecretStore.Secret(I, master);
                });
                break;
        }
    }

    private void promptBiometric(JSONObject service, String username, String identityId, String identityName) {
        BiometricGate.prompt(this, "Unlock " + identityName, service.optString("name"), (ok, error) -> {
            if (ok) work(service, username, () -> store.load(identityId, null));
            else showError(error);
        });
    }

    private interface Opener {
        SecretStore.Secret open() throws Exception;
    }

    private interface InputOpener {
        SecretStore.Secret open(String input) throws Exception;
    }

    private TextView error;
    private ProgressBar progress;

    private void entry(JSONObject service, String username, String label, boolean numeric, InputOpener opener) {
        EditText field = new EditText(this);
        field.setHint(label);
        field.setSingleLine(true);
        field.setInputType(numeric
            ? InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD
            : InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        field.setImeOptions(EditorInfo.IME_ACTION_DONE);
        // Don't offer to autofill our own unlock field.
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        root.addView(field);
        Button unlock = button("Unlock", v -> {
            String value = field.getText().toString();
            if (value.isEmpty()) return;
            work(service, username, () -> opener.open(value));
        });
        root.addView(unlock);
        field.setOnEditorActionListener((v, actionId, event) -> {
            unlock.performClick();
            return true;
        });
        field.requestFocus();
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE);
    }

    private void work(JSONObject service, String username, Opener opener) {
        showError(null);
        if (progress == null) {
            progress = new ProgressBar(this);
            root.addView(progress);
        }
        progress.setVisibility(View.VISIBLE);
        worker.execute(() -> {
            try {
                SecretStore.Secret secret = opener.open();
                String password = Passwords.forService(secret, service);
                secret.wipe();
                ui.post(() -> finishWith(service, username, password));
            } catch (Exception e) {
                ui.post(() -> {
                    progress.setVisibility(View.GONE);
                    showError(e.getMessage() != null ? e.getMessage() : "Unlock failed.");
                });
            }
        });
    }

    private void finishWith(JSONObject service, String username, String password) {
        RemoteViews row = new RemoteViews(getPackageName(), R.layout.autofill_item);
        row.setTextViewText(R.id.autofill_title, username == null || username.isEmpty() ? service.optString("name") : username);
        row.setTextViewText(R.id.autofill_subtitle, service.optString("name"));
        Dataset.Builder dataset = new Dataset.Builder(row);
        for (AutofillId id : usernameIds) dataset.setValue(id, AutofillValue.forText(username == null ? "" : username));
        for (AutofillId id : passwordIds) dataset.setValue(id, AutofillValue.forText(password));
        setResult(RESULT_OK, new Intent().putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, dataset.build()));
        finish();
    }

    private void cancel() {
        setResult(RESULT_CANCELED);
        finish();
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
        button.setGravity(Gravity.CENTER);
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
