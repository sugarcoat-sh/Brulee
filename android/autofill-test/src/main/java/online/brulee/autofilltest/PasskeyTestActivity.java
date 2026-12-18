package online.brulee.autofilltest;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.util.Base64;
import android.util.Log;
import android.widget.TextView;

import androidx.credentials.CreateCredentialResponse;
import androidx.credentials.CreatePublicKeyCredentialRequest;
import androidx.credentials.CreatePublicKeyCredentialResponse;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.GetPublicKeyCredentialOption;
import androidx.credentials.PublicKeyCredential;
import androidx.credentials.exceptions.CreateCredentialException;
import androidx.credentials.exceptions.GetCredentialException;

import java.security.MessageDigest;
import java.util.concurrent.Executors;

/**
 * Calls Credential Manager like any app with passkeys would, with the request
 * JSON from the launching intent, and logs the response for the host to
 * verify (tag HPTEST):
 *
 *   adb shell am start -n online.brulee.autofilltest/.PasskeyTestActivity --es kind create --es json '{...}'
 */
public class PasskeyTestActivity extends Activity {
    private static final String TAG = "HPTEST";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        TextView view = new TextView(this);
        view.setText("Passkey test");
        setContentView(view);
        Log.i(TAG, "origin " + origin());
        String kind = getIntent().getStringExtra("kind");
        String json = new String(Base64.decode(getIntent().getStringExtra("json"), Base64.DEFAULT));
        CredentialManager manager = CredentialManager.create(this);
        if ("create".equals(kind)) {
            manager.createCredentialAsync(this, new CreatePublicKeyCredentialRequest(json), new CancellationSignal(), Executors.newSingleThreadExecutor(),
                new CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException>() {
                    @Override public void onResult(CreateCredentialResponse r) {
                        Log.i(TAG, "result " + ((CreatePublicKeyCredentialResponse) r).getRegistrationResponseJson());
                    }
                    @Override public void onError(CreateCredentialException e) {
                        Log.i(TAG, "error " + e.getType() + " " + e.getMessage());
                    }
                });
        } else {
            GetCredentialRequest request = new GetCredentialRequest.Builder().addCredentialOption(new GetPublicKeyCredentialOption(json)).build();
            manager.getCredentialAsync(this, request, new CancellationSignal(), Executors.newSingleThreadExecutor(),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override public void onResult(GetCredentialResponse r) {
                        Log.i(TAG, "result " + ((PublicKeyCredential) r.getCredential()).getAuthenticationResponseJson());
                    }
                    @Override public void onError(GetCredentialException e) {
                        Log.i(TAG, "error " + e.getType() + " " + e.getMessage());
                    }
                });
        }
    }

    /** What a passkey provider reports as this app's origin. */
    private String origin() {
        try {
            Signature[] signers = getPackageManager().getPackageInfo(getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES).signingInfo.getApkContentsSigners();
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(signers[0].toByteArray());
            return "android:apk-key-hash:" + Base64.encodeToString(hash, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        } catch (Exception e) {
            return "unknown";
        }
    }
}
