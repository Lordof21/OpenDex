package com.opendex.tools;

import android.app.KeyguardManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.StatFs;
import android.provider.Settings;
import android.util.Base64;

import com.opendex.tools.daemon.Exec;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * Everything the daemon knows about OpenDeX's own phone app: whether and how it is installed, the one door through which
 * it takes work, and its keyboard. Installing and removing stay with the backend. What passes through the door may be a
 * key or a text of the user's, so the log only ever gets a method's name, a length and an outcome.
 */
final class Companion {

    /** The backend names it when it starts the daemon: a development build of the app is another package. */
    static final String APP = System.getProperty("opendex.app", "com.opendex.phone");
    private static final Uri DOOR = Uri.parse("content://" + APP + ".door");
    private static final String KEYBOARD = new ComponentName(APP, "com.opendex.phone.keys.OpenDexKeyboard").flattenToShortString();
    private static final String KEYBOARDS = "enabled_input_methods";
    private static final String LISTENERS = "enabled_notification_listeners";
    private static final Set<String> METHODS =
            new HashSet<>(Arrays.asList("pair", "unpair", "state", "setting", "arrived", "type", "reply"));
    private static final long CALL_MS = 3000;
    /** The app itself waits up to five seconds for the messaging app. */
    private static final long REPLY_MS = 6000;

    /** A call that waits for the app may outlive its deadline; its thread is then left behind, not the daemon's pool. So many
     * left behind, and the app answers nobody: more of them would wait as long. */
    private static final ExecutorService calls = new ThreadPoolExecutor(0, 6, 30, TimeUnit.SECONDS, new SynchronousQueue<>(), r -> {
        Thread t = new Thread(r, "OpenDex-Companion");
        t.setDaemon(true);
        return t;
    });

    /** The keyboard that was in use before ours. Guarded by the class. */
    private static String usersKeyboard;

    private Companion() {}

    /** A phone without the app still answers with what an installation needs to know. */
    static JSONObject state() {
        JSONObject res = Json.obj("type", "companion_state_result");
        Context context = ShellContext.get();
        if (context == null) return Json.put(Json.put(res, "ok", false), "code", "no_context");
        Json.put(res, "ok", true);
        PackageInfo app = appInfo(context);
        Json.put(res, "installed", app != null);
        if (app != null) {
            Json.put(res, "version_code", app.getLongVersionCode());
            Json.put(res, "version_name", app.versionName);
            ApplicationInfo about = app.applicationInfo;
            Json.put(res, "protocol", about == null || about.metaData == null ? 0 : about.metaData.getInt("opendex.protocol"));
            Json.put(res, "cert_sha256", certOf(app));
        }
        Json.put(res, "brand", Build.BRAND);
        Json.put(res, "sdk", Build.VERSION.SDK_INT);
        Json.put(res, "abis", new JSONArray(Arrays.asList(Build.SUPPORTED_ABIS)));
        // Each on its own: one that this phone refuses is simply missing.
        try {
            Json.put(res, "free_bytes", new StatFs("/data").getAvailableBytes());
        } catch (Throwable t) { missing("free_bytes", t); }
        try {
            Json.put(res, "locked", ((KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE)).isKeyguardLocked());
        } catch (Throwable t) { missing("locked", t); }
        try {
            Json.put(res, "ime_enabled", CompanionFacts.names(secure(context, KEYBOARDS), APP));
            Json.put(res, "ime_current", KEYBOARD.equals(currentKeyboard(context)));
            Json.put(res, "reply_access", CompanionFacts.names(secure(context, LISTENERS), APP));
        } catch (Throwable t) { missing("settings", t); }
        return res;
    }

    private static void missing(String field, Throwable t) {
        Log.warn("Companion", field + " not readable: " + t.getClass().getSimpleName());
    }

    /** When this very build of the app was installed; 0 without the app. */
    static long installedAt(Context context) {
        PackageInfo app = appInfo(context);
        return app == null ? 0 : app.lastUpdateTime;
    }

    /** It then waits for the PC's call. */
    static boolean wake() {
        return Exec.execCommandOk("am start-foreground-service -n " + APP + "/com.opendex.phone.link.TunnelService");
    }

    static boolean isInstalled(Context context) {
        return appInfo(context) != null;
    }

    private static PackageInfo appInfo(Context context) {
        try {
            return context.getPackageManager().getPackageInfo(
                    APP, PackageManager.GET_SIGNING_CERTIFICATES | PackageManager.GET_META_DATA);
        } catch (PackageManager.NameNotFoundException absent) {
            return null;
        }
    }

    /** Empty when it cannot be read: the backend then takes the app for a stranger's and replaces nothing. */
    private static String certOf(PackageInfo app) {
        try {
            SigningInfo signing = app.signingInfo;
            Signature[] signers = signing.hasMultipleSigners()
                    ? signing.getApkContentsSigners() : signing.getSigningCertificateHistory();
            List<byte[]> certificates = new ArrayList<>();
            for (Signature signer : signers) certificates.add(signer.toByteArray());
            // A history is one signer whose key was changed; the last entry is the key of today.
            if (!signing.hasMultipleSigners()) certificates = certificates.subList(certificates.size() - 1, certificates.size());
            return CompanionFacts.fingerprint(certificates);
        } catch (Throwable t) {
            missing("certificate", t);
            return "";
        }
    }

