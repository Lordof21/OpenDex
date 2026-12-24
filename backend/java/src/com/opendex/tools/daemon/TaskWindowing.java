package com.opendex.tools.daemon;

import android.app.ActivityOptions;
import android.content.ComponentName;
import android.content.Intent;
import android.graphics.Rect;
import android.os.IBinder;
import org.json.JSONObject;
import com.opendex.tools.Binders;
import com.opendex.tools.Json;
import com.opendex.tools.Log;
import com.opendex.tools.ShellContext;

import org.json.JSONObject;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static com.opendex.tools.daemon.DaemonState.*;
import static com.opendex.tools.daemon.Reflect.*;
import static com.opendex.tools.daemon.Exec.*;
import static com.opendex.tools.daemon.MediaArtwork.*;
import static com.opendex.tools.daemon.MediaSessions.*;
import static com.opendex.tools.daemon.TaskLookup.*;
import static com.opendex.tools.daemon.TaskWindowing.*;
import static com.opendex.tools.daemon.DisplayControl.*;
import static com.opendex.tools.daemon.HardwareControl.*;

/** Changing tasks: moving between displays, windowing mode, bounds, per-task density, freeform starts. */
public final class TaskWindowing {

    private TaskWindowing() {}

    public static boolean moveTaskToDisplay(int taskId, int displayId) {
        JSONObject res = moveTaskWct(taskId, displayId, 0, false, null, 0);
        return res != null && res.optBoolean("ok", false);
    }

    /** Fills a WindowContainerTransaction for one task; false = nothing to apply (the step logs why). */
    private interface WctStep {
        boolean fill(Object wct, Object token, Class<?> wctClass, Class<?> tokenClass) throws Throwable;
    }

    /**
     * Builds and applies a WindowContainerTransaction for one task via WindowOrganizerController — the shared shell of
     * setTaskWindowing and setTaskDensity (token lookup, WCT construction, applyTransaction, error logging).
     */
    public static boolean applyTaskTransaction(int taskId, String tag, WctStep step) {
        if (taskId < 0) return false;
        try {
            Object atm = Binders.activityTaskManager();
            if (atm == null) return false;

            Object token = findTaskToken(atm, taskId);
            if (token == null) {
                Log.warn("Daemon", tag + ": WindowContainerToken not found for taskId=" + taskId);
                return false;
            }

            Class<?> wctClass = Class.forName("android.window.WindowContainerTransaction");
            Class<?> tokenClass = Class.forName("android.window.WindowContainerToken");
            Object wct = wctClass.getDeclaredConstructor().newInstance();
            if (!step.fill(wct, token, wctClass, tokenClass)) return false;

            Object woc = invokeReturn(atm, "getWindowOrganizerController", new Class[0]);
            if (woc == null) return false;
            woc.getClass().getMethod("applyTransaction", wctClass).invoke(woc, wct);
            return true;
        } catch (Throwable t) {
            Log.error("Daemon", tag + " failed for taskId=" + taskId + ": " + t.getMessage());
            return false;
        }
    }

    /**
     * A task's windowing mode (1 = fullscreen, 5 = freeform) — and its bounds: cleared ({@code clearBounds}: an empty
     * Rect, so a task that left a Workspace fills the target display instead of keeping a small offset frame) or placed
     * ({@code place}: a task moving INTO a freeform display) — in ONE WindowContainerTransaction, so the task never shows
     * the new mode at the old size. The mode set here is the task's
     * REQUESTED mode and survives a move to another display: a task pinned to fullscreen on the phone stays fullscreen on
     * a freeform display until it is set back (there is no `am`/`cmd activity` command for this).
     */
    public static boolean setTaskWindowing(int taskId, int windowingMode, boolean clearBounds, Rect place) {
        boolean ok = applyTaskTransaction(taskId, "setTaskWindowing", (wct, token, wctClass, tokenClass) -> {
            wctClass.getMethod("setWindowingMode", tokenClass, int.class).invoke(wct, token, windowingMode);
            if (clearBounds || place != null) {
                try {
                    wctClass.getMethod("setBounds", tokenClass, Rect.class).invoke(wct, token, place != null ? place : new Rect());
                } catch (NoSuchMethodException nsme) {
                    Log.warn("Daemon", "setBounds not found on WCT; leaving bounds to the system");
                }
            }
            try {
                wctClass.getMethod("setFocusable", tokenClass, boolean.class).invoke(wct, token, true);
            } catch (Throwable ignored) {}
            try {
                wctClass.getMethod("reorder", tokenClass, boolean.class).invoke(wct, token, true);
            } catch (Throwable ignored) {}
            return true;
        });
        if (ok) Log.info("Daemon", "setTaskWindowing: taskId=" + taskId + " mode=" + windowingMode + " clearBounds=" + clearBounds
                + (place != null ? " bounds=" + place.toShortString() : ""));
        return ok;
    }

