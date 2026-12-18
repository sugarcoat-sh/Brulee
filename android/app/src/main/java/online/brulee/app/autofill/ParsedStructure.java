package online.brulee.app.autofill;

import android.annotation.TargetApi;
import android.app.assist.AssistStructure;
import android.app.assist.AssistStructure.ViewNode;
import android.os.Build;
import android.text.InputType;
import android.util.Pair;
import android.view.View;
import android.view.ViewStructure.HtmlInfo;
import android.view.autofill.AutofillId;

import java.util.ArrayList;
import java.util.Locale;

/** Finds the username and password fields of a login form, and where it is. */
@TargetApi(Build.VERSION_CODES.O)
public final class ParsedStructure {
    public final ArrayList<AutofillId> usernames = new ArrayList<>();
    public final ArrayList<AutofillId> passwords = new ArrayList<>();
    /** The page's domain in a browser (or WebView), else null. */
    public String webDomain;
    /** The app being filled. */
    public final String packageName;

    public ParsedStructure(AssistStructure structure) {
        packageName = structure.getActivityComponent().getPackageName();
        for (int i = 0; i < structure.getWindowNodeCount(); i++) {
            visit(structure.getWindowNodeAt(i).getRootViewNode());
        }
    }

    public boolean isEmpty() {
        return usernames.isEmpty() && passwords.isEmpty();
    }

    public AutofillId[] allIds() {
        ArrayList<AutofillId> all = new ArrayList<>(usernames);
        all.addAll(passwords);
        return all.toArray(new AutofillId[0]);
    }

    private void visit(ViewNode node) {
        if (webDomain == null && node.getWebDomain() != null && !node.getWebDomain().isEmpty()) webDomain = node.getWebDomain();
        AutofillId id = node.getAutofillId();
        if (id != null && node.getAutofillType() == View.AUTOFILL_TYPE_TEXT && node.getVisibility() == View.VISIBLE) {
            switch (classify(node)) {
                case PASSWORD: passwords.add(id); break;
                case USERNAME: usernames.add(id); break;
                default: break;
            }
        }
        for (int i = 0; i < node.getChildCount(); i++) visit(node.getChildAt(i));
    }

    private enum Kind { USERNAME, PASSWORD, OTHER }

    private static Kind classify(ViewNode node) {
        String[] hints = node.getAutofillHints();
        if (hints != null) {
            for (String h : hints) {
                String hint = h.toLowerCase(Locale.ROOT);
                if (hint.contains("password")) return Kind.PASSWORD;
                if (hint.contains("username") || hint.contains("email")) return Kind.USERNAME;
            }
        }

        HtmlInfo html = node.getHtmlInfo();
        if (html != null && "input".equalsIgnoreCase(html.getTag()) && html.getAttributes() != null) {
            String type = "", autocomplete = "", name = "";
            for (Pair<String, String> a : html.getAttributes()) {
                String key = a.first == null ? "" : a.first.toLowerCase(Locale.ROOT);
                String value = a.second == null ? "" : a.second.toLowerCase(Locale.ROOT);
                if (key.equals("type")) type = value;
                else if (key.equals("autocomplete")) autocomplete = value;
                else if (key.equals("name") || key.equals("id")) name += " " + value;
            }
            if (type.equals("password") || autocomplete.contains("password")) return Kind.PASSWORD;
            if (type.equals("email") || autocomplete.contains("username") || autocomplete.contains("email")) return Kind.USERNAME;
            if ((type.isEmpty() || type.equals("text")) && looksLikeUsername(name)) return Kind.USERNAME;
            return Kind.OTHER;
        }

        int input = node.getInputType();
        if ((input & InputType.TYPE_MASK_CLASS) == InputType.TYPE_CLASS_TEXT) {
            int variation = input & InputType.TYPE_MASK_VARIATION;
            if (variation == InputType.TYPE_TEXT_VARIATION_PASSWORD
                || variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
                || variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD) return Kind.PASSWORD;
            if (variation == InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
                || variation == InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS) return Kind.USERNAME;
        }

        String text = ((node.getIdEntry() == null ? "" : node.getIdEntry()) + " "
            + (node.getHint() == null ? "" : node.getHint())).toLowerCase(Locale.ROOT);
        if (text.contains("pass")) return Kind.PASSWORD;
        if (looksLikeUsername(text)) return Kind.USERNAME;
        return Kind.OTHER;
    }

    private static boolean looksLikeUsername(String s) {
        return s.contains("user") || s.contains("email") || s.contains("login") || s.contains("account");
    }
}
