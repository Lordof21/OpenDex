package com.opendex.phone.system;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.net.wifi.WifiManager;
import android.net.wifi.WifiManager.WifiLock;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.OrientationEventListener;
import android.view.ViewTreeObserver.OnGlobalLayoutListener;
import android.view.Window;
import android.view.WindowManager.LayoutParams;
import androidx.annotation.Nullable;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * How the app's window behaves on the current screen: bars, light, direction, the lock screen, and a Wi-Fi that does
 * not doze between two packets. The wish outlives the activity, which is held only while it is in front. UI thread
 * only.
 */
public final class WindowModes {
    /** After the last touch: the light goes down, and later the screen may go off. */
    private static final long DIM_MS = 5_000;
    private static final long REST_MS = 10 * 60_000;
    /** 0 switches the light off on some phones. */
    private static final float DIMMEST = 0.01f;
    /** Bars that came back over a picture or the pad: long enough to use them, and then they go again. */
    private static final long BARS_MS = 2_500;
    private static final String OVER_LOCK = "over_lock";

    private final Context app;
    private final Consumer<Boolean> lockChanged;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Runnable look = this::look;
    private final Runnable hide = this::hideBars;
    private final OnGlobalLayoutListener laidOut = this::watchBars;
    private boolean isHiding;                  // `hide` is on its way
    private final WifiLock wifi;
    private final OrientationEventListener sensor;
    private final BroadcastReceiver unlock = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            tellLock();
        }
    };
    @Nullable private Activity activity;

    // What the screen wants
    private boolean immersive;
    private boolean back;                      // the system's back gesture works at once, though the bars are hidden
    private boolean awake;
    private boolean idle;
    private String orientation = "auto";

    // What has become of it
    private long touched;
    private boolean dimmed;
    private boolean rested;
    private volatile boolean locked;

    /** {@code lockChanged} hears whether the app lies over the phone's lock screen, each time it comes to the front. */
    public WindowModes(Context context, Consumer<Boolean> lockChanged) {
        app = context.getApplicationContext();
        this.lockChanged = lockChanged;
        wifi = app.getSystemService(WifiManager.class)
            .createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "opendex:link");
        wifi.setReferenceCounted(false);
        sensor = new OrientationEventListener(app) {
            @Override
            public void onOrientationChanged(int degrees) {
                if (Tilt.isHeld(orientation, degrees) && turnsByItself()) {
                    orientation = "auto";
                    turn();
                }
            }
        };
    }

    /** Whether the app may be used on a locked phone. Any thread; counts from the next time it comes to the front. */
    public static void allowOverLock(Context context, boolean on) {
        stored(context).edit().putBoolean(OVER_LOCK, on).apply();
    }

    private static SharedPreferences stored(Context context) {
        return context.getSharedPreferences("opendex.window", Context.MODE_PRIVATE);
    }

    /** Any thread. */
    public boolean isLocked() {
        return locked;
    }

    /**
     * {@code {"immersive": bool, "awake": bool, "idle": bool, "back": bool, "orientation": "auto" | "landscape" |
     * "portrait"}}; a field that is missing keeps its value.
     */
    public void apply(String json) throws JSONException {
        JSONObject wish = new JSONObject(json);
        boolean hid = immersive;
        boolean led = back;
        String held = orientation;
        immersive = wish.optBoolean("immersive", immersive);
        back = wish.optBoolean("back", back);
        awake = wish.optBoolean("awake", awake);
        idle = wish.optBoolean("idle", idle);
        orientation = wish.optString("orientation", orientation);
        if (immersive != hid || back != led) hideBars();
        if (!orientation.equals(held)) turn();
        startOver();
    }

    // --- the activity ---

    public void resume(Activity front) {
        if (activity != null) pause();
        activity = front;
        wifi.acquire();
        front.setShowWhenLocked(stored(app).getBoolean(OVER_LOCK, false));
        app.registerReceiver(unlock, new IntentFilter(Intent.ACTION_USER_PRESENT));
        front.getWindow().getDecorView().getViewTreeObserver().addOnGlobalLayoutListener(laidOut);
        tellLock();
        hideBars();
        turn();
        startOver();
    }

    public void pause() {
        if (activity == null) return;
        activity.getWindow().getDecorView().getViewTreeObserver().removeOnGlobalLayoutListener(laidOut);
        activity = null;
        wifi.release();
        app.unregisterReceiver(unlock);
        sensor.disable();
        ui.removeCallbacks(look);
        ui.removeCallbacks(hide);
        isHiding = false;
    }

    private void tellLock() {
        locked = app.getSystemService(KeyguardManager.class).isKeyguardLocked();
        lockChanged.accept(locked);
    }

    // --- light ---

    /** Every movement of every finger comes by, so it only remembers when; {@link #look} does the rest. */
    public void touched() {
        touched = SystemClock.uptimeMillis();
        if (dimmed || rested) look();
    }

    private void startOver() {
        touched = SystemClock.uptimeMillis();
        look();
    }

    private void look() {
        ui.removeCallbacks(look);
        if (activity == null) return;
        long quiet = SystemClock.uptimeMillis() - touched;
        dimmed = idle && quiet >= DIM_MS;
        rested = quiet >= REST_MS;
        light(activity.getWindow());
        if (!rested) ui.postDelayed(look, (idle && !dimmed ? DIM_MS : REST_MS) - quiet);
    }

    private void light(Window window) {
        if (awake && !rested) window.addFlags(LayoutParams.FLAG_KEEP_SCREEN_ON);
        else window.clearFlags(LayoutParams.FLAG_KEEP_SCREEN_ON);
        LayoutParams attributes = window.getAttributes();
        float brightness = dimmed ? DIMMEST : LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
        if (attributes.screenBrightness == brightness) return;
        attributes.screenBrightness = brightness;
        window.setAttributes(attributes);
    }

    // --- bars and direction ---

    /**
     * With {@link #back} a swipe from the top, a turned phone or a notice brings the bars back for good, and they take their
     * place from the picture. While the keyboard is open the lower one belongs to it.
     */
    private void watchBars() {
        if (activity == null || !immersive || isHiding) return;
        WindowInsetsCompat now = ViewCompat.getRootWindowInsets(activity.getWindow().getDecorView());
        if (now == null || now.isVisible(WindowInsetsCompat.Type.ime())) return;
        if (!now.isVisible(WindowInsetsCompat.Type.statusBars()) && !now.isVisible(WindowInsetsCompat.Type.navigationBars())) return;
        isHiding = true;
        ui.postDelayed(hide, BARS_MS);
    }

    private void hideBars() {
        ui.removeCallbacks(hide);
        isHiding = false;
        if (activity == null) return;
        Window window = activity.getWindow();
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
        // With the other one the first swipe from the side would only bring the bars back.
        bars.setSystemBarsBehavior(back ? WindowInsetsControllerCompat.BEHAVIOR_DEFAULT
            : WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        if (immersive) bars.hide(WindowInsetsCompat.Type.systemBars());
        else bars.show(WindowInsetsCompat.Type.systemBars());
    }

    private void turn() {
        if (activity == null) return;
        activity.setRequestedOrientation(switch (orientation) {
            case "landscape" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
            case "portrait" -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
            default -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
        });
        if (orientation.equals("auto")) sensor.disable();
        else sensor.enable();
    }

    /** A phone whose own rotation is off would fall back upright at once, so there the choice stays. */
    private boolean turnsByItself() {
        return Settings.System.getInt(app.getContentResolver(), Settings.System.ACCELEROMETER_ROTATION, 0) == 1;
    }
}
