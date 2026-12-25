package com.opendex.phone.keys;

import android.annotation.SuppressLint;
import android.content.Context;
import android.text.Editable;
import android.text.InputType;
import android.view.KeyEvent;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputConnectionWrapper;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import androidx.annotation.Nullable;
import com.opendex.phone.keys.TypingDiff.Diff;
import com.opendex.phone.link.Wire;
import com.opendex.phone.pad.PadInput;
import com.opendex.phone.system.ViewEvents;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;

/**
 * The unseen field that the phone's keyboard writes into. Whatever changes in it is typed on the PC, so suggestions and
 * corrections work as in any app. It holds what was typed since the PC's text cursor last moved: a key, a shortcut or a
 * click makes it begin anew, because a later correction must not reach back over one of them.
 */
@SuppressLint("AppCompatCustomView")   // nobody sees it, so it needs no look of its own
public final class KeyInputView extends EditText {
    private static final int LETTERS =
        InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_AUTO_CORRECT;
    private static final int PASSWORD = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE
        | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS;
    // On its side the phone would otherwise show a text field instead of the pad.
    private static final int OPTIONS = EditorInfo.IME_ACTION_NONE | EditorInfo.IME_FLAG_NO_ENTER_ACTION
        | EditorInfo.IME_FLAG_NO_EXTRACT_UI | EditorInfo.IME_FLAG_NO_FULLSCREEN;
    private static final int MOST_KEPT = 400;
    private static final int KEPT_THEN = 200;
    private static final int MOST_DELETED = 500;
    private static final int MOST_INSERTED = 1_000;
    private static final int PREVIEW = 60;

    private final PadInput.Out out;
    private final InputMethodManager keyboards;
    /** Null while the constructor of the class above runs, which already reports a change. */
    @Nullable private String sent;
    private boolean quiet;                    // our own changes are not typed
    private boolean clearing;
    private int count;

    private boolean active;
    private boolean password;
    private List<String> once = List.of();    // for the next key
    private List<String> locked = List.of();

    KeyInputView(Context context, PadInput.Out out) {
        super(context);
        this.out = out;
        keyboards = context.getSystemService(InputMethodManager.class);
        setSaveEnabled(false);
        setImportantForAutofill(IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        setFocusable(false);
        setInputType(LETTERS);
        setImeOptions(OPTIONS);
        sent = "";
    }

    // --- from the screen ---

    void setActive(boolean on) {
        if (active == on) return;
        active = on;
        // It can have the focus only meanwhile: else a keyboard on a cable would write into it unasked.
        setFocusable(on);
        setFocusableInTouchMode(on);
        clear();
        if (on) show();
        else keyboards.hideSoftInputFromWindow(getWindowToken(), 0);
    }

    void setPassword(boolean on) {
        if (password == on) return;
        password = on;
        setInputType(on ? PASSWORD : LETTERS);
        setImeOptions(on ? OPTIONS | EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING : OPTIONS);
        clear();
    }

    void setOnce(List<String> mods) {
        once = mods;
    }

    void setLocked(List<String> mods) {
        locked = mods;
    }

    /** Nothing is typed for it. The keyboard is told as well, or it would go on with the word that it remembers. */
    void clear() {
        clearing = false;
        if (length() == 0) return;
        change(getText().length(), true);
    }

    private void show() {
        requestFocus();
        keyboards.showSoftInput(this, 0);
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused && active) show();   // back from another app, or from a sheet that was still closing
    }

    // --- from the keyboard ---

    @Override
    protected void onTextChanged(CharSequence text, int start, int before, int added) {
        super.onTextChanged(text, start, before, added);
        String old = sent;
        if (old == null) return;
        String now = text.toString();
        sent = now;
        if (!quiet) {
            Diff diff = TypingDiff.diff(old, now);
            String key = once.isEmpty() && locked.isEmpty() ? null : keyOf(diff);
            if (key != null) press(key);
            else type(diff);
            if (now.length() > MOST_KEPT) post(this::letGo);
        }
        ViewEvents.emit(this, "topPreview", "text", preview(now));
    }