    /** "l,t,r,b" → Rect (a non-empty box); null for anything else ("true"/"false" are the legacy clear flag). */
    public static Rect parseRect(String arg) {
        if (arg == null) return null;
        String[] p = arg.split(",");
        if (p.length != 4) return null;
        try {
            Rect r = new Rect(Integer.parseInt(p[0]), Integer.parseInt(p[1]), Integer.parseInt(p[2]), Integer.parseInt(p[3]));
            return r.width() > 0 && r.height() > 0 ? r : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /**
     * Resolves the target TaskDisplayArea's WindowContainerToken for a given displayId.
     * Tries multiple AOSP reflection paths:
     * 1. getAllRootTaskInfosOnDisplay(displayId)
     * 2. rootTasks(atm) scan for matching displayId -> displayAreaToken
     * 3. getRootTaskInfoOnDisplay(0, 0, displayId)
     * 4. getDisplayAreaInfo(displayId)
     */
    public static Object findTaskDisplayAreaToken(Object atm, int displayId) {
        if (atm == null) return null;
        try {
            // 1. Try getAllRootTaskInfosOnDisplay if available on atm
            try {
                Object list = atm.getClass().getMethod("getAllRootTaskInfosOnDisplay", int.class).invoke(atm, displayId);
                if (list instanceof List) {
                    for (Object t : (List<?>) list) {
                        if (t == null) continue;
                        Object daToken = extractDisplayAreaToken(t);
                        if (daToken != null) return daToken;
                    }
                }
            } catch (Throwable ignored) {}

            // 2. Search rootTasks(atm)
            for (Object t : rootTasks(atm)) {
                if (t == null) continue;
                try {
                    int dId = -1;
                    try {
                        dId = t.getClass().getField("displayId").getInt(t);
                    } catch (Throwable t1) {
                        try {
                            dId = (int) t.getClass().getMethod("getDisplayId").invoke(t);
                        } catch (Throwable ignored) {}
                    }
                    if (dId == displayId) {
                        Object daToken = extractDisplayAreaToken(t);
                        if (daToken != null) return daToken;
                    }
                } catch (Throwable ignored) {}
            }

            // 3. Try getRootTaskInfoOnDisplay(windowingMode, activityType, displayId)
            try {
                Object rootTask = atm.getClass().getMethod("getRootTaskInfoOnDisplay", int.class, int.class, int.class)
                        .invoke(atm, 0, 0, displayId);
                if (rootTask != null) {
                    Object daToken = extractDisplayAreaToken(rootTask);
                    if (daToken != null) return daToken;
                }
            } catch (Throwable ignored) {}

            // 4. Try getDisplayAreaInfo(displayId)
            try {
                Object dai = atm.getClass().getMethod("getDisplayAreaInfo", int.class).invoke(atm, displayId);
                if (dai != null) {
                    try {
                        Object tok = dai.getClass().getField("token").get(dai);
                        if (tok != null) return tok;
                    } catch (Throwable ignored) {}
                    try {
                        Object tok = dai.getClass().getMethod("getToken").invoke(dai);
                        if (tok != null) return tok;
                    } catch (Throwable ignored) {}
                }
            } catch (Throwable ignored) {}
        } catch (Throwable ignored) {}
        return null;
    }

    public static Object extractDisplayAreaToken(Object taskInfo) {
        if (taskInfo == null) return null;
        try {
            return taskInfo.getClass().getField("displayAreaToken").get(taskInfo);
        } catch (Throwable ignored) {}
        try {
            return taskInfo.getClass().getMethod("getDisplayAreaToken").invoke(taskInfo);
        } catch (Throwable ignored) {}
        return null;
    }

    /**
     * Pure WindowContainerTransaction (WCT) atomic task movement without silent fallbacks.
     * Moves task to target display's TaskDisplayArea, applies windowingMode, bounds, and focus
     * in a single VSYNC transaction.
     */
    public static JSONObject moveTaskWct(int taskId, int targetDisplayId, int windowingMode, boolean clearBounds, Rect place, int density) {
        JSONObject res = Json.obj("type", "move_task_wct_result", "task_id", taskId, "display_id", targetDisplayId);
        if (taskId <= 0) {
            return Json.put(Json.put(res, "ok", false), "error", "bad_task_id");
        }

        Object atm = Binders.activityTaskManager();
        if (atm == null) {
            return Json.put(Json.put(res, "ok", false), "error", "atm_null");
        }

        Object taskToken = findTaskToken(atm, taskId);
        if (taskToken == null) {
            Log.warn("Daemon", "[WCT_PURE] WindowContainerToken not found for taskId=" + taskId);
            return Json.put(Json.put(res, "ok", false), "error", "task_token_null");
        }

        Object targetTdaToken = findTaskDisplayAreaToken(atm, targetDisplayId);
        // Tier 1: Full Atomic WCT Reparent + Bounds + Mode + Density Reset
        if (taskToken != null && targetTdaToken != null) {
            try {
                Class<?> wctClass = Class.forName("android.window.WindowContainerTransaction");
                Class<?> tokenClass = Class.forName("android.window.WindowContainerToken");
                Object wct = wctClass.getDeclaredConstructor().newInstance();

                // 1. Reparent to target display area
                try {
                    wctClass.getMethod("reparent", tokenClass, tokenClass, boolean.class)
                            .invoke(wct, taskToken, targetTdaToken, true);
                } catch (Throwable t) {
                    Log.warn("Daemon", "wct.reparent reflection failed: " + t);
                }

                // 2. Set windowing mode if specified (1=fullscreen, 5=freeform)
                if (windowingMode > 0) {
                    try {
                        wctClass.getMethod("setWindowingMode", tokenClass, int.class)
                                .invoke(wct, taskToken, windowingMode);
                    } catch (Throwable ignored) {}
                }

                // 3. Set bounds if specified
                if (clearBounds || place != null) {
                    try {
                        wctClass.getMethod("setBounds", tokenClass, Rect.class)
                                .invoke(wct, taskToken, place != null ? place : new Rect());
                    } catch (Throwable ignored) {}
                }

                // 4. The density it gets there; 0: the override is dropped and the task takes the display's own
                try {
                    wctClass.getMethod("setDensityDpi", tokenClass, int.class)
                            .invoke(wct, taskToken, density);
                } catch (Throwable ignored) {}

                // 5. Focus & Reorder on top
                try {
                    wctClass.getMethod("setFocusable", tokenClass, boolean.class).invoke(wct, taskToken, true);
                } catch (Throwable ignored) {}
                try {
                    wctClass.getMethod("reorder", tokenClass, boolean.class).invoke(wct, taskToken, true);
                } catch (Throwable ignored) {}

                // Apply transaction
                Object woc = invokeReturn(atm, "getWindowOrganizerController", new Class[0]);
                if (woc != null) {
                    woc.getClass().getMethod("applyTransaction", wctClass).invoke(woc, wct);
                    Log.info("Daemon", "⚡ [WCT:TIER1_ATOMIC_SUCCESS] taskId=" + taskId + " -> display=" + targetDisplayId
                            + " mode=" + windowingMode + (place != null ? " bounds=" + place.toShortString() : ""));
                    return Json.put(Json.put(res, "ok", true), "tier", "wct_atomic");
                }
            } catch (Throwable t) {
                Log.warn("Daemon", "Tier 1 WCT move failed for taskId=" + taskId + ": " + t + "; falling back to Tier 2 (Plan B)");
            }
        }

        // Tier 2 (Plan B): ATM Binder moveRootTaskToDisplay + atomic WCT Windowing + Density Reset
        // A visible activity is given the display's full size by the move and its box right after: two relaunches (onDestroy) for an
        // app that often ends up at the size it had. Out of sight it is only asked at the end, about the final size. Not towards the phone.
        boolean hidden = targetDisplayId != 0 && relaunchesOnResize(atm, taskId) && setTaskHidden(taskId, true);
        boolean moveOk;
        try {
            moveOk = invokeVoid(atm, "moveRootTaskToDisplay", new Class[]{int.class, int.class}, taskId, targetDisplayId);
            if (!moveOk) {
                moveOk = execCommandOk("am display move-stack " + taskId + " " + targetDisplayId);
            }

            if (moveOk) {
                if (windowingMode > 0 || clearBounds || place != null) {
                    setTaskWindowing(taskId, windowingMode > 0 ? windowingMode : 1, clearBounds, place);
                }
                setTaskDensity(taskId, density); // with the move, not after it: the app then lays itself out once
            }
        } finally {
            if (hidden && !setTaskHidden(taskId, false)) {
                setTaskHidden(taskId, false); // an app must never stay invisible
            }
        }

        Log.info("Daemon", "⚡ [WCT:TIER2_BINDER_SUCCESS] taskId=" + taskId + " -> display=" + targetDisplayId
                + " ok=" + moveOk + " mode=" + windowingMode);
        return Json.put(Json.put(res, "ok", moveOk), "tier", "atm_binder");
    }

    // ActivityInfo.CONFIG_ORIENTATION | CONFIG_SCREEN_LAYOUT | CONFIG_SCREEN_SIZE | CONFIG_SMALLEST_SCREEN_SIZE
    private static final int RESIZE_CHANGES = 0x80 | 0x100 | 0x400 | 0x800;

    /** False also when unknown: such a task is moved in sight, as ever (a player that handles its resizes is not paused). */
    private static boolean relaunchesOnResize(Object atm, int taskId) {
        try {
            Object info = findTaskInfo(atm, taskId);
            Object top = info == null ? null : info.getClass().getField("topActivityInfo").get(info);
            return top != null && (top.getClass().getField("configChanges").getInt(top) & RESIZE_CHANGES) != RESIZE_CHANGES;
        } catch (Throwable t) {
            return false;
        }
    }

    private static boolean setTaskHidden(int taskId, boolean hidden) {
        return applyTaskTransaction(taskId, "setTaskHidden", (wct, token, wctClass, tokenClass) -> {
            wctClass.getMethod("setHidden", tokenClass, boolean.class).invoke(wct, token, hidden);
            return true;
        });
    }

    /**
     * Raises ({@code front}) or lowers a task within its display by id, in one WindowContainerTransaction. Lowering parks a
     * task that was just moved onto the phone screen UNDER whatever the user is using there (it is stopped, the user's app
     * is resumed again) and raising puts a background task on top without starting an activity — which `am start -n` cannot
     * do for a task whose top activity is not exported (a shell uid is refused: SecurityException "not exported").
     */
    public static JSONObject reorderTask(int taskId, boolean front) {
        JSONObject res = Json.obj("type", "task_reorder_result", "task_id", taskId, "front", front);
        boolean ok = applyTaskTransaction(taskId, "reorderTask", (wct, token, wctClass, tokenClass) -> {
            if (front) {
                try {
                    wctClass.getMethod("setFocusable", tokenClass, boolean.class).invoke(wct, token, true);
                } catch (Throwable ignored) {}
            }
            wctClass.getMethod("reorder", tokenClass, boolean.class).invoke(wct, token, front);
            return true;
        });
        Log.info("Daemon", "reorderTask: taskId=" + taskId + " front=" + front + " ok=" + ok);
        return Json.put(res, "ok", ok);
    }

    private static final int TRANSIT_TO_FRONT = 3;   // WindowManager.TRANSIT_TO_FRONT

    /**
     * Opens a task that is in the background — fullscreen, or as a freeform window at {@code box} — through a real window transition ({@code startNewTransition}) instead of a
     * bare transaction. HyperOS draws a freeform window at 0.7 through a transform on the task's surface; a transaction changes mode and
     * bounds but leaves that transform, so an app that came from the Workspace stood at 70 % in a corner of the phone. The system
     * resets the surface when a task OPENS (measured 2026-12-24, 4/4; changing the mode of a task already in front does not). The app is
     * not started: no intent, no lost state. A freeform window opened with its box appears there at once at the right scale; given its
     * mode and box one after the other it was drawn 1.43 times too large for ~400 ms first. The task has to be
     * behind something first ({@code park_task} / {@code task_reorder}).
     */
    public static JSONObject openTask(int taskId, Rect box) {
        JSONObject res = Json.obj("type", "open_task_result", "task_id", taskId);
        try {
            Object atm = Binders.activityTaskManager();
            Object token = atm != null ? findTaskToken(atm, taskId) : null;
            if (token == null) return Json.put(Json.put(res, "ok", false), "error", "task_token_null");
            Class<?> wctClass = Class.forName("android.window.WindowContainerTransaction");
            Class<?> tokenClass = Class.forName("android.window.WindowContainerToken");
            Object wct = wctClass.getDeclaredConstructor().newInstance();
            wctClass.getMethod("setWindowingMode", tokenClass, int.class).invoke(wct, token, box != null ? 5 : 1);
            wctClass.getMethod("setBounds", tokenClass, Rect.class).invoke(wct, token, box != null ? box : new Rect());
            wctClass.getMethod("reorder", tokenClass, boolean.class).invoke(wct, token, true);
            Object woc = invokeReturn(atm, "getWindowOrganizerController", new Class[0]);
            Object transition = Class.forName("android.window.IWindowOrganizerController")
                    .getMethod("startNewTransition", int.class, wctClass).invoke(woc, TRANSIT_TO_FRONT, wct);
            Log.info("Daemon", "openTask: taskId=" + taskId + " transition=" + (transition != null));
            return Json.put(res, "ok", transition != null);
        } catch (Throwable t) {
            Log.warn("Daemon", "openTask failed for taskId=" + taskId + ": " + Json.reason(t));
            return Json.put(Json.put(res, "ok", false), "error", Json.reason(t));
        }
    }

    /**
     * Parks a task on another display (the phone's own screen) so that it never shows there: the move and the lowering are
     * ONE daemon call. {@code moveRootTaskToDisplay} always puts the task on top of the target display (this is the only
     * move this device accepts: the token lookup of the atomic WCT reparent finds no display-area token), so a close that
     * moved the task and lowered it with a second round trip from the PC left the closed window's frame on the phone for
     * ~220 ms (field report 2026-10-17). Here the lowering follows the move inside the process, a few milliseconds later and
     * in one transaction with the density reset and the fullscreen mode — before the activity has drawn there.
     */
    public static JSONObject parkTask(int taskId, int displayId) {
        JSONObject res = Json.obj("type", "park_task_result", "task_id", taskId, "display_id", displayId);
        if (taskId <= 0) {
            return Json.put(Json.put(res, "ok", false), "error", "bad_args");
        }
        Object atm = Binders.activityTaskManager();
        if (atm == null) {
            return Json.put(Json.put(res, "ok", false), "error", "atm_null");
        }
        boolean moved = invokeVoid(atm, "moveRootTaskToDisplay", new Class[]{int.class, int.class}, taskId, displayId);
        if (!moved) {
            moved = execCommandOk("am display move-stack " + taskId + " " + displayId);
        }
        if (!moved) {
            return Json.put(Json.put(res, "ok", false), "error", "move_refused");
        }
        WctStep lower = (wct, token, wctClass, tokenClass) -> {
            try {
                wctClass.getMethod("setWindowingMode", tokenClass, int.class).invoke(wct, token, 1);
            } catch (Throwable ignored) {}
            try {
                wctClass.getMethod("setDensityDpi", tokenClass, int.class).invoke(wct, token, 0);
            } catch (Throwable ignored) {}
            wctClass.getMethod("reorder", tokenClass, boolean.class).invoke(wct, token, false);
            return true;
        };
        boolean lowered = applyTaskTransaction(taskId, "parkTask", lower);
        if (!lowered) {
            // the move may not have landed in the stack yet: once more
            try {
                Thread.sleep(20);
            } catch (InterruptedException ignored) {}
            lowered = applyTaskTransaction(taskId, "parkTask", lower);
        }
        Log.info("Daemon", "parkTask: taskId=" + taskId + " -> display=" + displayId + " lowered=" + lowered);
        return Json.put(Json.put(res, "ok", true), "lowered", lowered);
    }

    public static boolean setTaskDensity(int taskId, int density) {
        boolean ok = applyTaskTransaction(taskId, "setTaskDensity", (wct, token, wctClass, tokenClass) -> {
            boolean applied = false;
            try {
                wctClass.getMethod("setDensityDpi", tokenClass, int.class).invoke(wct, token, density);
                applied = true;
            } catch (NoSuchMethodException nsme) {
                Log.warn("Daemon", "setDensityDpi not found on WCT (per-task density needs Android 12+); not applied");
            }
            return applied;
        });
        if (ok) Log.info("Daemon", "setTaskDensity: Applied density=" + density + " to taskId=" + taskId);
        return ok;
    }

    /**
     * Verilen Task ID'nin üst Activity'sinin DPI değişimini kendi karşılayıp karşılamadığını ve
     * SizeCompat modunda olup olmadığını denetler.
     */
    public static JSONObject taskDensityInfo(int taskId) {
        if (taskId < 0) {
            return Json.obj("type", "task_density_info", "ok", false, "error", "invalid_task_id");
        }
        try {
            Object atm = Binders.activityTaskManager();
            Object info = atm == null ? null : findTaskInfo(atm, taskId);
            if (info == null) {
                return Json.obj("type", "task_density_info", "ok", false, "task_id", taskId, "error", "task_not_found");
            }
            JSONObject res = Json.obj("type", "task_density_info", "ok", true, "task_id", taskId);
            try {
                Field topAiField = info.getClass().getField("topActivityInfo");
                Object ai = topAiField.get(info);
                if (ai != null) {
                    Field nameField = ai.getClass().getField("name");
                    Json.put(res, "activity", nameField.get(ai));
                    Field configChangesField = ai.getClass().getField("configChanges");
                    int configChanges = configChangesField.getInt(ai);
                    Json.put(res, "config_changes", configChanges);
                    // ActivityInfo.CONFIG_DENSITY = 0x1000
                    boolean handlesDensity = (configChanges & 0x1000) != 0;
                    Json.put(res, "handles_density", handlesDensity);
                }
            } catch (Throwable ignored) {}
            try {
                Field sizeCompatField = info.getClass().getField("topActivityInSizeCompat");
                Json.put(res, "in_size_compat", sizeCompatField.getBoolean(info));
            } catch (Throwable ignored) {}
            try {
                Field configField = info.getClass().getField("configuration");
                Object config = configField.get(info);
                if (config != null) {
                    Field densityDpiField = config.getClass().getField("densityDpi");
                    Json.put(res, "density_dpi", densityDpiField.getInt(config));
                }
            } catch (Throwable ignored) {}
            return res;
        } catch (Throwable t) {
            return Json.obj("type", "task_density_info", "ok", false, "task_id", taskId, "error", Json.reason(t));
        }
    }

    /**
     * Android'in yerel SizeCompat yenileme mekanizmasını çalıştırır (Android 11 - 16 uyumlu):
     * Activity durumu (savedInstanceState / icicle) korunur, süreç hedef ekranın güncel DPI'ı ile yeniden başlatılır.
     * YouTube gibi configChanges={density} dinleyip View ağacını re-inflate etmeyen uygulamaları düzeltir.
     */
    public static boolean restartTaskTopActivity(int taskId) {
        if (taskId < 0) return false;
        try {
            Object atm = Binders.activityTaskManager();
            if (atm == null) return false;

            Object token = findTaskToken(atm, taskId);
            if (token == null) {
                Log.warn("Daemon", "restartTaskTopActivity: WindowContainerToken bulunamadı, taskId=" + taskId);
                return false;
            }

            // Katman 1: Android 12+ (API 31 - 16) ve Android 11 — ITaskOrganizerController.restartTaskTopActivityProcessIfVisible(token)
            try {
                Object toc = null;
                Object woc = invokeReturn(atm, "getWindowOrganizerController", new Class[0]);
                if (woc != null) {
                    toc = invokeReturn(woc, "getTaskOrganizerController", new Class[0]);
                }
                if (toc == null) {
                    toc = invokeReturn(atm, "getTaskOrganizerController", new Class[0]);
                }
                if (toc != null) {
                    Class<?> tokenClass = Class.forName("android.window.WindowContainerToken");
                    Method restartMethod = toc.getClass().getMethod("restartTaskTopActivityProcessIfVisible", tokenClass);
                    restartMethod.invoke(toc, token);
                    Log.info("Daemon", "restartTaskTopActivity (ITaskOrganizerController) başarıyla tetiklendi, taskId=" + taskId);
                    return true;
                }
            } catch (NoSuchMethodException nsme) {
                Log.info("Daemon", "ITaskOrganizerController.restartTaskTopActivityProcessIfVisible bulunamadı, Katman 2 deneniyor");
            } catch (Throwable t) {
                Log.info("Daemon", "ITaskOrganizerController restart denemesi: " + t.getMessage());
            }

            // Katman 2: Android 11 (API 30) — ActivityTaskManagerService.restartActivityProcessIfVisible(IBinder)
            try {
                IBinder binderToken = null;
                if (token instanceof IBinder) {
                    binderToken = (IBinder) token;
                } else {
                    try {
                        Method asBinder = token.getClass().getMethod("asBinder");
                        binderToken = (IBinder) asBinder.invoke(token);
                    } catch (Throwable ignored) {
                        try {
                            Field f = token.getClass().getDeclaredField("mRealToken");
                            f.setAccessible(true);
                            Object realToken = f.get(token);
                            if (realToken instanceof IBinder) binderToken = (IBinder) realToken;
                            else if (realToken != null) {
                                binderToken = (IBinder) realToken.getClass().getMethod("asBinder").invoke(realToken);
                            }
                        } catch (Throwable ignored2) {}
                    }
                }

                if (binderToken != null) {
                    try {
                        Method m = atm.getClass().getMethod("restartActivityProcessIfVisible", IBinder.class);
                        m.invoke(atm, binderToken);
                        Log.info("Daemon", "restartTaskTopActivity (Android 11 ATMS.restartActivityProcessIfVisible) başarıyla tetiklendi, taskId=" + taskId);
                        return true;
                    } catch (NoSuchMethodException ignored) {}
                }
            } catch (Throwable t11) {
                Log.info("Daemon", "Katman 2 (Android 11) denemesi: " + t11.getMessage());
            }

            return false;
        } catch (Throwable t) {
            Log.warn("Daemon", "restartTaskTopActivity başarısız (taskId=" + taskId + "): " + Json.reason(t));
            return false;
        }
    }

    /**
     * Starts {@code component} as a NEW freeform task on {@code displayId} at {@code bounds}: `am start --windowingMode 5`
     * plus the launch bounds HyperOS's `am` cannot take ("Unknown option --activity-launch-bounds"). The bounds are what
     * keep it freeform: a start without initial bounds takes the windowing mode LaunchParamsPersister remembered for the
     * component, and on HyperOS that record is only ever written for FULLSCREEN (Task.saveLaunchingStateIfNeeded skips
     * freeform unless its desktop mode is on). So an app once seen fullscreen on the Workspace display came back
     * fullscreen on every later start, whatever `--windowingMode` said (device 2026-10-29: `FDST freefrom to full...`
     * right after the task was created freeform). Same call as `am start`: IActivityManager as the shell, user 0.
     */
    public static JSONObject startFreeform(int displayId, Rect bounds, String component) {
        JSONObject res = Json.obj("type", "start_freeform_result", "ok", false, "display_id", displayId);
        ComponentName cn = component == null ? null : ComponentName.unflattenFromString(component);
        if (displayId < 0 || bounds == null || cn == null) return Json.put(res, "error", "bad_args");
        try {
            Intent intent = new Intent().setComponent(cn)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            ActivityOptions options = ActivityOptions.makeBasic();
            options.setLaunchDisplayId(displayId);
            options.setLaunchBounds(bounds);
            ActivityOptions.class.getMethod("setLaunchWindowingMode", int.class).invoke(options, 5);
            Object am =Binders.service("activity", "android.app.IActivityManager$Stub");
            if (am == null) return Json.put(res, "error", "no_activity_manager");
            Method start = null;
            for (Method m : am.getClass().getMethods()) {
                if (m.getName().equals("startActivityAsUserWithFeature") && m.getParameterTypes().length == 12) start = m;
            }
            if (start == null) return Json.put(res, "error", "no_start_method");
            int code = (Integer) start.invoke(am, null, ShellContext.PACKAGE, null, intent, null, null, null, 0, 0, null,
                    options.toBundle(), 0);
            // ActivityManager.START_SUCCESS (0) and the "brought to front" results are >= 0; failures are negative
            return Json.put(Json.put(res, "ok", code >= 0), "code", code);
        } catch (Throwable t) {
            Log.warn("Daemon", "startFreeform " + component + " başarısız: " + Json.reason(t));
            return Json.put(res, "error", Json.reason(t));
        }
    }

    /**
     * Restores a HyperOS/MIUI freeform task from mini mode (scale ~0.227x, mMode=1) back to normal freeform mode.
     * SystemUI only registers an InputMonitor on Display 0. When a tap is delivered to the mini window's
     * visual position on Display 0, MiuiFreeformModeMiniStateHandler.singleTap is triggered,
     * expanding the task back to full freeform size.
     */
    public static boolean restoreMiniTask(int taskId) {
        if (taskId <= 0) return false;
        try {
            String dump = execCommand("dumpsys activity service com.android.systemui/.SystemUIService WMShell dump");
            if (dump != null && !dump.isEmpty()) {
                int taskIdx = dump.indexOf("mTaskId=" + taskId);
                if (taskIdx >= 0) {
                    int nextTaskIdx = dump.indexOf("MiuiFreeformModeTaskInfo", taskIdx + 10);
                    String block = nextTaskIdx > taskIdx ? dump.substring(taskIdx, nextTaskIdx) : dump.substring(taskIdx);

                    int cx = -1;
                    int cy = -1;

                    Matcher mCx = Pattern.compile("folmeCenterX=([\\d.]+)").matcher(block);
                    Matcher mCy = Pattern.compile("destinationActualTopY=([\\d.]+)").matcher(block);
                    Matcher mH = Pattern.compile("folmeHeight=([\\d.]+)").matcher(block);
                    if (mCx.find() && mCy.find()) {
                        cx = (int) Float.parseFloat(mCx.group(1));
                        float h = mH.find() ? Float.parseFloat(mH.group(1)) : 200f;
                        cy = (int) (Float.parseFloat(mCy.group(1)) + h / 2f);
                    } else {
                        Matcher mBounds = Pattern.compile("smallWindowBounds=\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]").matcher(block);
                        if (mBounds.find()) {
                            int l = Integer.parseInt(mBounds.group(1));
                            int t = Integer.parseInt(mBounds.group(2));
                            int r = Integer.parseInt(mBounds.group(3));
                            int b = Integer.parseInt(mBounds.group(4));
                            cx = (l + r) / 2;
                            cy = (t + b) / 2;
                        }
                    }

                    if (cx > 0 && cy > 0) {
                        Log.info("Daemon", "restoreMiniTask: triggering tap on display 0 at (" + cx + ", " + cy + ") for taskId=" + taskId);
                        execCommand("input -d 0 tap " + cx + " " + cy);
                        return true;
                    }
                }
            }
            // No position in the dump: a guessed point would tap whatever the phone shows there, so nothing is sent.
            Log.warn("Daemon", "restoreMiniTask: mini window position not found for taskId=" + taskId + "; no tap");
            return false;
        } catch (Throwable t) {
            Log.error("Daemon", "restoreMiniTask failed for taskId=" + taskId + ": " + t.getMessage());
            return false;
        }
    }
}
