package android.view;

import android.os.IBinder;

import java.util.Map;
import java.util.TreeMap;

/** Test stand-in: Android 14 and later, where the panels' tokens are no longer handed out here. */
public class SurfaceControl {
    public static final Map<String, Integer> MODES = new TreeMap<>();

    public static void setDisplayPowerMode(IBinder token, int mode) {
        MODES.put(token.toString(), mode);
    }
}