    @Override
    public boolean onKeyDown(int code, KeyEvent event) {
        boolean enter = code == KeyEvent.KEYCODE_ENTER || code == KeyEvent.KEYCODE_NUMPAD_ENTER;
        if (!enter && !(code == KeyEvent.KEYCODE_DEL && length() == 0)) return super.onKeyDown(code, event);
        press(enter ? "enter" : "backspace");
        return true;
    }

    @Nullable
    @Override
    public InputConnection onCreateInputConnection(EditorInfo info) {
        InputConnection field = super.onCreateInputConnection(info);
        return field == null ? null : new Keys(field);
    }

    /** What changes no text here is a key on the PC: Enter, and Backspace once this field is empty. */
    private final class Keys extends InputConnectionWrapper {
        Keys(InputConnection field) {
            super(field, false);
        }

        @Override
        public boolean commitText(CharSequence text, int cursor) {
            if (!"\n".contentEquals(text)) return super.commitText(text, cursor);
            press("enter");
            return true;
        }

        @Override
        public boolean performEditorAction(int action) {
            press("enter");
            return true;
        }

        @Override
        public boolean deleteSurroundingText(int before, int after) {
            return emptied(before) || super.deleteSurroundingText(before, after);
        }

        @Override
        public boolean deleteSurroundingTextInCodePoints(int before, int after) {
            return emptied(before) || super.deleteSurroundingTextInCodePoints(before, after);
        }

        private boolean emptied(int before) {
            if (before == 0 || length() > 0) return false;
            press("backspace");
            return true;
        }
    }

    // --- to the PC ---

    private void type(Diff diff) {
        int deleted = diff.deleted();
        for (; deleted > MOST_DELETED; deleted -= MOST_DELETED) type(MOST_DELETED, "");
        for (String piece : TypingDiff.chunk(diff.inserted(), MOST_INSERTED)) {
            type(deleted, piece);
            deleted = 0;
        }
        if (deleted > 0) type(deleted, "");
    }

    private void type(int deleted, String inserted) {
        out.send(Wire.message("text", "n", ++count, "del", deleted, "ins", inserted));
    }

    private void press(String key) {
        List<String> mods = new ArrayList<>(once);
        mods.addAll(locked);
        out.send(Wire.message("key", "key", key, "mods", new JSONArray(mods)));
        if (!once.isEmpty()) {
            once = List.of();   // at once: the next letter may come before the screen has heard of this one
            ViewEvents.emit(this, "topShortcut");
        }
        if (clearing) return;
        clearing = true;
        post(this::clear);   // not in the middle of a change
    }

    /** The one key that this change stands for, or null when it is more than a key. */
    @Nullable
    private static String keyOf(Diff diff) {
        String text = diff.inserted();
        if (diff.deleted() == 1 && text.isEmpty()) return "backspace";
        if (diff.deleted() > 0 || text.length() != 1) return null;
        char letter = text.charAt(0);
        if (letter == ' ') return "space";
        if (letter >= 'A' && letter <= 'Z') letter += 'a' - 'A';
        return letter >= 'a' && letter <= 'z' || letter >= '0' && letter <= '9' ? String.valueOf(letter) : null;
    }

    // --- what the field keeps ---

    private void letGo() {
        if (length() <= MOST_KEPT) return;
        int cut = 0;
        String text = getText().toString();
        while (cut < text.length() - KEPT_THEN) cut = TypingDiff.next(text, cut);
        change(cut, false);
    }

    private void change(int cut, boolean restart) {
        Editable text = getText();
        quiet = true;
        text.delete(0, cut);
        quiet = false;
        if (restart) keyboards.restartInput(this);
    }

    private String preview(String text) {
        int from = Math.max(0, text.length() - PREVIEW);
        if (from > 0 && Character.isLowSurrogate(text.charAt(from))) from++;
        return password ? "•".repeat(text.length() - from) : text.substring(from);
    }
}
