package com.opendex.tools;

import android.content.Context;
import android.content.pm.ChangedPackages;
import android.os.Handler;
import android.os.HandlerThread;

/**
 * "Tell me when it changes" for the installed packages: the PC used to start a JVM on the phone every five minutes to list every app.
 *
 * PackageManager counts its own changes: `getChangedPackages(seq)` answers null while nothing was installed, removed or updated since
 * `seq` — one cheap binder call every 10 s (only while a PC is connected), no listener needed, on a thread of our own (never the main
 * looper: the accept loop occupies it and never runs it — Clipboard had that bug first).
 *
 * What does NOT work for this process — measured on a real phone (Android 17, HyperOS), recorded so nobody tries it again: it is started
 * by the shell with app_process, so the system knows no application record of it. A BROADCAST RECEIVER registered from here is silently
 * dropped (the sticky battery intent comes back null and the receiver is never listed); settings OBSERVERS are never listed and never
 * called; a ConnectivityManager NetworkCallback is never called, not even for the network that is already up. Binder listeners of the
 * other services do work (TaskStackListener, the clipboard, thermal and notification listeners). The daemon's own 1.2-second tick
 * therefore stays as it was; it costs about 0.2 % of one core.
 */
final class ChangeWatch {

    private ChangeWatch() {}

    static volatile boolean packagesCovered;

    private static final long PACKAGE_CHECK_MS = 10_000;

    private static Handler handler;
    private static boolean started;
    private static int packageSequence = -1;

    /** Registers every notice it can. Safe to call twice; never throws. */
    static synchronized void start() {
        if (started) return;
        started = true;
        try {
            HandlerThread thread = new HandlerThread("OpenDex-Watch");
            thread.setDaemon(true);
            thread.start();
            handler = new Handler(thread.getLooper());
            ShellContext ctx = ShellContext.get();
            if (ctx == null) {
                Log.warn("ChangeWatch", "no system context — the daemon's own timer stays the source");
                return;
            }
            packagesCovered = watchPackages(ctx);
            Log.info("ChangeWatch", "notices: packages=" + packagesCovered);
        } catch (Throwable t) {
            Log.warn("ChangeWatch", "not started: " + Json.reason(t));
        }
    }

    // ------------------------------------------------------------------ installed packages

    /**
     * PackageManager counts its changes: {@code getChangedPackages(seq)} answers null while nothing was installed, removed or updated
     * since `seq`. One binder call every PACKAGE_CHECK_MS (only while a client is connected) replaces the PC's JVM start for the whole
     * app list every five minutes, and a change reaches it within seconds instead of at the next round.
     */
    private static boolean watchPackages(final Context ctx) {
        try {
            ChangedPackages baseline = ctx.getPackageManager().getChangedPackages(0);
            packageSequence = baseline == null ? 0 : baseline.getSequenceNumber();
            handler.postDelayed(new Runnable() {
                @Override
                public void run() {
                    try {
                        if (!OpenDexDaemon.hasClients()) return;
                        ChangedPackages changed = ctx.getPackageManager().getChangedPackages(packageSequence);
                        if (changed != null) {
                            packageSequence = changed.getSequenceNumber();
                            Log.info("ChangeWatch", "packages changed: " + changed.getPackageNames());
                            OpenDexDaemon.broadcastEvent(Json.obj("type", "packages_changed", "packages",
                                    new org.json.JSONArray(changed.getPackageNames())));
                        }
                    } catch (Throwable t) {
                        Log.warn("ChangeWatch", "package check failed: " + Json.reason(t));
                    } finally {
                        handler.postDelayed(this, PACKAGE_CHECK_MS);
                    }
                }
            }, PACKAGE_CHECK_MS);
            return true;
        } catch (Throwable t) {
            Log.warn("ChangeWatch", "package counter refused: " + Json.reason(t));
            return false;
        }
    }
}
