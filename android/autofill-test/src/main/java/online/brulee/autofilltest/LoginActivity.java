package online.brulee.autofilltest;

import android.app.Activity;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

/** A plain native login form. */
public class LoginActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(48, 200, 48, 48);
        EditText user = new EditText(this);
        user.setHint("Username");
        user.setAutofillHints(View.AUTOFILL_HINT_USERNAME);
        user.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        EditText pass = new EditText(this);
        pass.setHint("Password");
        pass.setAutofillHints(View.AUTOFILL_HINT_PASSWORD);
        pass.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        TextView out = new TextView(this);
        out.setTag("out");
        Button button = new Button(this);
        button.setText("Sign in");
        button.setOnClickListener(v -> out.setText("user=" + user.getText() + " pass=" + pass.getText()));
        root.addView(user);
        root.addView(pass);
        root.addView(button);
        root.addView(out);
        setContentView(root);
    }
}
