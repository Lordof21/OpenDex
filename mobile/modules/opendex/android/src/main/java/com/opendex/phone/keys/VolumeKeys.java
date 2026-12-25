package com.opendex.phone.keys;

import android.app.Activity;
import android.content.Context;
import android.media.AudioManager;
import android.os.SystemClock;
import android.view.KeyEvent;
import android.view.Window;
import androidx.annotation.Nullable;
import com.opendex.phone.link.LinkCore;
import com.opendex.phone.link.Wire;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The phone's volume keys, which turn the PC up and down while the app is in front. In a call, without a line or
 * without a known level they stay the phone's own. UI thread only.
 */
public final class VolumeKeys {
    private static final int STEP = 2;
    /** A level that comes from the PC right after a press was on its way before it. */
    private static final long OWN_MS = 500;

    private static int count;

    private final LinkCore link;
    private final AudioManager audio;
    private final Consumer<String> changed;
    @Nullable private Window window;
    @Nullable private Window.Callback before;
    @Nullable private Window.Callback ours;

    private String source = "";
    private int level;
    private long pressed = -OWN_MS;

    /** {@code changed} gets {@code {src, level}} for the display on the screen. */
    public VolumeKeys(Context context, LinkCore link, Consumer<String> changed) {
        this.link = link;
        this.changed = changed;
        audio = context.getSystemService(AudioManager.class);
    }

    // --- the window ---

    /** Looks at the keys of this activity's window before the activity does. Everything else goes on as before. */
    public void attach(@Nullable Activity activity) {
        if (activity == null || window == activity.getWindow()) return;
        detach();
        Window found = activity.getWindow();
        Window.Callback next = found.getCallback();
        window = found;
        before = next;
        ours = (Window.Callback) Proxy.newProxyInstance(
            Window.Callback.class.getClassLoader(), new Class<?>[] {Window.Callback.class}, (proxy, method, args) -> {
                if (method.getName().equals("dispatchKeyEvent") && onKey((KeyEvent) args[0])) return true;
                try {
                    return method.invoke(next, args);
                } catch (InvocationTargetException inside) {
                    throw inside.getCause();
                }
            });
        found.setCallback(ours);
    }

    public void detach() {
        // Someone may have wrapped it once more. Then our wrapper stays and passes everything on.
        if (window != null && window.getCallback() == ours) window.setCallback(before);
        window = null;
        before = ours = null;
    }

    // --- what they turn ---

    /** {@code {src, level}}, or an empty text for none. */
    public void setTarget(String json) throws JSONException {
        if (json.isEmpty()) {
            source = "";
            return;
        }
        JSONObject target = new JSONObject(json);
        String wanted = target.getString("src");
        boolean isOurs = wanted.equals(source) && SystemClock.uptimeMillis() - pressed < OWN_MS;
        source = wanted;
        if (!isOurs) level = target.getInt("level");
    }

    private boolean onKey(KeyEvent event) {
        int way = switch (event.getKeyCode()) {
            case KeyEvent.KEYCODE_VOLUME_UP -> STEP;
            case KeyEvent.KEYCODE_VOLUME_DOWN -> -STEP;
            default -> 0;
        };
        if (way == 0 || source.isEmpty() || !link.isConnected() || audio.getMode() != AudioManager.MODE_NORMAL) {
            return false;
        }
        // While it is held Android repeats the press about twenty times a second, which is as often as we may send.
        boolean isDown = event.getAction() == KeyEvent.ACTION_DOWN;
        if (isDown) level = Math.max(0, Math.min(100, level + way));
        pressed = SystemClock.uptimeMillis();
        link.send(message(source, level, !isDown));
        changed.accept(Wire.message("volume", "src", source, "level", level).toString());
        return true;
    }

    /** One count for the whole app: the PC drops what is older than the last one. */
    public static JSONObject message(String source, int level, boolean isFinal) {
        return Wire.message("volume", "src", source, "level", level, "final", isFinal, "n", ++count);
    }
}
