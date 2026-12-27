package com.opendex.tools;

import android.content.Context;

import com.opendex.tools.daemon.Exec;

import java.io.File;

/**
 * Keeps the phone app running while the PC's connection goes through it. Some phones (Xiaomi's "greezer") freeze every app that is
 * not on the screen when another one starts, also one with a service in front, and may forget it when they let the others go again
 * (measured on HyperOS: seven minutes, until the app was opened). The app then answers nobody, and the PC cannot help it either,
 * because this daemon is behind the very same line.
 *
 * <p>Two things against it. The app is put on Android's list of apps that battery saving leaves alone, which is what "No
 * restrictions" in the phone's settings does; it was not frozen once since, and it can also be called by the PC while no daemon runs.
 * And because another maker may see that differently, the daemon asks at the app's door every few seconds: it is not an app and is never
 * frozen, and Android lets a frozen app run so that it can answer.
 */
final class AppAwake {

    /** The PC takes the app for gone after seven seconds of silence (TUNNEL_LOST_MS). */
    private static final long EVERY_MS = 2500;
    private static final File PROC = new File("/proc");

    private static volatile boolean on;
    private static volatile boolean used;      // a backend that knows of the app is or was here

    private AppAwake() {}

    static void set(boolean wanted) {
        if (on != wanted) Log.info("AppAwake", wanted ? "the line goes through the app" : "off");
        on = wanted;
        used = true;
    }

    /** Android forgets it when the app is uninstalled. */
    private static boolean exempt() {
        Context context = ShellContext.get();
        if (context == null || !Companion.isInstalled(context)) return false;
        boolean done = Exec.execCommandOk("cmd deviceidle whitelist +" + Companion.APP);
        Log.info("AppAwake", done ? "battery saving leaves the app alone" : "battery saving was not told");
        return done;
    }

    /** A thread of its own: a door that does not answer must not hold up anything else. */
    static void start() {
        Thread thread = new Thread(AppAwake::run, "OpenDex-AppAwake");
        thread.setDaemon(true);
        thread.start();
    }

    private static void run() {
        int pid = 0;
        long build = 0;
        boolean exempt = false;
        while (true) {
            try {
                Thread.sleep(EVERY_MS);
                if (used && !exempt) exempt = exempt();
                if (!on) continue;
                Context context = ShellContext.get();
                if (context == null) continue;
                int before = pid;
                pid = ProcProbe.pidOf(PROC, Companion.APP, pid);
                if (pid == 0 || pid != before) {
                    long now = Companion.installedAt(context);
                    // An update ends the app, and some phones do not let it begin again by itself. One that the user has ended stays so.
                    if (pid == 0 && build != 0 && now != 0 && now != build) {
                        Log.info("AppAwake", "started anew after its update: " + Companion.wake());
                    }
                    build = now;
                }
                if (pid == 0) continue;
                long asked = System.nanoTime();
                Companion.touch(context);
                long ms = (System.nanoTime() - asked) / 1_000_000;
                if (ms > 500) Log.info("AppAwake", "the app took " + ms + " ms to answer");
            } catch (InterruptedException stopping) {
                return;
            } catch (Throwable t) {
                Log.warn("AppAwake", "the door failed: " + t.getClass().getSimpleName());
            }
        }
    }
}
