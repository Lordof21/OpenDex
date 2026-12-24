package com.opendex.tools;

import android.app.KeyguardManager;
import android.content.Context;
import android.os.Build;
import android.os.IBinder;

import com.android.internal.policy.IKeyguardLockedStateListener;

import java.util.concurrent.Executor;

/**
 * The phone's own lock screen. Once it was up, HyperOS asks again for every app behind its app lock (daemon/AppLock), so the PC has to
 * say why such a window stands still.
 *
 * {@code IWindowManager.addKeyguardLockedStateListener} (API 33; SUBSCRIBE_TO_KEYGUARD_LOCKED_STATE is granted to shell) calls back
 * on every lock and unlock; the state travels as {@code phone_locked} in {@code states_update}. Not through KeyguardManager's public
 * wrapper: on Android 16+ it needs a regular app process ("ApplicationSharedMemory not initialized", HyperOS 2026-12-23). On an
 * older phone, or if the registration is refused, the daemon's own tick (~5 s) finds the change.
 */
public final class LockEvents {

    private static IKeyguardLockedStateListener listener;   // held: the system keeps only the binder

    private LockEvents() {}

    private static KeyguardManager manager() {
        Context ctx = SystemContext.get();
        return ctx != null ? (KeyguardManager) ctx.getSystemService(Context.KEYGUARD_SERVICE) : null;
    }

    static synchronized void start(Executor executor) {
        if (listener != null || Build.VERSION.SDK_INT < 33) return;
        try {
            IBinder binder = (IBinder) Class.forName("android.os.ServiceManager").getMethod("getService", String.class)
                    .invoke(null, Context.WINDOW_SERVICE);
            Object wm = Class.forName("android.view.IWindowManager$Stub").getMethod("asInterface", IBinder.class).invoke(null, binder);
            IKeyguardLockedStateListener l = new IKeyguardLockedStateListener.Stub() {
                @Override
                public void onKeyguardLockedStateChanged(boolean locked) {
                    Log.info("LockEvents", "phone " + (locked ? "locked" : "unlocked"));
                    executor.execute(OpenDexDaemon::pushStatesIfChanged);   // off the binder thread
                }
            };
            Class.forName("android.view.IWindowManager")
                    .getMethod("addKeyguardLockedStateListener", IKeyguardLockedStateListener.class).invoke(wm, l);
            listener = l;
            Log.info("LockEvents", "keyguard listener registered (push mode)");
        } catch (Throwable t) {
            Log.warn("LockEvents", "keyguard listener unavailable, the tick stays: " + Json.reason(t));
        }
    }

    /** Is the lock screen up? null: unknown (never reported as "unlocked" or "locked"). */
    public static Boolean locked() {
        try {
            KeyguardManager km = manager();
            return km != null ? km.isKeyguardLocked() : null;
        } catch (Throwable t) {
            return null;
        }
    }
}
