package com.opendex.tools.daemon;

import android.content.Context;
import android.os.IBinder;
import android.os.PowerManager;
import org.json.JSONObject;
import com.opendex.tools.Binders;
import com.opendex.tools.Json;
import com.opendex.tools.Log;

import org.json.JSONObject;
import java.io.File;
import java.util.*;
import java.util.concurrent.*;

import static com.opendex.tools.daemon.DaemonState.*;
import static com.opendex.tools.daemon.Reflect.*;
import static com.opendex.tools.daemon.Exec.*;
import static com.opendex.tools.daemon.MediaArtwork.*;
import static com.opendex.tools.daemon.MediaSessions.*;
import static com.opendex.tools.daemon.TaskLookup.*;
import static com.opendex.tools.daemon.TaskWindowing.*;
import static com.opendex.tools.daemon.DisplayControl.*;
import static com.opendex.tools.daemon.HardwareControl.*;

/** Display power (with the fail-safe that lights a panel we blanked), forced density and the power state. */
public final class DisplayControl {

    private DisplayControl() {}

    /** A panel WE blanked is lit again this long after the last control client left. Long
     * enough that a transport switch (USB ↔ Wi-Fi) or a backend restart does not flash the phone. */
    public static final long RESTORE_SCREEN_AFTER_MS = 30_000;
    /** Survives a SIGKILL / crash of this process: the NEXT daemon start finds it and lights the panel. */
    public static final File SCREEN_BLANKED_MARKER = new File("/data/local/tmp/opendex-screen-blanked");

    // Screen fail-safe state — guarded by SCREEN_LOCK. True ONLY while the panel is blanked by one of OUR raw paths
    // (PanelPower / IDisplayManager.requestDisplayPower): PowerManager still believes the device is
    // awake, so nothing in Android would ever light it again, and the phone looks dead. A real sleep through
    // KEYCODE_SLEEP is NOT tracked — PowerManager owns it and the power button undoes it.
    public static final Object SCREEN_LOCK = new Object();
    public static boolean screenOffByUs = false;
    public static ScheduledFuture<?> pendingScreenRestore;

    // ---- screen power fail-safe -------------------------------------------------------------

    public static void scheduleScreenRestore() {
        synchronized (SCREEN_LOCK) {
            cancelScreenRestoreLocked();
            if (!screenOffByUs) return;
            try {
                pendingScreenRestore = scheduler.schedule(() -> {
                    if (clients.isEmpty()) restoreScreenIfOurs("no control client for 30 s");
                }, RESTORE_SCREEN_AFTER_MS, TimeUnit.MILLISECONDS);
            } catch (RejectedExecutionException ignored) {
                // shutting down — the shutdown hook restores the panel
            }
        }
    }

    public static void cancelScreenRestore() {
        synchronized (SCREEN_LOCK) {
            cancelScreenRestoreLocked();
        }
    }

    public static void cancelScreenRestoreLocked() {
        if (pendingScreenRestore != null) {
            pendingScreenRestore.cancel(false);
            pendingScreenRestore = null;
        }
    }

    /**
     * Lights the panel again, but ONLY if we blanked it. If PowerManager went to sleep meanwhile (the user pressed
     * the power button), Android owns the panel again: the flag is dropped and nothing is woken.
     */
    public static void restoreScreenIfOurs(String reason) {
        synchronized (SCREEN_LOCK) {
            if (!screenOffByUs) return;
            if (!isInteractive()) {
                Log.info("Daemon", "Screen fail-safe (" + reason + "): device went to sleep meanwhile, nothing to restore");
                markScreenBlanked(false);
                return;
            }
            Log.info("Daemon", "Screen fail-safe: restoring the panel (" + reason + ")");
            setDisplayPower(0, true);
        }
    }

    /** PowerManager's view; true when unknown (a panel we blanked must never stay dark by mistake). */
    public static boolean isInteractive() {
        try {
            Context ctx = getSystemContext();
            PowerManager pm = ctx != null ? (PowerManager) ctx.getSystemService(Context.POWER_SERVICE) : null;
            return pm == null || pm.isInteractive();
        } catch (Throwable t) {
            return true;
        }
    }

    public static void markScreenBlanked(boolean blanked) {
        screenOffByUs = blanked;
        try {
            if (blanked) {
                if (!SCREEN_BLANKED_MARKER.exists()) SCREEN_BLANKED_MARKER.createNewFile();
            } else if (SCREEN_BLANKED_MARKER.exists() && !SCREEN_BLANKED_MARKER.delete()) {
                Log.warn("Daemon", "could not delete " + SCREEN_BLANKED_MARKER);
            }
        } catch (Throwable t) {
            Log.warn("Daemon", "screen marker: " + t.getMessage());
        }
    }

    public static boolean isScreenBlankedByUs() {
        synchronized (SCREEN_LOCK) {
            return screenOffByUs;
        }
    }

    /** A previous daemon blanked the panel and died without restoring it (SIGKILL, crash): light it now. */
    public static void restoreScreenLeftBlankedByPreviousRun() {
        if (!SCREEN_BLANKED_MARKER.exists()) return;
        synchronized (SCREEN_LOCK) {
            screenOffByUs = true;
        }
        restoreScreenIfOurs("left blanked by a previous daemon");
    }

