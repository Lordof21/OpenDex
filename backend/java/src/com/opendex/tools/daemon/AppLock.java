package com.opendex.tools.daemon;

import com.opendex.tools.Binders;
import com.opendex.tools.Json;

import org.json.JSONObject;

/**
 * Which apps the user put behind the phone's own app lock. HyperOS / MIUI keep the list in their "security" service; other makers have
 * no such service here: {@code supported=false}, never a guess. Read-only: nothing is unlocked or changed.
 */
public final class AppLock {

    private AppLock() {}

    /** {@code app_lock_get <package>...} → {@code {supported, apps: {package: locked?}}}; a package that cannot be read is left out. */
    public static JSONObject read(String[] parts) {
        JSONObject res = new JSONObject();
        try {
            res.put("type", "app_lock_get_result");
            Object security = Binders.service("security", "miui.security.ISecurityManager$Stub");
            JSONObject apps = new JSONObject();
            if (security != null) {
                java.lang.reflect.Method enabled = security.getClass().getMethod("getApplicationAccessControlEnabledAsUser", String.class, int.class);
                for (int i = 1; i < parts.length; i++) {
                    try {
                        apps.put(parts[i], Boolean.TRUE.equals(enabled.invoke(security, parts[i], 0)));
                    } catch (Throwable ignored) {}   // this package only: unknown stays unknown
                }
            }
            return res.put("ok", true).put("supported", security != null).put("apps", apps);
        } catch (Throwable t) {
            return Json.error("app_lock_get_result", t);
        }
    }
}
