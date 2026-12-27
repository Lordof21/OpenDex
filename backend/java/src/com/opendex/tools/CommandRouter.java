package com.opendex.tools;

import android.content.Context;
import android.graphics.Rect;
import android.hardware.camera2.CameraManager;
import android.media.AudioManager;
import android.util.Base64;
import org.json.JSONObject;

import org.json.JSONObject;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;

import static com.opendex.tools.daemon.DaemonState.*;
import static com.opendex.tools.daemon.Reflect.*;
import static com.opendex.tools.daemon.Exec.*;
import static com.opendex.tools.daemon.MediaArtwork.*;
import static com.opendex.tools.daemon.MediaSessions.*;
import static com.opendex.tools.daemon.TaskLookup.*;
import static com.opendex.tools.daemon.TaskWindowing.*;
import static com.opendex.tools.daemon.DisplayControl.*;
import static com.opendex.tools.daemon.HardwareControl.*;
import static com.opendex.tools.OpenDexDaemon.*;

/** One line of the daemon protocol in, one JSON reply out. */
final class CommandRouter {

    private CommandRouter() {}

    /** A target latency in ms: 0..PhoneRender.MAX_TARGET_MS (larger is clamped); negative or unparsable is -1 (= none). */
    static int parseTargetMs(String s) {
        try {
            int v = Integer.parseInt(s.trim());
            return v < 0 ? -1 : Math.min(v, PhoneRender.MAX_TARGET_MS);
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    /** parts[at] as an int; {@code fallback} when absent or not a number (AudioRouter.probe clamps the range). */
    static int parseIntOr(String[] parts, int at, int fallback) {
        if (parts.length <= at) return fallback;
        try {
            return Integer.parseInt(parts[at].trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    /** dump <service> [args…]: the in-process service dump (see BinderDump), for the few allow-listed services. */
    private static JSONObject dumpJson(String[] parts) {
        String service = parts.length > 1 ? parts[1] : "";
        if (!BinderDump.ALLOWED.contains(service)) {
            return Json.obj("type", "dump_result", "ok", false, "service", service, "error", "service_not_allowed");
        }
        try {
            String text = BinderDump.dump(service, Arrays.copyOfRange(parts, 2, parts.length), 4000);
            return Json.obj("type", "dump_result", "ok", true, "service", service, "text", text);
        } catch (Throwable t) {
            return Json.obj("type", "dump_result", "ok", false, "service", service, "error", Json.reason(t));
        }
    }

    /** companion_call <method> <base64 JSON>: work for OpenDeX's phone app (see Companion). */
    private static JSONObject companionCall(String[] parts) {
        if (parts.length < 3) return Json.obj("type", "companion_call_result", "ok", false, "code", "missing_args");
        JSONObject input;
        try {
            input = new JSONObject(new String(java.util.Base64.getDecoder().decode(parts[2]), StandardCharsets.UTF_8));
        } catch (Exception broken) {   // its text would repeat the input
            return Json.obj("type", "companion_call_result", "ok", false, "code", "bad_args");
        }
        return Companion.call(parts[1], input);
    }

    // =========================================================================
    // 6. Command Dispatch Engine
    // =========================================================================

    static JSONObject handleCommand(String line, String[] parts) {
        String cmd = parts[0].toLowerCase();
        JSONObject res = new JSONObject();
        try {
            switch (cmd) {
                // clock_us: the device's monotonic clock — the clock of the audio PTS. The PC works out its offset from it
                // (a few probes, min round trip) to present the same captured moment as the phone does.
                case "ping": return res.put("type", "pong").put("clock_us", System.nanoTime() / 1000L);
                case "proc_probe": {
                    // proc_probe <base64(comma-separated packages)> — the CPU counters + stat lines the backend's CPU
                    // telemetry needs, read from /proc in-process (ProcProbe) instead of a shell loop.
                    String csv = parts.length > 1
                            ? new String(java.util.Base64.getDecoder().decode(parts[1]), StandardCharsets.UTF_8) : "";
                    List<String> packages = new ArrayList<>();
                    for (String name : csv.split(",")) {
                        if (ProcProbe.isPackageName(name.trim())) packages.add(name.trim());
                    }
                    return res.put("type", "proc_probe_result").put("ok", true).put("out", ProcProbe.probe(packages));
                }
                case "media_get": return getMediaJson(sanitizePkg(parts.length > 1 ? parts[1] : null), true);
                case "media_action": {
                    String act = parts.length > 1 ? parts[1] : "toggle";
                    String pkg = sanitizePkg(parts.length > 2 ? parts[2] : null);
                    boolean ok = executeMediaCommand(act, pkg, 0);
                    scheduler.schedule(() -> broadcast(getMediaJson(pkg, true).toString()), 150, TimeUnit.MILLISECONDS);
                    return withMediaFailure(res.put("type", "media_action_result").put("ok", ok).put("action", act), ok, pkg);
                }
                case "media_seek": {
                    long targetMs = (parts.length > 1) ? (long) Double.parseDouble(parts[1]) : 0;
                    String pkg = sanitizePkg(parts.length > 2 ? parts[2] : null);
                    boolean ok = executeMediaCommand("seek", pkg, targetMs);
                    scheduler.schedule(() -> broadcast(getMediaJson(pkg, false).toString()), 150, TimeUnit.MILLISECONDS);
                    return withMediaFailure(res.put("type", "media_seek_result").put("ok", ok).put("position", targetMs), ok, pkg);
                }
                case "get_focus": return getFocusedWindowJson();
                case "set_density": {
                    int displayId = parts.length > 1 ? Integer.parseInt(parts[1]) : 0;
                    int density = parts.length > 2 ? Integer.parseInt(parts[2]) : 160;
                    boolean ok = setDisplayDensity(displayId, density);
                    return res.put("type", "set_density_result").put("ok", ok).put("display_id", displayId).put("dpi", density);
                }
                case "set_task_density": {
                    int taskId = parts.length > 1 ? Integer.parseInt(parts[1]) : -1;
                    int density = parts.length > 2 ? Integer.parseInt(parts[2]) : 160;
                    boolean ok = setTaskDensity(taskId, density);
                    return res.put("type", "set_task_density_result").put("ok", ok).put("task_id", taskId).put("dpi", density);
                }
                case "set_task_windowing": {
                    // set_task_windowing <task> <mode> [true | false | l,t,r,b]: "true" clears the task's override bounds,
                    // l,t,r,b places it (a freeform task moving INTO a display) — in the SAME transaction as the mode.
                    int taskId = parts.length > 1 ? Integer.parseInt(parts[1]) : -1;
                    int windowingMode = parts.length > 2 ? Integer.parseInt(parts[2]) : 1;
                    String boundsArg = parts.length > 3 ? parts[3] : "false";
                    Rect place = parseRect(boundsArg);
                    boolean clearBounds = place == null && "true".equalsIgnoreCase(boundsArg);
                    boolean ok = setTaskWindowing(taskId, windowingMode, clearBounds, place);
                    return res.put("type", "set_task_windowing_result").put("ok", ok).put("task_id", taskId).put("mode", windowingMode);
                }
                case "get_task_geometry": {
                    int taskId = -1;
                    if (parts.length > 1) {
                        try {
                            taskId = Integer.parseInt(parts[1]);
                        } catch (Throwable ignored) {}
                    }
                    return getTaskGeometry(taskId);
                }
                case "move_task_wct": {
                    int taskId = -1;
                    int displayId = 0;
                    int mode = 0;
                    int density = 0;
                    String boundsArg = "false";
                    try {
                        if (parts.length > 1) taskId = Integer.parseInt(parts[1]);
                        if (parts.length > 2) displayId = Integer.parseInt(parts[2]);
                        if (parts.length > 3) mode = Integer.parseInt(parts[3]);
                        if (parts.length > 4) boundsArg = parts[4];
                        if (parts.length > 5) density = Integer.parseInt(parts[5]);
                    } catch (Throwable ignored) {}
                    Rect place = parseRect(boundsArg);
                    boolean clearBounds = place == null && "true".equalsIgnoreCase(boundsArg);
                    return moveTaskWct(taskId, displayId, mode, clearBounds, place, density);
                }
                case "park_task": {
                    int taskId = -1;
                    int displayId = 0;
                    try {
                        if (parts.length > 1) taskId = Integer.parseInt(parts[1]);
                        if (parts.length > 2) displayId = Integer.parseInt(parts[2]);
                    } catch (Throwable ignored) {}
                    return parkTask(taskId, displayId);
                }
                case "task_reorder": {
                    int taskId = -1;
                    try {
                        if (parts.length > 1) taskId = Integer.parseInt(parts[1]);
                    } catch (Throwable ignored) {}
                    if (taskId <= 0 || parts.length < 3) {
                        return res.put("type", "task_reorder_result").put("ok", false).put("error", "bad_args");
                    }
                    return reorderTask(taskId, "front".equals(parts[2]));
                }
                case "open_task": {   // open_task <task> [l,t,r,b]: fullscreen, or freeform at that box
                    Rect box = parts.length > 2 ? parseRect(parts[2]) : null;
                    if (parts.length > 2 && box == null) return res.put("type", "open_task_result").put("ok", false).put("error", "bad_args");
                    return openTask(parts.length > 1 ? Integer.parseInt(parts[1]) : -1, box);
                }
                case "move_task_to_display":
                case "move_task": {
                    int taskId = -1;
                    int displayId = 0;
                    try {
                        if (parts.length > 1) taskId = Integer.parseInt(parts[1]);
                        if (parts.length > 2) displayId = Integer.parseInt(parts[2]);
                    } catch (Throwable ignored) {}
                    if (taskId <= 0) {
                        return res.put("type", "move_task_result").put("ok", false).put("error", "bad_args");
                    }
                    boolean ok = moveTaskToDisplay(taskId, displayId);
                    return res.put("type", "move_task_result").put("ok", ok).put("task_id", taskId).put("display_id", displayId);
                }
                case "volumes_get": return getVolumesJson();
                case "volume_set": {
                    if (parts.length < 3) return res.put("type", "volume_set_result").put("ok", false).put("error", "missing_args");
                    int sId = Integer.parseInt(parts[1]), val = Integer.parseInt(parts[2]);
                    AudioManager am = (AudioManager) getSystemContext().getSystemService(Context.AUDIO_SERVICE);
                    if (am != null) am.setStreamVolume(sId, val, 0);
                    execCommand("cmd audio set-volume " + sId + " " + val);
                    broadcast(getVolumesJson().toString());
                    return res.put("type", "volume_set_result").put("ok", true).put("stream_id", sId).put("value", val);
                }
                case "states_get": return getHardwareStatesJson();
                case "state_set": {
                    if (parts.length < 3) return res.put("type", "state_set_result").put("ok", false).put("error", "missing_args");
                    String k = parts[1].toLowerCase();
                    boolean v = "true".equalsIgnoreCase(parts[2]) || "1".equals(parts[2]);
                    // Unknown key falls through to the else — must NOT silently
                    // report ok:true for a typo'd or unsupported state key.
                    if ("wifi".equals(k)) execCommand(v ? "svc wifi enable" : "svc wifi disable");
                    else if ("bluetooth".equals(k)) execCommand(v ? "svc bluetooth enable" : "svc bluetooth disable");
                    else if ("mobile_data".equals(k)) execCommand(v ? "svc data enable" : "svc data disable");
                    else if ("airplane_mode".equals(k)) {
                        execCommand("settings put global airplane_mode_on " + (v ? "1" : "0"));
                        execCommand("am broadcast -a android.intent.action.AIRPLANE_MODE --ez state " + v);
                    } else if ("rotation_lock".equals(k)) execCommand("settings put system accelerometer_rotation " + (v ? "0" : "1"));
                    else if ("mute".equals(k)) execCommand("cmd audio set-ringer-mode " + (v ? "SILENT" : "NORMAL"));
                    else if ("torch".equals(k)) {
                        CameraManager cm = (CameraManager) getSystemContext().getSystemService(Context.CAMERA_SERVICE);
                        if (cm != null) {
                            String[] ids = cm.getCameraIdList();
                            if (ids != null && ids.length > 0) {
                                cm.setTorchMode(ids[0], v);
                                lastTorchState = v;
                            }
                        }
                    } else if ("display_power".equals(k)) setDisplayPower(0, v);
                    else return res.put("type", "state_set_result").put("ok", false).put("error", "unknown_state_key");

                    broadcast(getHardwareStatesJson().toString());
                    return res.put("type", "state_set_result").put("ok", true).put("key", k).put("value", v);
                }
                case "battery_get": return Battery.updateJson();
                case "battery_health": return Battery.health();
                case "notifications_list": return NotificationEvents.snapshotJson();
                case "notif_invoke": return Json.put(NotificationInvoker.run(Arrays.copyOfRange(parts, 1, parts.length)),
                        "type", "notif_invoke_result");
                case "thermal_get": return ThermalEvents.snapshotJson();
                case "clip_stamp": return Clipboard.stamp();
                case "clip_watch": return Clipboard.watch(parts.length > 1 && "on".equals(parts[1]));
                case "clip_get": return Clipboard.get();
                case "clip_set": return Clipboard.set(parts.length > 1 ? parts[1] : "", parts.length > 2 ? parts[2] : "");
                case "event_log":
                    // event_log <since epoch sec.frac> <tag,tag,…>
                    return parts.length < 3 ? Json.obj("type", "event_log", "ok", false, "error", "missing_args")
                                            : EventLogReader.read(parts[1], parts[2]);
                case "load_sample": return LoadProbe.sample(parts.length > 1 ? parts[1] : "");
                case "proc_scan": return LoadProbe.scan(parts.length > 1 ? parts[1] : "");
                case "find_task": {
                    String pkg = sanitizePkg(parts.length > 1 ? parts[1] : null);
                    if (pkg == null) return Json.obj("type", "find_task", "ok", false, "error", "missing_package");
                    Integer display = parts.length > 2 ? Integer.valueOf(parts[2]) : null;
                    return findTaskJson(pkg, display);
                }
                case "task_info": return taskInfoJson(parts.length > 1 ? Integer.parseInt(parts[1]) : -1);
                case "assist_content": return AssistReader.read(parts.length > 1 ? Integer.parseInt(parts[1]) : -1);
                case "power_get": return powerStateJson();
                case "keep_awake": return keepAwake();
                case "top_activities": return topActivitiesJson();
                case "app_lock_get": return com.opendex.tools.daemon.AppLock.read(parts);
                case "dump": return dumpJson(parts);
                case "display_power": {
                    // Missing arg used to throw ArrayIndexOutOfBoundsException instead
                    // of defaulting to "turn screen on" like the original protocol did.
                    boolean on = parts.length > 1 ? !"false".equalsIgnoreCase(parts[1]) : true;
                    boolean ok = setDisplayPower(0, on);
                    return res.put("type", "display_power_result").put("ok", ok).put("on", on);
                }
                case "audio_route": {
                    // audio_route <pkg> <pc|both|phone>; replies audio_result {ok, stream_id?, uid?, error?}
                    String pkg = sanitizePkg(parts.length > 1 ? parts[1] : null);
                    if (pkg == null) return Json.obj("type", "audio_result", "ok", false, "error", "missing_package");
                    AudioRouter.Route route = AudioRouter.Route.parse(parts.length > 2 ? parts[2] : null);
                    if (route == null) return Json.obj("type", "audio_result", "ok", false, "package", pkg, "error", "bad_route");
                    // audio_route <pkg> both <targetMs>: the daemon plays the phone copy itself, each chunk presented targetMs
                    // after its capture (the DeX page presents the PC copy at the same instants — see AudioRouter). Without
                    // a target: the app's own, immediate phone playback.
                    int targetMs = parts.length > 3 ? parseTargetMs(parts[3]) : -1;
                    return AudioRouter.setRoute(pkg, route, targetMs);
                }
                case "audio_target": {
                    // audio_target <pkg> <ms> — retunes a syncing capture's phone copy in place
                    String pkg = sanitizePkg(parts.length > 1 ? parts[1] : null);
                    if (pkg == null) return Json.obj("type", "audio_result", "ok", false, "error", "missing_package");
                    int targetMs = parts.length > 2 ? parseTargetMs(parts[2]) : -1;
                    if (targetMs < 0) return Json.obj("type", "audio_result", "ok", false, "package", pkg, "error", "bad_target");
                    return AudioRouter.setTarget(pkg, targetMs);
                }
                case "audio_probe": {
                    // audio_probe <phoneTargetMs> <count> <spacingMs> <leadMs> — the "İkisi" calibration's test tones on the phone
                    // (AudioRouter.probe); replies audio_result {ok, pts_us[], target_ms, spacing_ms}
                    int targetMs = parts.length > 1 ? parseTargetMs(parts[1]) : -1;
                    if (targetMs < 0) return Json.obj("type", "audio_result", "ok", false, "error", "bad_target");
                    return AudioRouter.probe(targetMs, parseIntOr(parts, 2, 6), parseIntOr(parts, 3, 500), parseIntOr(parts, 4, 700));
                }
                case "audio_stop": {
                    String pkg = sanitizePkg(parts.length > 1 ? parts[1] : null);
                    return pkg == null ? Json.obj("type", "audio_result", "ok", false, "error", "missing_package")
                                       : AudioRouter.stop(pkg);
                }
                case "audio_list": return AudioRouter.list();
                case "audio_multi_focus": {
                    // audio_multi_focus get | audio_multi_focus set <true|false>; replies audio_multi_focus_result
                    // {ok, enabled?, requested?, applied?, error?} — `applied` is the READ-BACK, not the call's return
                    String verb = parts.length > 1 ? parts[1].toLowerCase() : "get";
                    if ("get".equals(verb)) return MultiAudioFocus.get();
                    if ("set".equals(verb) && parts.length > 2
                            && ("true".equalsIgnoreCase(parts[2]) || "false".equalsIgnoreCase(parts[2]))) {
                        return MultiAudioFocus.set(Boolean.parseBoolean(parts[2]));
                    }
                    return Json.obj("type", MultiAudioFocus.TYPE, "ok", false, "error", "bad_request");
                }
                case "tasks_list": return TaskEvents.snapshotJson();
                case "display_get": return PhoneDisplay.snapshot(parts.length > 1 ? Integer.parseInt(parts[1]) : 0);
                case "bt_list": return Bluetooth.list();
                case "bt_connect":
                case "bt_disconnect":
                case "bt_forget":
                    // bt_<verb> <AA:BB:CC:DD:EE:FF>; replies bt_result {ok, error?, status?}
                    return Bluetooth.action(cmd.substring(3), parts.length > 1 ? parts[1].toUpperCase() : null);
                case "wifi_connect_saved": {
                    // wifi_connect_saved <netId> — join a saved network without its passphrase
                    int netId;
                    try {
                        netId = Integer.parseInt(parts.length > 1 ? parts[1] : "");
                    } catch (NumberFormatException e) {
                        return Json.obj("type", "wifi_result", "ok", false, "error", "bad_network_id");
                    }
                    return Wifi.connectSaved(netId);
                }
                case "wifi_disconnect": {
                    // wifi_disconnect [netId] — with the id the network is disabled (stays off until joined again); without
                    // it only the link is dropped and auto-join re-joins. An unparsable id is "no id", never an error.
                    int netId = -1;
                    if (parts.length > 1) {
                        try {
                            netId = Integer.parseInt(parts[1]);
                        } catch (NumberFormatException ignored) {
                            netId = -1;
                        }
                    }
                    return Wifi.disconnect(netId);
                }
                case "task_density_info": {
                    int taskId = parts.length > 1 ? Integer.parseInt(parts[1]) : -1;
                    return taskDensityInfo(taskId);
                }
                case "start_freeform": {
                    // start_freeform <display> <l,t,r,b> <component>
                    if (parts.length < 4) {
                        return res.put("type", "start_freeform_result").put("ok", false).put("error", "bad_args");
                    }
                    int displayId = -1;
                    try {
                        displayId = Integer.parseInt(parts[1]);
                    } catch (Throwable ignored) {}
                    return startFreeform(displayId, parseRect(parts[2]), parts[3]);
                }
                case "restore_mini_task": {
                    int taskId = parts.length > 1 ? Integer.parseInt(parts[1]) : -1;
                    boolean ok = restoreMiniTask(taskId);
                    return res.put("type", "restore_mini_task_result").put("ok", ok).put("task_id", taskId);
                }
                case "restart_task_activity": {
                    int taskId = parts.length > 1 ? Integer.parseInt(parts[1]) : -1;
                    boolean ok = restartTaskTopActivity(taskId);
                    return res.put("type", "restart_task_activity_result").put("ok", ok).put("task_id", taskId);
                }
                case "companion_state": return Companion.state();
                case "companion_call": return companionCall(parts);
                case "companion_ime": {
                    // companion_ime <on|off>
                    String verb = parts.length > 1 ? parts[1] : "";
                    if (!verb.equals("on") && !verb.equals("off")) return Json.obj("type", "companion_ime_result", "ok", false, "code", "missing_args");
                    return Companion.ime(verb.equals("on"));
                }
                case "companion_awake": {
                    // companion_awake <on|off>
                    String verb = parts.length > 1 ? parts[1] : "";
                    if (!verb.equals("on") && !verb.equals("off")) return res.put("type", "companion_awake_result").put("ok", false).put("code", "missing_args");
                    AppAwake.set(verb.equals("on"));
                    return res.put("type", "companion_awake_result").put("ok", true);
                }
                case "status": return res.put("type", "status_result").put("ok", true)
                        .put("uptime_ms", System.currentTimeMillis() - START_TIME_MS)
                        .put("active_clients", activeClients.size())
                        .put("version", PROTOCOL_VERSION)
                        .put("notification_listener", NotificationEvents.isConnected())
                        .put("thermal_listener", ThermalEvents.isRegistered())
                        .put("last_error", Log.lastError() == null ? JSONObject.NULL : Log.lastError());
                default: return res.put("type", "error").put("message", "unknown_command");
            }
        } catch (Throwable t) {
            return Json.obj("type", "error", "message", t.getMessage());
        }
    }
}
