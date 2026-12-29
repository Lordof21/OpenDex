"""The phone's apps that OpenDeX has open: on this PC or on the phone itself, and the way from one
to the other. OpenDeX's backend does the work; here is only what the phone has to know of it."""
from __future__ import annotations

import asyncio
import hashlib
import logging
from collections.abc import Callable
from io import BytesIO
from typing import TYPE_CHECKING, Any

from .protocol import SLOW_REPLY_MS, Problem

if TYPE_CHECKING:
    from .app_names import AppNames
    from .backend_client import Backend

log = logging.getLogger(__name__)

MOST = 30
SETTLE_S = 0.3                                 # opening one window is a handful of events
MOVE_S = SLOW_REPLY_MS / 1_000 - 0.5           # so that the phone hears of it and need not guess
ICON = 144                                     # pixels; the phone shows 48 dp
SLOT = 64                                      # characters of a picture's name

# After one of these the list may be another one. The backend has no event for "a window was
# opened", but every window has a display, and what has the focus there is told.
NEWS = frozenset((
    "device_display_added", "device_display_removed", "device_task_focused", "device_task_removed",
    "window_app_closed", "window_app_restored", "app_handoff_to_phone", "app_handoff_resolved",
    "app_reclaim_result", "workspace_task_added", "workspace_task_removed",
    "workspace_task_returned", "task_popout_result", "task_dock_result",
))
UNLOCKED = frozenset(("app_lock_resolved", "app_lock_cancelled", "app_lock_timeout"))

# OpenDeX's own windows, such as the one that shows the phone's screen: nothing that could be on the phone.
OWN = "com.opendex."


