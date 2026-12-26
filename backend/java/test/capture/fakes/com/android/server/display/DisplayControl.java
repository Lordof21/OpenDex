package com.android.server.display;

import android.os.IBinder;

import java.lang.reflect.Proxy;

/** Test stand-in: a phone with two panels (a foldable). With "refused" it has none to give, as a phone whose maker removed the way. */
public class DisplayControl {
    public static long[] getPhysicalDisplayIds() {
        if (Boolean.getBoolean("fake.panel_refused")) throw new SecurityException("not for the shell");
        return new long[] {11, 22};
    }

    public static IBinder getPhysicalDisplayToken(long id) {
        return (IBinder) Proxy.newProxyInstance(DisplayControl.class.getClassLoader(), new Class<?>[] {IBinder.class},
                (self, method, args) -> "toString".equals(method.getName()) ? "panel" + id : null);
    }
}
