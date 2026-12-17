package com.opendex.tools.daemon;

import android.content.ComponentName;
import android.graphics.Rect;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONObject;
import com.opendex.tools.Binders;
import com.opendex.tools.Json;
import com.opendex.tools.Log;

import org.json.JSONArray;
import org.json.JSONObject;
import java.lang.reflect.Field;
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

/** Reading tasks from ActivityTaskManager: focus, lists, lookups, geometry. */
public final class TaskLookup {

    private TaskLookup() {}

    public static JSONObject getFocusedWindowJson() {
        Object atm = Binders.activityTaskManager();

        // Preferred path: query the focused task directly. Own try/catch —
        // if this reflection path throws (different field/return shape on
        // some OEM), it must NOT take down the proven fallback below with it.
        try {
            JSONObject focus = focusJson(invokeReturn(atm, "getFocusedRootTaskInfo", new Class[0]));
            if (focus != null) return focus;
        } catch (Throwable ignored) {}

        // Fallback: the first visible root task.
        try {
            for (Object task : rootTasks(atm)) {
                if (task != null && task.getClass().getField("visible").getBoolean(task)) {
                    JSONObject focus = focusJson(task);
                    if (focus != null) return focus;
                }
            }
        } catch (Throwable ignored) {}
        return Json.obj("type", "focus_update", "displayId", 0, "package", "", "taskId", -1);
    }

    /** focus_update for a TaskInfo, or null when there is no task / no top activity. */
    public static JSONObject focusJson(Object task) throws Exception {
        if (task == null) return null;
        ComponentName cn = (ComponentName) task.getClass().getField("topActivity").get(task);
        if (cn == null) return null;
        return new JSONObject().put("type", "focus_update")
                .put("displayId", task.getClass().getField("displayId").getInt(task))
                .put("taskId", task.getClass().getField("taskId").getInt(task))
                .put("package", cn.getPackageName()).put("activity", cn.getClassName());
    }

    /**
     * All root tasks. Some Android 10/11 and OEM ROMs (MIUI/HyperOS, ColorOS) return a raw RootTaskInfo[] instead of a
     * List — Object[] does NOT implement Iterable, so a bare cast throws ClassCastException and silently kills every
     * caller (focus tracking, task lookup) on those devices. Empty list when unavailable.
     */
    public static List<?> rootTasks(Object atm) {
        List<?> tasks = listOf(invokeReturn(atm, "getAllRootTaskInfos", new Class[0]));
        // Android 10/11: the same information is ActivityManager.StackInfo from getAllStackInfos().
        if (tasks.isEmpty() && Build.VERSION.SDK_INT < 31) tasks = listOf(invokeReturn(atm, "getAllStackInfos", new Class[0]));
        return tasks;
    }

    /**
     * Every leaf task of every root task: [{id, display, visible, package?}] (tasks_update / tasks_list). Field
     * names: RootTaskInfo (API 31+) childTaskIds/childTaskNames, StackInfo (API 29–30) taskIds/taskNames. A name is
     * the task's root component "pkg/cls", or just a package, or "unknown" (ActivityTaskManagerService).
     */
    public static JSONArray rootTasksJson() throws Exception {
        Object atm = Binders.activityTaskManager();
        if (atm == null) throw new IllegalStateException("activity_task service unavailable");
        List<?> roots = rootTasks(atm);
        // A real device always has at least the home task: nothing at all means the read failed (reflection drift).
        // Reported as a failure, never as "every app is gone" — the backend closes windows on missing tasks.
        if (roots.isEmpty()) throw new IllegalStateException("no root tasks readable");
        JSONArray out = new JSONArray();
        for (Object root : roots) {
            if (root == null) continue;
            int displayId = intField(root, "displayId", -1);
            boolean visible = boolField(root, "visible");
            int[] ids = (int[]) firstField(root, "childTaskIds", "taskIds");
            String[] names = (String[]) firstField(root, "childTaskNames", "taskNames");
            for (int i = 0; ids != null && i < ids.length; i++) {
                JSONObject t = new JSONObject().put("id", ids[i]).put("display", displayId).put("visible", visible);
                String pkg = packageOfTaskName(names != null && i < names.length ? names[i] : null);
                if (pkg != null) t.put("package", pkg);
                out.put(t);
            }
        }
        return out;
    }

