package com.opendex.tools.daemon;

import android.content.Context;
import android.hardware.camera2.CameraManager;
import android.media.AudioManager;
import android.os.Build;
import android.provider.Settings;

import com.opendex.tools.Json;
import com.opendex.tools.LockEvents;
import com.opendex.tools.Log;
import com.opendex.tools.ShellContext;

import org.json.JSONArray;
import org.json.JSONObject;

import static com.opendex.tools.daemon.DaemonState.getSystemContext;
import static com.opendex.tools.daemon.DisplayControl.setDisplayPower;
import static com.opendex.tools.daemon.Exec.execCommand;
import static com.opendex.tools.daemon.Exec.execCommandOk;

/** Volumes and the phone's toggles (Wi-Fi, Bluetooth, mobile data, rotation lock, mute, torch). */
public final class HardwareControl {

    private HardwareControl() {}

    public static volatile boolean lastTorchState = false;

    public static JSONObject getVolumesJson() {
        JSONObject res = new JSONObject();
        try {
            int[] streams = {3, 2, 5, 4};
            String[] names = {"MUSIC", "RING", "NOTIFICATION", "ALARM"};
            String[] labels = {"Medya", "Zil Sesi", "Bildirim", "Alarm"};
            AudioManager am = (AudioManager) getSystemContext().getSystemService(Context.AUDIO_SERVICE);

            JSONArray arr = new JSONArray();
            for (int i = 0; i < names.length; i++) {
                int id = streams[i];
                int curr = (am != null) ? am.getStreamVolume(id) : 0;
                int max = (am != null) ? am.getStreamMaxVolume(id) : 15;
                int min = (am != null && Build.VERSION.SDK_INT >= 28) ? am.getStreamMinVolume(id) : 0;
                // Some strict OEM builds throw SecurityException on isStreamMute() for
                // shell UID — must not let one stream's mute-check sink the whole payload.
                boolean mute = false;
                if (am != null && Build.VERSION.SDK_INT >= 23) {
                    try { mute = am.isStreamMute(id); } catch (Throwable ignored) {}
                }

                arr.put(new JSONObject().put("id", id).put("name", names[i]).put("label", labels[i])
                        .put("current", curr).put("max", max).put("min", min).put("muted", mute));
            }
            return res.put("type", "volumes_update").put("ok", true).put("streams", arr);
        } catch (Throwable t) {
            return Json.error("volumes_update", t);
        }
    }

    /** Which way the toggles were last read (logged once per way: a phone that rejects one identity is then visible in the log). */
    public static volatile String statesReadPath;
    /** After a failed read the periodic tick leaves the toggles alone for this long (an explicit states_get still tries). */
    public static final long STATES_RETRY_AFTER_FAILURE_MS = 60_000;
    public static volatile long statesRetryAtMs = 0;

    public static final class Toggles {
        boolean wifi, bt, airplane, mobileData, rotLock, mute;
    }

    /** One read of the toggles through `cr`; throws what the Settings provider throws (a SecurityException for a wrong identity). */
    public static Toggles readToggles(android.content.ContentResolver cr, Context audioContext) {
        Toggles t = new Toggles();
        t.wifi = isOn(Settings.Global.getInt(cr, "wifi_on", 0));
        t.bt = isOn(Settings.Global.getInt(cr, "bluetooth_on", 0));
        t.airplane = Settings.Global.getInt(cr, "airplane_mode_on", 0) == 1;
        t.mobileData = Settings.Global.getInt(cr, "mobile_data", 0) == 1;
        t.rotLock = Settings.System.getInt(cr, "accelerometer_rotation", 1) == 0;
        AudioManager am = (AudioManager) audioContext.getSystemService(Context.AUDIO_SERVICE);
        if (am != null) t.mute = (am.getRingerMode() == AudioManager.RINGER_MODE_SILENT);
        return t;
    }

    /** 2: switched on again by hand in airplane mode. (3 is off: airplane mode did that.) */
    private static boolean isOn(int setting) {
        return setting == 1 || setting == 2;
    }