    /** One call through the app's door. {@code timeout} of a {@code reply} means that nobody knows whether it was sent. */
    static JSONObject call(String method, JSONObject input) {
        Context context = ShellContext.get();
        if (context == null) return failed("no_context");
        if (!METHODS.contains(method)) return failed("not_allowed");
        if (appInfo(context) == null) return failed("not_installed");
        Callable<JSONObject> asking = () -> {
            Bundle extras = new Bundle();
            extras.putString("json", Base64.encodeToString(input.toString().getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
            Bundle answer = context.getContentResolver().call(DOOR, method, null, extras);
            // Null: the app's process died, as it does when a new version is installed over it. Asking again starts the
            // new one. A reply is never asked twice, because the first one may have gone out.
            if (answer == null && !method.equals("reply")) answer = context.getContentResolver().call(DOOR, method, null, extras);
            if (answer == null) return failed(method.equals("reply") ? "timeout" : "door_error");
            return opened(answer.getString("json"));
        };
        JSONObject res;
        try {
            res = calls.submit(asking).get(method.equals("reply") ? REPLY_MS : CALL_MS, TimeUnit.MILLISECONDS);
        } catch (RejectedExecutionException waitingAlready) {
            res = failed("busy");
        } catch (TimeoutException slow) {
            res = failed("timeout");
        } catch (InterruptedException stopping) {
            Thread.currentThread().interrupt();
            res = failed("timeout");
        } catch (ExecutionException broken) {
            Log.warn("Companion", "the door failed: " + broken.getCause().getClass().getSimpleName());
            res = failed("door_error");
        }
        // One line for each letter would tell when something was typed, and how much of it.
        if (method.equals("type") && res.optBoolean("ok")) return res;
        Log.info("Companion", method + " (" + input.length() + " fields): " + (res.optBoolean("ok") ? "ok" : res.optString("code")));
        return res;
    }

    /** The door's {@code {ok, code?, …}} as the daemon's {@code {ok, code?, data}}. */
    private static JSONObject opened(String text) throws JSONException {
        JSONObject data = new JSONObject(new String(Base64.decode(text, Base64.DEFAULT), StandardCharsets.UTF_8));
        JSONObject res = Json.obj("type", "companion_call_result", "ok", data.optBoolean("ok"), "code", data.opt("code"));
        data.remove("ok");
        data.remove("code");
        return Json.put(res, "data", data);
    }

    /** Any question at the door: Android has to let a frozen app run so that it can answer. Waits for the answer. */
    static void touch(Context context) {
        context.getContentResolver().call(DOOR, "state", null, null);
    }

    private static JSONObject failed(String code) {
        return Json.obj("type", "companion_call_result", "ok", false, "code", code);
    }

    /** Makes the app's keyboard the current one, or gives the user's own back. */
    static synchronized JSONObject ime(boolean on) {
        Context context = ShellContext.get();
        if (context == null) return imeResult("no_context", null);
        if (appInfo(context) == null) return imeResult("not_installed", null);
        String before = currentKeyboard(context);
        if (on) {
            if (!KEYBOARD.equals(before)) usersKeyboard = before;
            Exec.execCommandOk("ime enable " + KEYBOARD);
            Exec.execCommandOk("ime set " + KEYBOARD);
        } else {
            // After a restart of the daemon nobody remembers which one it was: any other is better than one without keys.
            String back = usersKeyboard != null ? usersKeyboard : CompanionFacts.another(secure(context, KEYBOARDS), APP);
            if (KEYBOARD.equals(before) && back != null) Exec.execCommandOk("ime set '" + back + "'");
            Exec.execCommandOk("ime disable " + KEYBOARD);
            usersKeyboard = null;
        }
        // The commands say nothing useful; the setting does.
        String now = currentKeyboard(context);
        return imeResult(KEYBOARD.equals(now) == on ? null : "ime_failed", now);
    }

    private static JSONObject imeResult(String code, String current) {
        return Json.obj("type", "companion_ime_result", "ok", code == null, "code", code, "current", current);
    }

    /** The PC is gone: nobody types through our keyboard any more, and the user needs a real one. */
    static void releaseIme() {
        try {
            Context context = ShellContext.get();
            if (context != null && KEYBOARD.equals(currentKeyboard(context))) ime(false);
        } catch (Throwable t) {
            Log.warn("Companion", "keyboard not given back: " + t.getClass().getSimpleName());
        }
    }

    private static String currentKeyboard(Context context) {
        return secure(context, Settings.Secure.DEFAULT_INPUT_METHOD);
    }

    private static String secure(Context context, String name) {
        return Settings.Secure.getString(context.getContentResolver(), name);
    }
}