    public static String packageOfTaskName(String name) {
        if (name == null || name.isEmpty() || "unknown".equals(name)) return null;
        int slash = name.indexOf('/');
        return slash > 0 ? name.substring(0, slash) : name;
    }

    /**
     * The TaskInfo for {@code taskId}: direct lookup (getRootTaskInfo, then the OEM getTaskInfo) and, failing that, a
     * scan of all root tasks. ONE lookup order for every caller — token resolution and geometry used to search in
     * different orders and could disagree about which object "the task" was.
     */
    public static Object findTaskInfo(Object atm, int taskId) {
        Object info = invokeReturn(atm, "getRootTaskInfo", new Class[]{int.class}, taskId);
        if (info == null) info = invokeReturn(atm, "getTaskInfo", new Class[]{int.class}, taskId);
        if (info != null) return info;
        for (Object t : rootTasks(atm)) {
            if (t == null) continue;
            try {
                if (t.getClass().getField("taskId").getInt(t) == taskId) return t;
            } catch (Throwable ignored) {}
        }
        return null;
    }

    /** A task's WindowContainerToken (TaskInfo.token field, or getToken() on builds that hide it); null if not found. */
    public static Object findTaskToken(Object atm, int taskId) {
        Object info = findTaskInfo(atm, taskId);
        if (info == null) return null;
        try {
            return info.getClass().getField("token").get(info);
        } catch (Throwable ignored) {}
        try {
            return info.getClass().getMethod("getToken").invoke(info);
        } catch (Throwable ignored) {}
        return null;
    }

    public static JSONArray rectJson(Rect r) {
        return new JSONArray().put(r.left).put(r.top).put(r.right).put(r.bottom);
    }

    public static JSONObject taskGeometryError(int taskId, String error) {
        return Json.obj("type", "task_geometry_result", "ok", false, "task_id", taskId, "error", error);
    }

