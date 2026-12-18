package online.brulee.app.vault;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import android.content.Context;

/**
 * One strong-biometric prompt. The biometric key is time-bound
 * (SecretStore.BIOMETRIC_WINDOW_SECONDS), so after success every biometric
 * identity can be opened without another prompt. Call on the UI thread.
 */
public final class BiometricGate {
    private BiometricGate() {}

    public interface Callback {
        void onResult(boolean ok, String error);
    }

    public static boolean available(Context context) {
        return BiometricManager.from(context).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
            == BiometricManager.BIOMETRIC_SUCCESS;
    }

    public static void prompt(FragmentActivity activity, String title, String subtitle, Callback callback) {
        BiometricPrompt prompt = new BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), new BiometricPrompt.AuthenticationCallback() {
            @Override
            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                callback.onResult(true, null);
            }

            @Override
            public void onAuthenticationError(int code, @NonNull CharSequence message) {
                callback.onResult(false, message.toString());
            }
        });
        prompt.authenticate(new BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setSubtitle(subtitle)
            .setNegativeButtonText("Cancel")
            .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
            .build());
    }
}
