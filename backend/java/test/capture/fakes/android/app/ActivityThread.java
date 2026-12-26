package android.app;

import android.content.AttributionSource;
import android.content.Context;
import android.content.ContextWrapper;

/** Test stand-in with the fields and the two rules of the real one that matter here: the system context is called "android",
 *  and the current application is null until somebody has set one (android13…16-release, ActivityThread.java). */
public final class ActivityThread {
    private static volatile ActivityThread sCurrentActivityThread;
    boolean mSystemThread;
    Application mInitialApplication;

    ActivityThread() {}

    public static ActivityThread currentActivityThread() { return sCurrentActivityThread; }

    public static Application currentApplication() {
        ActivityThread at = sCurrentActivityThread;
        return at != null ? at.mInitialApplication : null;
    }

    public static ActivityThread systemMain() { throw new IllegalStateException("not on this phone"); }

    public Context getSystemContext() {
        return new ContextWrapper(null) {
            @Override public String getPackageName() { return "android"; }
            @Override public String getOpPackageName() { return "android"; }
            @Override public Context getApplicationContext() { return null; }
            @Override public AttributionSource getAttributionSource() {
                return new AttributionSource.Builder(2000).setPackageName("android").build();
            }
        };
    }
}
