package com.opendex.phone;

import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.util.Log;
import androidx.annotation.NonNull;
import com.facebook.react.bridge.LifecycleEventListener;
import com.facebook.react.bridge.ReactApplicationContext;
import com.opendex.phone.link.LinkCore;
import com.opendex.phone.pad.PadInput;
import com.opendex.phone.spec.NativeOpenDexSpec;
import com.opendex.phone.system.WindowModes;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The door between JavaScript and the native side: each method makes one call. The connection lives longer than this
 * object, which dies whenever JavaScript is loaded anew.
 */
final class OpenDexModule extends NativeOpenDexSpec implements LifecycleEventListener, LinkCore.Listener {
    private static final String TAG = "OpenDeX";

    /** What a screen may send. Clicks, gestures and the volume under a finger come from the native side alone. */
    private static final Set<String> SENDS = Set.of(
        "surface", "key", "win.list", "view.resize", "view.set", "view.close", "strip", "devret.list", "prefs");

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final WindowModes modes = new WindowModes();
    private final LinkCore link;

    OpenDexModule(ReactApplicationContext context) {
        super(context);
        link = LinkCore.get(context);
    }

    @Override
    public void initialize() {
        super.initialize();
        getReactApplicationContext().addLifecycleEventListener(this);
        link.addListener(this);
    }

    @Override
    public void invalidate() {
        link.removeListener(this);
        getReactApplicationContext().removeLifecycleEventListener(this);
        super.invalidate();
    }

    // --- from JavaScript ---

    /** {@code {link, state, motion, screen, app}}. Blocks JavaScript, so it only copies what is in memory. */
    @NonNull
    @Override
    public String snapshot() {
        DisplayMetrics metrics = getReactApplicationContext().getResources().getDisplayMetrics();
        try {
            return link.snapshot()
                .put("screen", new JSONObject()
                    .put("xdpi", PadInput.dpi(metrics.xdpi, metrics.densityDpi))
                    .put("ydpi", PadInput.dpi(metrics.ydpi, metrics.densityDpi)))
                .put("app", new JSONObject()
                    .put("version", link.version()).put("sdk", Build.VERSION.SDK_INT).put("brand", Build.BRAND))
                .toString();
        } catch (JSONException impossible) {   // constant names, finite numbers
            throw new IllegalStateException(impossible);
        }
    }

    @Override
    public void send(String type, String json) {
        if (!SENDS.contains(type)) {
            Log.w(TAG, "a screen may not send this message");
            return;
        }
        try {
            link.send(new JSONObject(json).put("t", type));
        } catch (JSONException broken) {
            Log.w(TAG, "a screen sent text that is no JSON");
        }
    }

    @Override
    public void setMode(String json) {
        ui.post(() -> {
            try {
                modes.apply(json, getReactApplicationContext().getCurrentActivity());
            } catch (JSONException broken) {
                Log.w(TAG, "a screen asked for a mode that is no JSON");
            }
        });
    }

    // --- from the connection, on its thread ---

    @Override
    public void onLink(String json) {
        emitOnLink(json);
    }

    @Override
    public void onMessage(String json) {
        emitOnMessage(json);
    }

    // --- from the activity ---

    @Override
    public void onHostResume() {
        // A new activity knows nothing of the old one's window.
        modes.show(getReactApplicationContext().getCurrentActivity());
        link.setForeground(true);
    }

    @Override
    public void onHostPause() {
        link.setForeground(false);
    }

    @Override
    public void onHostDestroy() {}
}
