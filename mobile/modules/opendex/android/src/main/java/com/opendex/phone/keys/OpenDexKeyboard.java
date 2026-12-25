package com.opendex.phone.keys;

import android.inputmethodservice.InputMethodService;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputMethodManager;
import androidx.annotation.Nullable;
import com.opendex.phone.lib.R;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * Writes letters from the PC's keyboard into the field that the user is in, for those that no key press can carry. It
 * has no keys: while it is in use the phone's own keyboard is not, so the PC gives that one back as soon as it can.
 * What is written is neither kept nor logged.
 */
public final class OpenDexKeyboard extends InputMethodService {
    private static final long PATIENCE_MS = 300;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    /** Null while another keyboard is in use. */
    @Nullable
    private static volatile OpenDexKeyboard instance;

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        super.onDestroy();
    }

    /**
     * Writes {@code text} into the app {@code app}, and into no other. Not for the main thread.
     *
     * @return null once the text is in the field; {@code timeout} when nobody knows whether it is; otherwise why not
     */
    @Nullable
    public static String type(String text, String app) {
        OpenDexKeyboard keyboard = instance;
        if (keyboard == null) return "not_active";
        Commit commit = keyboard.new Commit(text, app);
        FutureTask<String> task = new FutureTask<>(commit);
        MAIN.post(task);
        try {
            String refusal = task.get(PATIENCE_MS, TimeUnit.MILLISECONDS);
            // The field gets the text later, but questions are answered in turn: once this one is, the next key press
            // cannot overtake the text.
            if (refusal == null) commit.field.getCursorCapsMode(0);
            return refusal;
        } catch (TimeoutException slow) {
            task.cancel(false);   // not begun yet: then it must not write behind the letters that follow
            return "timeout";
        } catch (InterruptedException stopping) {
            Thread.currentThread().interrupt();
            return "timeout";
        } catch (ExecutionException broken) {
            return "no_field";
        }
    }

    private final class Commit implements Callable<String> {
        private final String text;
        private final String app;
        private InputConnection field;

        Commit(String text, String app) {
            this.text = text;
            this.app = app;
        }

        @Override
        public String call() {
            EditorInfo about = getCurrentInputEditorInfo();
            field = getCurrentInputConnection();
            if (about == null || field == null) return "no_field";
            if (!app.equals(about.packageName)) return "wrong_app";
            return field.commitText(text, 1) ? null : "no_field";
        }
    }

    /** Seen when the PC is gone and could not give the user's keyboard back: the way back is here. */
    @Override
    public View onCreateInputView() {
        View line = getLayoutInflater().inflate(R.layout.opendex_keyboard, null);
        line.findViewById(R.id.opendex_keyboard_back).setOnClickListener(pressed -> {
            if (!switchToPreviousInputMethod()) getSystemService(InputMethodManager.class).showInputMethodPicker();
        });
        return line;
    }

    /** In landscape, Android would cover the app with a text field of the keyboard's own. */
    @Override
    public boolean onEvaluateFullscreenMode() {
        return false;
    }
}