    public static JSONObject getTaskGeometry(int taskId) {
        if (taskId < 0) {
            return Json.obj("type", "task_geometry_result", "ok", false, "error", "invalid_task_id");
        }
        try {
            Object atm = Binders.activityTaskManager();
            if (atm == null) {
                return Json.obj("type", "task_geometry_result", "ok", false, "error", "atm_unavailable");
            }

            Object taskInfo = findTaskInfo(atm, taskId);
            if (taskInfo == null) return taskGeometryError(taskId, "task_not_found");

            Rect bounds = null;
            Rect appBounds = null;

            // 1. Try configuration.windowConfiguration (Standard AOSP 10+)
            try {
                Field fConfig = taskInfo.getClass().getField("configuration");
                Object config = fConfig.get(taskInfo);
                if (config != null) {
                    Field fWinConfig = config.getClass().getField("windowConfiguration");
                    Object winConfig = fWinConfig.get(config);
                    if (winConfig != null) {
                        try {
                            bounds = (Rect) winConfig.getClass().getMethod("getBounds").invoke(winConfig);
                        } catch (Throwable ignored) {}
                        try {
                            appBounds = (Rect) winConfig.getClass().getMethod("getAppBounds").invoke(winConfig);
                        } catch (Throwable ignored) {}
                        if (bounds == null) {
                            try {
                                Field fb = winConfig.getClass().getDeclaredField("mBounds");
                                fb.setAccessible(true);
                                bounds = (Rect) fb.get(winConfig);
                            } catch (Throwable ignored) {}
                        }
                        if (appBounds == null) {
                            try {
                                Field fab = winConfig.getClass().getDeclaredField("mAppBounds");
                                fab.setAccessible(true);
                                appBounds = (Rect) fab.get(winConfig);
                            } catch (Throwable ignored) {}
                        }
                    }
                }
            } catch (Throwable ignored) {}

            // 2. Try getWindowConfiguration() method directly on taskInfo
            if (bounds == null) {
                try {
                    Object winConfig = taskInfo.getClass().getMethod("getWindowConfiguration").invoke(taskInfo);
                    if (winConfig != null) {
                        try {
                            bounds = (Rect) winConfig.getClass().getMethod("getBounds").invoke(winConfig);
                        } catch (Throwable ignored) {}
                        if (appBounds == null) {
                            try {
                                appBounds = (Rect) winConfig.getClass().getMethod("getAppBounds").invoke(winConfig);
                            } catch (Throwable ignored) {}
                        }
                    }
                } catch (Throwable ignored) {}
            }

            // 3. Fallback to direct field 'bounds' if present
            if (bounds == null) {
                try {
                    Field fBounds = taskInfo.getClass().getField("bounds");
                    bounds = (Rect) fBounds.get(taskInfo);
                } catch (Throwable ignored) {}
            }

            if (bounds == null) return taskGeometryError(taskId, "bounds_not_found");

            JSONObject res = new JSONObject()
                    .put("type", "task_geometry_result")
                    .put("ok", true)
                    .put("task_id", taskId)
                    .put("bounds", rectJson(bounds));
            if (appBounds != null) res.put("app_bounds", rectJson(appBounds));
            putTaskDetails(res, taskInfo);
            return res;
        } catch (Throwable t) {
            Log.error("Daemon", "getTaskGeometry failed for taskId=" + taskId + ": " + t.getMessage());
            return taskGeometryError(taskId, t.getMessage());
        }
    }

    /** WindowConfiguration.getWindowingMode() of a TaskInfo (1 fullscreen, 5 freeform, …); -1 when unreadable. */
    public static int windowingMode(Object taskInfo) {
        try {
            Object config = taskInfo.getClass().getField("configuration").get(taskInfo);
            Object winConfig = config.getClass().getField("windowConfiguration").get(config);
            return (Integer) winConfig.getClass().getMethod("getWindowingMode").invoke(winConfig);
        } catch (Throwable t) {
            return -1;
        }
    }

    public static String componentText(Object taskInfo, String field) {
        try {
            ComponentName cn = (ComponentName) taskInfo.getClass().getField(field).get(taskInfo);
            return cn != null ? cn.flattenToShortString() : null;
        } catch (Throwable t) {
            return null;
        }
    }

    /** What `dumpsys activity activities <task>` was read for: display, windowing mode, activity count, top/base. */
    public static void putTaskDetails(JSONObject res, Object taskInfo) {
        if (taskInfo == null) return;
        int display = intField(taskInfo, "displayId", -1);
        if (display >= 0) Json.put(res, "display", display);
        int mode = windowingMode(taskInfo);
        if (mode >= 0) Json.put(res, "mode", mode);
        int activities = intField(taskInfo, "numActivities", -1);
        if (activities >= 0) Json.put(res, "num_activities", activities);
        Json.put(res, "top", componentText(taskInfo, "topActivity"));
        Json.put(res, "base", componentText(taskInfo, "baseActivity"));
        try { Json.put(res, "visible", taskInfo.getClass().getField("isVisible").getBoolean(taskInfo)); } catch (Throwable ignored) {}
    }

    /** The root task whose leaves include {@code taskId} (home, split screen: the leaf is not a root task itself). */
    public static Object rootContaining(Object atm, int taskId) {
        for (Object root : rootTasks(atm)) {
            int[] ids = root == null ? null : (int[]) firstField(root, "childTaskIds", "taskIds");
            for (int i = 0; ids != null && i < ids.length; i++) {
                if (ids[i] == taskId) return root;
            }
        }
        return null;
    }

