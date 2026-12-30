package com.opendex.tools;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.pm.ApplicationInfo;
import android.os.Build;

/** The daemon's synthetic system context has no manifest and can report target SDK zero. */
public final class NotificationContextHarness {
    public static void main(String[] args) {
        ApplicationInfo system = new ApplicationInfo();
        system.packageName = "android";
        system.targetSdkVersion = 0;
        Context base = new ContextWrapper(null) {
            @Override
            public ApplicationInfo getApplicationInfo() {
                return system;
            }
        };
        Context listener = NotificationEvents.listenerContext(base, null);
        ApplicationInfo info = listener.getApplicationInfo();
        System.out.println("RESULT target=" + info.targetSdkVersion + " system=" + system.targetSdkVersion
                + " package=" + info.packageName + " sdk=" + Build.VERSION.SDK_INT);
    }
}