class Devret:
    """Belongs to the event loop. `tell` is called when a phone that looks at the list needs a new
    one."""

    def __init__(self, backend: Backend, names: AppNames, tell: Callable[[], None]) -> None:
        self._backend = backend
        self._names = names
        self._tell = tell
        self._phone = ""                       # the ANDROID_ID of the one that OpenDeX works with
        self._lost = False                     # it is being connected again, which takes a while
        self._weak = False                     # it is there and does not answer
        self._devices: dict[str, Any] = {}     # what OpenDeX last said about its phones
        self._asking: set[str] = set()         # windows whose app waits behind its own lock
        self._settling: asyncio.TimerHandle | None = None
        backend.listeners.append(self)

    @property
    def state(self) -> str:
        """`opendex` in the phone's `state`."""
        state = self._backend.state
        return "reconnecting" if self._lost and state == "running" else state

    def works_with(self, phone: str) -> bool:
        """Whether OpenDeX is connected with this one of the two phones that may be here."""
        return bool(phone) and self._phone == phone

    def about(self, phone: str) -> dict[str, Any]:
        """What works between OpenDeX and this phone, for its `state`. Nothing while OpenDeX is closed."""
        if self._backend.state != "running":
            return {}
        return {
            "phone": self._place_of(phone), "helper": self._devices.get("helper") or "ok",
            "stuck": self._devices.get("stuck") or 0,
        }

    def _place_of(self, phone: str) -> str:
        if self._phone and self._phone != phone:
            return "other"
        if self._lost:
            return "lost"
        if self._devices.get("session") == "binding":
            return "connecting"
        if not self._phone:
            waits = any(one.get("state") == "unauthorized" for one in self._devices.get("devices", ()))
            return "waiting_permission" if waits else "none"
        return "weak" if self._weak else "ready"

    # --- what the backend tells ---

    async def joined(self) -> None:
        """A repair that is going on just now cannot be seen here: a move then says `ok: false`."""
        state = await self._backend.read("/devices/state")
        self._phone = state["active_android_id"] or ""
        self._devices, self._weak = state, False
        self._lost = state.get("session") == "lost"
        self._settle()

    def heard(self, name: str, about: dict[str, Any]) -> None:
        if name == "device_lost":
            self._lost, self._weak = about["reason"] == "transport", False
            if not self._lost:
                self._phone = ""
        elif name in ("device_connected", "device_reconnected"):
            self._lost = False
            self._phone = about["android_id"] or ""
        elif name == "link_quality":
            self._weak = about["weak"] is True
            return
        elif name == "devices_changed":
            self._devices = about
            if self._phone == (about["active_android_id"] or ""):
                return                         # some other phone came or went
            self._lost = False
            self._phone = about["active_android_id"] or ""
        elif name == "app_lock_pending":
            self._asking.add(about.get("window_id") or "")
        elif name in UNLOCKED:
            self._asking.discard(about.get("window_id") or "")
        elif name not in NEWS:
            return
        self._settle()

    def left(self) -> None:
        self._phone = ""
        self._lost = self._weak = False
        self._devices = {}
        self._asking.clear()
        self._settle()

    def _settle(self) -> None:
        if self._settling is None:
            self._settling = asyncio.get_running_loop().call_later(SETTLE_S, self._settled)

    def _settled(self) -> None:
        self._settling = None
        self._tell()

    # --- what a phone wants ---

    async def look(self, phone: str) -> dict[str, Any] | None:
        """The fields of the message `devret`; None while the phone's list is the best there is."""
        if self._lost:
            return None
        if self._phone != phone:
            return {"phone": "other" if self._phone else "none", "items": []}
        try:
            windows = await self._apps()
        except Problem as problem:
            log.info("no list of windows: %s", problem.code)
            return None
        await self._names.learn({window["package"] for window in windows})
        self._asking &= {window["window_id"] for window in windows}
        front = _front(windows)
        return {"phone": "this", "items": [
            {
                "id": window["window_id"], "package": window["package"],
                "name": self._names.of(window["package"]),
                "where": "phone" if window["handoff_to_phone"] else "pc",
                "front": window is front, "locked": window["window_id"] in self._asking,
                "icon": slot_of(window["package"]),
            }
            for window in windows[:MOST]
        ]}

    async def _apps(self) -> list[dict[str, Any]]:
        windows = await self._backend.read("/windows")
        return [window for window in windows if not window["package"].startswith(OWN)]

    async def names(self, phone: str) -> dict[str, str]:
        """The apps with a window here, by the names they have there; none that has two."""
        devret = await self.look(phone)
        apps = [app for app in devret["items"] if app["where"] == "pc"] if devret else []
        names = [app["name"] for app in apps]
        return {app["name"]: app["id"] for app in apps if names.count(app["name"]) == 1}

    async def icon(self, package: str) -> bytes | None:
        try:
            png = await self._backend.picture(f"/apps/icon-v2/{package}")
            return await asyncio.to_thread(_shrink, png)
        except (Problem, OSError):             # OSError: Pillow does not know what it is
            return None

    async def move(self, phone: str, window: str, to: str) -> None:
        """Returns when the app is there. Otherwise it has stayed where it was."""
        self._check(phone)
        if window in self._asking:
            raise Problem("app_locked")
        path = "/windows/handoff" if to == "phone" else "/windows/reclaim"
        answer = await self._backend.change(
            path, {"window_id": window}, otherwise="handoff_failed", within=MOVE_S)
        if answer["ok"] is not True:           # with a 200: a repair going on, an app behind a lock
            raise Problem("handoff_failed")

    async def go(self, phone: str) -> None:
        """Brings the app in front to the phone. Whoever locks the PC afterwards does so only when
        this returns."""
        self._check(phone)
        front = _front(await self._apps())
        if front is None:
            raise Problem("no_window")
        await self.move(phone, front["window_id"], "phone")

    async def press(self, phone: str, window: str, key: str) -> None:
        """A key of Android's own bar, by the backend's name for it."""
        self._check(phone)
        await self._backend.change(
            "/input/key", {"window_id": window, "kind": "keycode", "key": key}, otherwise="timeout")

    async def light_up(self, phone: str) -> None:
        """OpenDeX may have switched the phone's screen off; a touchpad needs it. The backend knows
        whether there is anything to do."""
        if self._phone != phone or self._lost:
            return
        try:
            await self._backend.change("/device/display-power", {"on": True}, otherwise="timeout")
        except Problem as problem:
            log.info("the phone's screen: %s", problem.code)

    def _check(self, phone: str) -> None:
        if self._backend.state != "running":
            raise Problem("opendex_off")
        if self._lost:
            raise Problem("phone_reconnecting")
        if self._phone != phone:
            raise Problem("other_phone" if self._phone else "no_window")


def _front(windows: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The app that whoever sits at the PC is using, or has used last."""
    here = [
        window for window in windows if not window["handoff_to_phone"] and not window["minimized"]
    ]
    return max(here, key=lambda window: (window["focused"], window["z_index"]), default=None)


def slot_of(package: str) -> str:
    """The name of its picture. A package may be longer than such a name."""
    name = f"icon:{package}"
    return name if len(name) <= SLOT else f"icon:{hashlib.sha256(name.encode()).hexdigest()[:16]}"


def _shrink(png: bytes) -> bytes:
    from PIL import Image                      # 10 MB that a touchpad never needs

    with Image.open(BytesIO(png)) as icon:
        icon.thumbnail((ICON, ICON))
        small = BytesIO()
        icon.save(small, "PNG")
    return small.getvalue()
