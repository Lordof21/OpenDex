package com.opendex.tools.daemon;

import android.os.Build;
import android.os.IBinder;

import com.opendex.tools.Log;

import java.io.File;
import java.lang.reflect.Method;

/**
 * The phone's panels dark or lit, with the display behind them left running: a picture of that display keeps moving, windows keep drawing.
 * (IDisplayManager.requestDisplayPower turns the display itself off, and its picture stops on the last frame.)
 *
 * Up to Android 13 SurfaceControl hands out the panels' tokens; from 14 on only system_server's own DisplayControl does.
 */
final class PanelPower {
    private static final int OFF = 0, NORMAL = 2;       // SurfaceControl.POWER_MODE_*
    /** Exists only during the call: found at a start, the call has ended the process before, and is not made again on this phone. */
    private static final File TRYING = new File("/data/local/tmp/opendex-panel-power-trying");

    private static Boolean usable;
    private static Class<?> tokens;

    private PanelPower() {}

    /** False when this phone has no such way, or refused. */
    static synchronized boolean set(boolean on) {
        if (usable == null) usable = !TRYING.exists();
        if (!usable) return false;
        try {
            TRYING.createNewFile();
        } catch (Exception e) {
            Log.warn("Daemon", "panel marker: " + e.getMessage());
        }
        try {
            if (tokens == null) tokens = tokenSource();
            long[] ids = (long[]) tokens.getMethod("getPhysicalDisplayIds").invoke(null);
            if (ids == null || ids.length == 0) return false;
            Method token = tokens.getMethod("getPhysicalDisplayToken", long.class);
            Method power = Class.forName("android.view.SurfaceControl").getMethod("setDisplayPowerMode", IBinder.class, int.class);
            // Honor's Android 14 wakes the phone again when the second panel is set as well (scrcpy #4823, #4943).
            int count = Build.VERSION.SDK_INT == 34 && "honor".equalsIgnoreCase(Build.BRAND) ? 1 : ids.length;
            boolean any = false;
            for (int i = 0; i < count; i++) {
                IBinder panel = (IBinder) token.invoke(null, ids[i]);
                if (panel == null) continue;
                power.invoke(null, panel, on ? NORMAL : OFF);
                any = true;
            }
            return any;
        } catch (Throwable t) {
            Throwable why = t.getCause() != null ? t.getCause() : t;
            Log.warn("Daemon", "panel power: " + why);
            return false;
        } finally {
            TRYING.delete();
        }
    }

    private static Class<?> tokenSource() throws Exception {
        Class<?> surface = Class.forName("android.view.SurfaceControl");
        try {
            surface.getMethod("getPhysicalDisplayIds");
            return surface;
        } catch (NoSuchMethodException android14) {
            ClassLoader server = (ClassLoader) Class.forName("com.android.internal.os.ClassLoaderFactory")
                    .getDeclaredMethod("createClassLoader", String.class, String.class, String.class, ClassLoader.class, int.class, boolean.class, String.class)
                    .invoke(null, System.getenv("SYSTEMSERVERCLASSPATH"), null, null, ClassLoader.getSystemClassLoader(), 0, true, null);
            Class<?> control = server.loadClass("com.android.server.display.DisplayControl");
            try {
                Method load = Runtime.class.getDeclaredMethod("loadLibrary0", Class.class, String.class);
                load.setAccessible(true);
                load.invoke(Runtime.getRuntime(), control, "android_servers");
            } catch (Throwable t) {
                Log.warn("Daemon", "android_servers: " + t);      // without it the calls below fail, and the next way is taken
            }
            return control;
        }
    }
}
