package com.opendex.phone.pad;

import android.content.Context;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import androidx.annotation.Nullable;

/** The words that the phone says with its motor. They are the panel's own effects, so they feel like the rest of it. */
public final class Haptics {
    private static final long APART_MS = 20;   // two events of one sample are one tick
    private static final long FEEL_APART_MS = 100;

    @Nullable private final Vibrator vibrator;
    private final VibrationEffect soft = VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK);
    private final VibrationEffect clear = VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK);
    private long last;
    private long felt;

    public Haptics(Context context) {
        Vibrator found = context.getSystemService(Vibrator.class);
        vibrator = found != null && found.hasVibrator() ? found : null;
    }

    /** {@code light} and {@code tick} are soft, {@code start} is clear. */
    public void play(String kind) {
        long now = SystemClock.uptimeMillis();
        if (vibrator == null || now - last < APART_MS) return;
        last = now;
        vibrator.vibrate(kind.equals("start") ? clear : soft);
    }

    /** Something on the PC's desktop: a window that snaps is clear, a place to drop and the end of a slider are soft. */
    public void feel(String kind) {
        long now = SystemClock.uptimeMillis();
        if (now - felt < FEEL_APART_MS) return;
        felt = now;
        play(kind.equals("snap") ? "start" : "light");
    }
}
