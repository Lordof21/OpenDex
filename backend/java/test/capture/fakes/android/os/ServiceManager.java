package android.os;

import android.hardware.display.IDisplayManager;

import java.lang.reflect.Proxy;

/** Test stand-in: only the display service, which knows whether its display is on. */
public class ServiceManager {
    public static volatile boolean displayOn = true;

    public static IBinder getService(String name) {
        if (!"display".equals(name)) return null;
        ClassLoader loader = ServiceManager.class.getClassLoader();
        Object display = Proxy.newProxyInstance(loader, new Class<?>[] {IDisplayManager.class}, (self, method, args) -> {
            if (!"requestDisplayPower".equals(method.getName())) return null;
            if (Boolean.getBoolean("fake.no_display_power")) throw new NoSuchMethodError("Android 14");
            displayOn = !Integer.valueOf(1).equals(args[1]);
            return true;
        });
        return (IBinder) Proxy.newProxyInstance(loader, new Class<?>[] {IBinder.class},
                (self, method, args) -> "queryLocalInterface".equals(method.getName()) ? display : null);
    }
}
