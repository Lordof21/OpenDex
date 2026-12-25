package com.opendex.phone.system;

import android.app.Activity;
import android.view.Window;
import android.view.WindowManager.LayoutParams;
import androidx.annotation.Nullable;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * How the app's window behaves on the current tab. The wish outlives the activity: after a rebuild {@link #show} brings
 * it back. UI thread only; no activity is kept.
 */
public final class WindowModes {
    private boolean immersive;
    private boolean awake;

    /** {@code {"immersive": bool, "awake": bool}}; a field that is missing keeps its value. */
    public void apply(String json, @Nullable Activity activity) throws JSONException {
        JSONObject wish = new JSONObject(json);
        immersive = wish.optBoolean("immersive", immersive);
        awake = wish.optBoolean("awake", awake);
        show(activity);
    }

    public void show(@Nullable Activity activity) {
        if (activity == null || activity.isFinishing()) return;
        Window window = activity.getWindow();
        if (awake) window.addFlags(LayoutParams.FLAG_KEEP_SCREEN_ON);
        else window.clearFlags(LayoutParams.FLAG_KEEP_SCREEN_ON);

        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        if (immersive) bars.hide(WindowInsetsCompat.Type.systemBars());
        else bars.show(WindowInsetsCompat.Type.systemBars());
    }
}