    /** The panel alone first, then the whole display, then the phone's own sleep (which locks it): see applyDisplayPower. */
    public static boolean setDisplayPower(int displayId, boolean on) {
        synchronized (SCREEN_LOCK) {
            cancelScreenRestoreLocked();
            String path = applyDisplayPower(displayId, on);
            // Only the raw paths are invisible to PowerManager (see screenOffByUs). Tracked for the physical panel only.
            if (displayId == 0) markScreenBlanked(!on && !"keyevent".equals(path));
            return true;
        }
    }

    /**
     * Returns the path that applied the state: "panel", "display_manager" or "keyevent".
     * requestDisplayPower (Android 15+) turns the display itself off: a mirror of the phone's screen freezes on its last picture
     * (scrcpy #5530, NectarLink #683). So it only comes after the panel, and its answer counts, not just that it did not throw.
     */
    public static String applyDisplayPower(int displayId, boolean on) {
        boolean panel = displayId == 0 && PanelPower.set(on);
        if (panel && !on) {
            displayOffByUs = false;
            return "panel";
        }
        // Lit again by the way it was darkened; after a restart nobody knows which one that was, so by both.
        if (!panel || displayOffByUs) {
            boolean display = requestDisplayPower(displayId, on);
            if (display) displayOffByUs = !on;
            if (display && !on) return "display_manager";
            panel |= display;
        }
        // KEYCODE_POWER (26) is a TOGGLE: with the panel already dark it would turn it ON. WAKEUP (224) and
        // SLEEP (223) are absolute, so a repeated command can never flip the state.
        execCommand(on ? "input keyevent 224" : "input keyevent 223");
        return panel ? "panel" : "keyevent";
    }

    private static boolean displayOffByUs = true;       // unknown at the start: the first "on" also lights the display

    private static boolean requestDisplayPower(int displayId, boolean on) {
        Object dm = Binders.service("display", "android.hardware.display.IDisplayManager$Stub");
        Object done = invokeReturn(dm, "requestDisplayPower", new Class[]{int.class, int.class}, displayId, on ? 2 : 1);
        if (done == null) done = invokeReturn(dm, "requestDisplayPower", new Class[]{int.class, boolean.class}, displayId, on);     // Android 15
        return Boolean.TRUE.equals(done);
    }

    public static boolean setDisplayDensity(int displayId, int density) {
        Object wm = Binders.service("window", "android.view.IWindowManager$Stub");
        if (wm != null) {
            // -2 = UserHandle.USER_CURRENT
            if (invokeVoid(wm, "setForcedDisplayDensityForUser", new Class[]{int.class, int.class, int.class}, displayId, density, -2)) {
                return true;
            }
        }
        return execCommandOk("wm density " + density + " -d " + displayId);
    }

    /**
     * "Somebody is using the phone": its screen timeout starts again. Nothing is written into the phone's settings, a sleeping phone
     * is not woken, and it ends by itself when the calls stop, whatever ended them. (The shell holds USER_ACTIVITY.)
     */
    public static JSONObject keepAwake() {
        try {
            Object power = Binders.service("power", "android.os.IPowerManager$Stub");
            if (power == null) return Json.obj("type", "keep_awake_result", "ok", false, "error", "power_manager_unavailable");
            long now = android.os.SystemClock.uptimeMillis();
            if (android.os.Build.VERSION.SDK_INT >= 31) {
                power.getClass().getMethod("userActivity", int.class, long.class, int.class, int.class).invoke(power, 0, now, 0, 0);
            } else {
                power.getClass().getMethod("userActivity", long.class, int.class, int.class).invoke(power, now, 0, 0);
            }
            return Json.obj("type", "keep_awake_result", "ok", true);
        } catch (Throwable t) {
            return Json.error("keep_awake_result", t);
        }
    }

    /**
     * power_get: what `dumpsys power` was read for — {interactive, wakefulness: awake|asleep, display_state:
     * on|off|doze|doze_suspend|vr|on_suspend} of the built-in display. A panel WE blanked raw stays invisible here,
     * exactly as it was to `dumpsys power` (the greeting's screen_blanked covers that).
     */
    public static JSONObject powerStateJson() {
        try {
            Context ctx = getSystemContext();
            PowerManager pm = ctx != null ? (PowerManager) ctx.getSystemService(Context.POWER_SERVICE) : null;
            if (pm == null) return Json.obj("type", "power_state", "ok", false, "error", "power_manager_unavailable");
            boolean interactive = pm.isInteractive();
            JSONObject res = Json.obj("type", "power_state", "ok", true, "interactive", interactive,
                    "wakefulness", interactive ? "awake" : "asleep");
            android.hardware.display.DisplayManager dm =
                    (android.hardware.display.DisplayManager) ctx.getSystemService(Context.DISPLAY_SERVICE);
            android.view.Display d = dm != null ? dm.getDisplay(0) : null;
            if (d != null) {
                String[] names = {null, "off", "on", "doze", "doze_suspend", "vr", "on_suspend"};
                int state = d.getState();
                if (state > 0 && state < names.length) Json.put(res, "display_state", names[state]);
            }
            return res;
        } catch (Throwable t) {
            return Json.error("power_state", t);
        }
    }
}