    private static AudioManager audio() {
        Context ctx = getSystemContext();
        return ctx == null ? null : (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
    }

    /** Sets the volume and answers with the one the phone then has: Android may refuse (Do Not Disturb, the hearing limit). */
    public static JSONObject setVolume(int stream, int value) {
        JSONObject res = Json.obj("type", "volume_set_result", "stream_id", stream);
        String command = "cmd audio set-volume " + stream + " " + value;
        AudioManager am = audio();
        if (am == null) return Json.put(Json.put(res, "ok", execCommandOk(command)), "value", value);
        int least = Build.VERSION.SDK_INT >= 28 ? am.getStreamMinVolume(stream) : 0;
        int wanted = Math.max(least, Math.min(value, am.getStreamMaxVolume(stream)));
        try {
            am.setStreamVolume(stream, wanted, 0);
        } catch (Throwable refused) {
            Log.warn("Audio", "volume of stream " + stream + " refused: " + Json.reason(refused));
        }
        if (am.getStreamVolume(stream) != wanted) execCommandOk(command);
        int now = am.getStreamVolume(stream);
        return Json.put(Json.put(res, "ok", now == wanted), "value", now);
    }

    /** Flips one toggle; ok only when the phone took it. */
    public static JSONObject setHardwareState(String key, boolean on) {
        JSONObject res = Json.obj("type", "state_set_result", "key", key, "value", on);
        try {
            Boolean ok = flip(key, on);
            if (ok == null) return Json.put(Json.put(res, "ok", false), "error", "unknown_state_key");
            return Json.put(res, "ok", ok);
        } catch (Throwable t) {
            return Json.put(Json.put(res, "ok", false), "error", Json.reason(t));
        }
    }

    /** null: no such toggle. */
    private static Boolean flip(String key, boolean on) throws Exception {
        String word = on ? "enable" : "disable";
        switch (key) {
            case "wifi": return execCommandOk("svc wifi " + word);
            case "bluetooth": return execCommandOk("svc bluetooth " + word);
            case "mobile_data": return execCommandOk("svc data " + word);
            case "rotation_lock": return execCommandOk("settings put system accelerometer_rotation " + (on ? "0" : "1"));
            case "airplane_mode":
                // Newer Android tells the radios only this way: the broadcast below is closed to the shell there.
                return execCommandOk("cmd connectivity airplane-mode " + word)
                        || execCommandOk("settings put global airplane_mode_on " + (on ? "1" : "0")
                                + " && am broadcast -a android.intent.action.AIRPLANE_MODE --ez state " + on);
            case "mute": {
                int mode = on ? AudioManager.RINGER_MODE_SILENT : AudioManager.RINGER_MODE_NORMAL;
                boolean said = execCommandOk("cmd audio set-ringer-mode " + (on ? "SILENT" : "NORMAL"));
                AudioManager am = audio();
                if (am == null) return said;
                if (am.getRingerMode() != mode) am.setRingerMode(mode);
                return am.getRingerMode() == mode;
            }
            case "torch": {
                CameraManager cameras = (CameraManager) getSystemContext().getSystemService(Context.CAMERA_SERVICE);
                String[] ids = cameras == null ? null : cameras.getCameraIdList();
                if (ids == null || ids.length == 0) return false;
                cameras.setTorchMode(ids[0], on);
                lastTorchState = on;
                return true;
            }
            case "display_power": return setDisplayPower(0, on);
            default: return null;
        }
    }

    public static void noteStatesPath(String path) {
        if (!path.equals(statesReadPath)) {
            statesReadPath = path;
            Log.info("States", "toggles are read " + path);
        }
    }

    public static JSONObject getHardwareStatesJson() {
        JSONObject res = new JSONObject();
        try {
            Context ctx = getSystemContext();
            Toggles t = null;
            Throwable shellFailure = null;
            Throwable systemFailure = null;

            if (ctx != null && ctx.getContentResolver() != null) {
                // The Settings provider is called with the package name its ContentResolver was built with. The system
                // context's says "android", which a uid-2000 caller may not claim (Android 12+: "Given calling package android
                // does not match caller's uid 2000", seen on HyperOS) — so the shell-identity resolver goes first, and the
                // system one stays as the way it always was if that cannot be built or is refused.
                ShellContext shell = ShellContext.get();
                if (shell != null && shell.hasShellResolver()) {
                    try {
                        t = readToggles(shell.getContentResolver(), ctx);
                        noteStatesPath("with the shell identity (com.android.shell)");
                    } catch (Throwable e) {
                        shellFailure = e;
                    }
                }
                if (t == null) {
                    try {
                        t = readToggles(ctx.getContentResolver(), ctx);
                        noteStatesPath("with the system context" + (shellFailure != null ? " (the shell identity failed: " + Json.reason(shellFailure) + ")" : ""));
                    } catch (Throwable e) {
                        systemFailure = e;
                    }
                }
                if (t == null) {
                    // Object hashes (IApplicationThread$Stub$Proxy@1a2b3c) change on every attempt: a message that differs
                    // each time was logged and BROADCAST again on every tick although nothing had changed.
                    String why = ((shellFailure != null ? "shell identity: " + Json.reason(shellFailure) + "; " : "") + "system context: " + Json.reason(systemFailure))
                            .replaceAll("@[0-9a-f]{4,}", "@…").replaceAll("pid=\\d+", "pid=…");
                    statesRetryAtMs = System.currentTimeMillis() + STATES_RETRY_AFTER_FAILURE_MS;
                    if (!why.equals(statesReadPath)) {
                        statesReadPath = why;
                        Log.warn("States", "toggles unreadable — " + why);
                    }
                    return res.put("type", "states_update").put("ok", false).put("error", why);
                }
            } else {
                t = new Toggles();
                t.wifi = "1".equals(execCommand("settings get global wifi_on"));
                t.bt = "1".equals(execCommand("settings get global bluetooth_on"));
                t.airplane = "1".equals(execCommand("settings get global airplane_mode_on"));
                t.mobileData = "1".equals(execCommand("settings get global mobile_data"));
                t.rotLock = "0".equals(execCommand("settings get system accelerometer_rotation"));
                // MODE_RINGER is historically a System-table key (like accelerometer_rotation
                // above), not Global — this branch only runs when ctx itself is unavailable,
                // which in practice never happens for this daemon (see getSystemContext()).
                t.mute = "0".equals(execCommand("settings get system mode_ringer"));
            }

            statesRetryAtMs = 0;
            JSONObject states = new JSONObject()
                    .put("wifi", t.wifi).put("bluetooth", t.bt).put("mobile_data", t.mobileData)
                    .put("airplane_mode", t.airplane).put("rotation_lock", t.rotLock).put("mute", t.mute).put("torch", lastTorchState);
            Boolean locked = LockEvents.locked();
            if (locked != null) states.put("phone_locked", locked.booleanValue());
            return res.put("type", "states_update").put("ok", true).put("states", states);
        } catch (Throwable t) {
            return Json.error("states_update", t);
        }
    }
}
