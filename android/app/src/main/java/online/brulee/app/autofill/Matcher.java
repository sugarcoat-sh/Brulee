package online.brulee.app.autofill;

import org.json.JSONObject;

import java.util.Locale;

/**
 * Which indexed services fit the thing being filled. Websites match by host
 * (exact or a subdomain of the service's domain). Apps without a web domain
 * match loosely: the service's main domain label appearing in the package name
 * (com.github.android ↔ github.com). Everything else is one tap away in the
 * "Search Brulee" picker.
 */
public final class Matcher {
    private Matcher() {}

    public static String host(String value) {
        String h = value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
        int scheme = h.indexOf("://");
        if (scheme >= 0) h = h.substring(scheme + 3);
        int cut = h.length();
        for (char c : new char[] {'/', '?', '#', ':'}) {
            int i = h.indexOf(c);
            if (i >= 0 && i < cut) cut = i;
        }
        h = h.substring(0, cut);
        if (h.startsWith("www.")) h = h.substring(4);
        return h;
    }

    public static boolean matches(JSONObject service, String webDomain, String packageName) {
        String[] candidates = {service.optString("domain"), service.optString("derivationName")};
        if (webDomain != null) {
            String page = host(webDomain);
            for (String c : candidates) {
                String h = host(c);
                if (!h.isEmpty() && h.contains(".") && (page.equals(h) || page.endsWith("." + h))) return true;
            }
            return false;
        }
        if (packageName == null) return false;
        String[] parts = packageName.toLowerCase(Locale.ROOT).split("\\.");
        for (String c : candidates) {
            String label = mainLabel(host(c));
            if (label.length() < 3) continue;
            for (String p : parts) if (p.equals(label)) return true;
        }
        return false;
    }

    /** "accounts.google.com" → "google" (good enough without a public-suffix list). */
    private static String mainLabel(String host) {
        String[] labels = host.split("\\.");
        if (labels.length < 2) return labels.length == 1 ? labels[0] : "";
        String second = labels[labels.length - 2];
        // co.uk, com.au, …: step one further left.
        if (labels.length >= 3 && second.length() <= 3 && labels[labels.length - 1].length() == 2) return labels[labels.length - 3];
        return second;
    }
}
