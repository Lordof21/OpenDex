package com.opendex.phone.keys;

import android.content.Context;
import android.media.AudioManager;
import android.os.SystemClock;
import android.view.KeyEvent;
import com.opendex.phone.link.LinkCore;
import com.opendex.phone.link.Wire;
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

    private String source = "";
    private int level;
    private long pressed = -OWN_MS;

    /** {@code changed} gets {@code {src, level}} for the display on the screen. */
    public VolumeKeys(Context context, LinkCore link, Consumer<String> changed) {
        this.link = link;
        this.changed = changed;
        audio = context.getSystemService(AudioManager.class);
    }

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

    /** Whether the key is ours; otherwise the phone does with it what it always does. */
    public boolean onKey(KeyEvent event) {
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
