"""DeviceDaemonClient, tasks and displays: moving, windowing, density, geometry, lookups."""
from __future__ import annotations

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    pass

from .constants import (
    _PACKAGE_RE, log,
)
from .wire import _flag, _numeric_id


class TasksMixin:
    async def set_display_density(self, display_id: int | str, density: int) -> bool:
        """Sets display density via sub-millisecond Binder IPC in the daemon."""
        return await self._send_rpc(f"set_density {int(display_id)} {int(density)}", "set_density")

    async def task_density_info(self, task_id: int | str) -> dict[str, Any] | None:
        """Task'ın ActivityInfo ve Configuration bilgilerini sorgular."""
        resp = await self._send_rpc_full(f"task_density_info {int(task_id)}", "task_density_info", timeout=2.0)
        return resp if resp and resp.get("ok") else None

    async def move_task_wct(
        self,
        task_id: int | str,
        target_display_id: int | str,
        mode: int = 1,
        clear_bounds: bool = False,
        bounds: tuple[int, int, int, int] | None = None,
        density: int = 0,
    ) -> bool:
        """Atomically moves a task to a target display, sets its windowing mode, places/clears
        its bounds, and reorders focus in a single VSYNC transaction via WindowContainerTransaction. ``density``: the one the task gets there (0: the display's own; an
        older jar ignores it and the caller's own density write follows).
        """
        if not self.is_connected:
            return False
        task, display = _numeric_id(task_id), _numeric_id(target_display_id)
        if task is None or display is None:
            return False

        if bounds is not None:
            bounds_arg = ",".join(str(int(v)) for v in bounds)
        else:
            bounds_arg = "true" if clear_bounds else "false"

        cmd = f"move_task_wct {task} {display} {int(mode)} {bounds_arg}" + (f" {int(density)}" if density else "")
        res = await self._send_rpc_full(cmd, "move_task_wct", timeout=3.5)
        log.info("⚡ [OpenDexDaemon:WCT_RPC_RESULT] cmd='%s' -> response=%s", cmd, res)
        return bool(res and res.get("ok", False))

    async def move_task_to_display(self, task_id: int | str, display_id: int | str) -> bool:
        """Moves a task to a virtual/physical display via ActivityTaskManager Binder IPC.

        Uses in-process Binder call `moveRootTaskToDisplay` in OpenDexDaemon, bypassing
        shell process fork overhead (~100-200ms -> ~1-2ms).
        """
        if not self.is_connected:
            return False
        # Integers only: "7;exec" must be refused, not filtered down to task 7 (the wrong task would move). Callers fall back to adb.
        try:
            task, display = int(task_id), int(display_id)
        except (TypeError, ValueError):
            raise ValueError(f"task and display ids must be integers, got {task_id!r} / {display_id!r}") from None
        return await self._send_rpc(f"move_task {task} {display}", "move_task")

    async def restart_task_activity(self, task_id: int | str) -> bool:
        """Invokes ITaskOrganizerController.restartTaskTopActivityProcessIfVisible(token)
        or ATMS.restartActivityProcessIfVisible via OpenDexDaemon Binder IPC.

        Re-inflates the top Activity's View tree under the target display's current layout XML
        (e.g., smoothly morphing tablet tab strip into mobile toolbar) in ~30ms without killing
        the process or losing state/backstack.
        """
        if not self.is_connected:
            return False
        task = _numeric_id(task_id)
        if task is None:
            return False
        res = await self._send_rpc_full(f"restart_task_activity {task}", "restart_task_activity", timeout=2.5)
        log.info("🔄 [OpenDexDaemon:RESTART_TASK_ACTIVITY] taskId=%s -> %s", task, res)
        return bool(res and res.get("ok", False))

    async def restore_mini_task(self, task_id: int | str) -> bool:
        """Restores a HyperOS mini-floating task by triggering Display 0 tap via daemon."""
        if not self.is_connected or not self.supports("restore_mini_task"):
            return False
        task = _numeric_id(task_id)
        if task is None:
            return False
        res = await self._send_rpc_full(f"restore_mini_task {task}", "restore_mini_task", timeout=2.5)
        log.info("🪄 [OpenDexDaemon:RESTORE_MINI_TASK] taskId=%s -> %s", task, res)
        return bool(res and res.get("ok", False))

    async def start_freeform(self, display_id: int | str, bounds: tuple[int, int, int, int], component: str) -> bool:
        """Starts ``component`` as a freeform task on ``display_id`` at ``bounds`` (Android px) — `am start --windowingMode 5`
        with the launch bounds HyperOS's `am` cannot pass. Only with bounds does the start ignore the windowing mode Android
        remembered for the app (HyperOS remembers only FULLSCREEN, so an app once fullscreen on the Workspace display came
        back fullscreen on every start). False while disconnected, with an older jar or when the start was refused."""
        display = _numeric_id(display_id)
        if display is None or not component or " " in component or not self.supports("start_freeform"):
            return False
        box = ",".join(str(int(v)) for v in bounds)
        res = await self._send_rpc_full(f"start_freeform {display} {box} {component}", "start_freeform", timeout=3.5)
        if res and not res.get("ok", False):
            log.info("🌱 [OpenDexDaemon:START_FREEFORM] %s -> %s", component, res)
        return bool(res and res.get("ok", False))

    async def reorder_task(self, task_id: int | str, *, front: bool) -> bool:
        """Raises (`front`) or lowers a task within its display by id, with no activity start — one WindowContainerTransaction.
        Lowering parks a task just moved onto the phone screen UNDER whatever the user is using there; raising works for a
        task whose top activity `am start -n` cannot name (not exported: SecurityException for the shell uid). False while
        disconnected, with an older jar (no ``task_reorder``) or when the task is gone."""
        task = _numeric_id(task_id)
        if task is None or not self.supports("task_reorder"):
            return False
        res = await self._send_rpc_full(f"task_reorder {task} {'front' if front else 'back'}", "task_reorder", timeout=2.5)
        return bool(res and res.get("ok", False))

    async def open_task(self, task_id: int | str, bounds: tuple[int, int, int, int] | None = None) -> bool:
        """Opens a BACKGROUND task fullscreen, or as a freeform window at ``bounds`` (Android px), through a real window transition (no intent). The only thing that drops the 0.7 surface
        transform HyperOS leaves on a task that was a freeform window. False with an older jar or when it was refused."""
        task = _numeric_id(task_id)
        if task is None or not self.supports("open_task"):
            return False
        box = " " + ",".join(str(int(v)) for v in bounds) if bounds is not None else ""
        res = await self._send_rpc_full(f"open_task {task}{box}", "open_task", timeout=2.5)
        return bool(res and res.get("ok", False))

    async def park_task(self, task_id: int | str, display_id: int | str = 0) -> dict[str, Any] | None:
        """Moves a task onto a display AND lowers it in one daemon call, so it never shows there (the close of a window parks
        the app on the phone: a separate lowering from the PC left the closed window's frame on the phone for ~220 ms). The
        reply: ``ok`` (the move was accepted) and ``lowered`` (the task is below the phone's other tasks). None: the jar has no
        `park_task`, the daemon is disconnected or the ids are not numbers — the caller falls back to move + `reorder_task`."""
        task, display = _numeric_id(task_id), _numeric_id(display_id)
        if task is None or display is None or not self.supports("park_task"):
            return None
        res = await self._send_rpc_full(f"park_task {task} {display}", "park_task", timeout=3.5)
        log.info("📥 [OpenDexDaemon:PARK_TASK] taskId=%s -> display=%s: %s", task, display, res)
        return res

    async def get_task_geometry(self, task_id: int | str) -> dict[str, Any] | None:
        """Queries in-memory TaskInfo bounds directly from ActivityTaskManager via Binder IPC.

        Eliminates the ~200ms `dumpsys activity activities` shell execution overhead, returning in ~1-2ms:
            {
                "ok": True,
                "task_id": 142,
                "bounds": [left, top, right, bottom],
                "app_bounds": [left, top, right, bottom],  # optional
            }

        Only geometry is returned: Workspace tasks are never cropped or padded, so the daemon no longer derives
        caption/inset values.
        """
        task = _numeric_id(task_id)
        if task is None:
            return None
        resp = await self._send_rpc_full(f"get_task_geometry {task}", "get_task_geometry", timeout=2.0)
        if resp and resp.get("ok"):
            return resp
        return None

    async def set_task_density(self, task_id: int | str, density: int) -> bool:
        """Sets isolated densityDpi Configuration override on a task via WindowContainerTransaction."""
        if not self.is_connected:
            log.warning("⚠️ [OpenDexDaemon] Cannot set task density: daemon not connected")
            return False
        return await self._send_rpc(f"set_task_density {int(task_id)} {int(density)}", "task_dpi")

    async def find_task(self, package: str, display_id: int | str | None = None) -> dict[str, Any] | None:
        """{found, task_id, display, mode, num_activities, top, base, visible}; None when the daemon cannot answer."""
        if not _PACKAGE_RE.fullmatch(package or ""):
            return None
        cmd = f"find_task {package}"
        if display_id is not None and str(display_id).strip() != "":
            if not str(display_id).strip().isdigit():
                return None
            cmd += f" {int(display_id)}"
        return await self._read("find_task", cmd, timeout=2.0)

    async def task_info(self, task_id: int | str) -> dict[str, Any] | None:
        if not str(task_id).strip().isdigit():
            return None
        return await self._read("task_info", f"task_info {int(task_id)}", timeout=2.0)

    async def assist_content(self, task_id: int | str) -> dict[str, Any] | None:
        """What the app of `task_id` says it is showing (its AssistContent, the call a system assistant makes): ``{web_uri,
        structured, intent}`` — YouTube answers the watch URL and ``{"@videoId", "@videoTimeStamp", "@isPlayerMinimized" …}``.
        Read over Binder inside the daemon (AssistReader.java): no UI is touched. None when the daemon (an older jar) or the
        app does not answer."""
        if not str(task_id).strip().isdigit():
            return None
        return await self._read("assist_content", f"assist_content {int(task_id)}", timeout=3.0)

    async def app_locks(self, packages: list[str]) -> dict[str, bool] | None:
        """{package: does the user keep it behind the phone's app lock} — HyperOS's own list. A package it could not read is missing; None
        when the phone has no such list we can read, or with an older jar."""
        names = [p for p in packages if _PACKAGE_RE.fullmatch(p or "")]
        if not names or not self.supports("app_lock_get"):
            return None
        resp = await self._read("app_lock_get", "app_lock_get " + " ".join(names), timeout=2.0)
        apps = resp.get("apps") if resp and resp.get("supported") else None
        return {str(k): v for k, v in apps.items() if isinstance(v, bool)} if isinstance(apps, dict) else None

    async def top_activities(self) -> list[dict[str, Any]] | None:
        """[{task, display, visible, top: "pkg/.Activity"}] of every root task."""
        resp = await self._read("top_activities", "top_activities", timeout=2.0)
        tasks = resp.get("tasks") if resp else None
        return tasks if isinstance(tasks, list) else None

    async def focus(self) -> dict[str, Any] | None:
        """The focused task's {displayId, taskId, package, activity} (get_focus)."""
        if not self.supports("get_focus"):
            return None
        resp = await self._send_rpc_full("get_focus", "get_focus", timeout=2.0)
        return resp if resp and resp.get("type") == "focus_update" else None

    async def tasks(self) -> list[dict[str, Any]] | None:
        """Every leaf task [{id, display, visible, package?}] — fresh (tasks_list), and the pushed cache is refreshed."""
        if not self.supports("tasks_list"):
            return None
        resp = await self._send_rpc_full("tasks_list", "tasks_list", timeout=2.0)
        tasks = resp.get("tasks") if resp and resp.get("ok") else None
        return tasks if isinstance(tasks, list) else None

    # ------------------------------------------------------------------ tasks / bluetooth

    async def request_tasks_snapshot(self) -> bool:
        """Asks for a fresh task snapshot. Like every tasks_update, the reply is cached and emitted as
        `device_tasks_update` — callers consume that event, not this return value."""
        if not self.supports("tasks_list"):
            return False
        return await self._send_rpc_full("tasks_list", "tasks_list", timeout=2.0) is not None

    async def set_task_windowing(
        self, task_id: int | str, mode: int, clear_bounds: bool = False, bounds: tuple[int, int, int, int] | None = None,
    ) -> bool:
        """Sets a task's windowing mode (1=fullscreen, 5=freeform) via WindowContainerTransaction — the task's REQUESTED
        mode, which survives a move to another display. `clear_bounds` clears its override bounds; `bounds` places it
        (Android px) in the same transaction — only when the daemon advertises ``set_task_windowing_bounds`` (an older
        jar would set the mode alone; the caller then places the task itself). False when the daemon could not apply it:
        there is no shell equivalent (`am task` has only lock / resizeable / resize / focus)."""
        if bounds is not None and self.supports("set_task_windowing_bounds"):
            arg = ",".join(str(int(v)) for v in bounds)
        else:
            arg = _flag(clear_bounds)
        return await self._command(f"set_task_windowing {task_id} {mode} {arg}", "task_win")