    /** task_info: the details of one task (a nested leaf reports its root's), or {ok:false, error:"task_not_found"}. */
    public static JSONObject taskInfoJson(int taskId) {
        Object atm = Binders.activityTaskManager();
        Object info = atm == null || taskId < 0 ? null : findTaskInfo(atm, taskId);
        if (info == null && atm != null && taskId >= 0) info = rootContaining(atm, taskId);
        if (info == null) return Json.obj("type", "task_info", "ok", false, "task_id", taskId, "error", "task_not_found");
        JSONObject res = Json.obj("type", "task_info", "ok", true, "task_id", taskId);
        putTaskDetails(res, info);
        return res;
    }

    public static String packageOf(String flatComponent) {
        if (flatComponent == null) return null;
        int slash = flatComponent.indexOf('/');
        return slash > 0 ? flatComponent.substring(0, slash) : flatComponent;
    }

    /**
     * find_task <pkg> [display]: the most recent task of a package (root tasks come top-to-bottom, a root's leaves are
     * searched top-most first), on exactly that display when given. The reply carries task_info's details so one call
     * answers "which task, where, in what mode, how deep". {ok:true, found:false} when there is none — only an
     * unreadable task list is an error (the backend then falls back to its shell path).
     */
    public static JSONObject findTaskJson(String pkg, Integer displayId) {
        Object atm = Binders.activityTaskManager();
        List<?> roots = atm == null ? Collections.emptyList() : rootTasks(atm);
        if (roots.isEmpty()) return Json.obj("type", "find_task", "ok", false, "error", "no root tasks readable");
        for (Object root : roots) {
            if (root == null) continue;
            int display = intField(root, "displayId", -1);
            if (displayId != null && display != displayId) continue;
            int[] ids = (int[]) firstField(root, "childTaskIds", "taskIds");
            String[] names = (String[]) firstField(root, "childTaskNames", "taskNames");
            int match = -1;
            for (int i = ids == null ? -1 : ids.length - 1; i >= 0 && match < 0; i--) {
                if (pkg.equals(packageOfTaskName(names != null && i < names.length ? names[i] : null))) match = ids[i];
            }
            if (match < 0 && ids != null && ids.length == 1
                    && (pkg.equals(packageOf(componentText(root, "topActivity")))
                        || pkg.equals(packageOf(componentText(root, "baseActivity"))))) {
                match = ids[0];
            }
            if (match < 0) continue;
            JSONObject res = Json.obj("type", "find_task", "ok", true, "found", true, "task_id", match,
                    "display", display, "visible", boolField(root, "visible"));
            Object info = findTaskInfo(atm, match);
            putTaskDetails(res, info != null ? info : root);
            Json.put(res, "display", display); // the root's display is authoritative for a nested leaf
            return res;
        }
        return Json.obj("type", "find_task", "ok", true, "found", false);
    }

    /**
     * top_activities: the top activity of every root task [{task, display, visible, top}] — e.g. "is an OEM app-lock
     * screen up anywhere?", which used to take a full `dumpsys activity activities`.
     */
    public static JSONObject topActivitiesJson() {
        Object atm = Binders.activityTaskManager();
        List<?> roots = atm == null ? Collections.emptyList() : rootTasks(atm);
        if (roots.isEmpty()) return Json.obj("type", "top_activities", "ok", false, "error", "no root tasks readable");
        JSONArray out = new JSONArray();
        for (Object root : roots) {
            if (root == null) continue;
            out.put(Json.obj("task", intField(root, "taskId", -1), "display", intField(root, "displayId", -1),
                    "visible", boolField(root, "visible"), "top", componentText(root, "topActivity")));
        }
        return Json.obj("type", "top_activities", "ok", true, "tasks", out);
    }
}
