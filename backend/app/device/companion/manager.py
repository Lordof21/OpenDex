"""The companion itself: what is known about the phone's app now, and what is told to the interface."""
from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from opendex_remote import runs_here

from ...config import VENDOR_DIR
from ...events import Coalescer, EventBus, cancel_and_wait, spawn_background
from ...fs.adb_sync import AdbSync
from ...schemas.companion import CompanionAnswer, CompanionStatus
from ...storage import settings_db
from ..adb import Adb
from ..device_daemon_client import DeviceDaemonClient
from ..device_manager import DeviceManager
from ..remote_client import RemoteClient
from .rules import (
    RELEASE_APP,
    LATER_S,
    FITS,
    NotNow,
    Package,
    Job,
    decide,
    allowed,
    obstacle,
    _read_package,
)
from .install import InstallMixin
from .line import LineMixin
from .requests import RequestsMixin

log = logging.getLogger("app.device.companion")


class Companion(LineMixin, InstallMixin, RequestsMixin):
    def __init__(
        self, adb: Adb, daemon: Callable[[], DeviceDaemonClient], remote: RemoteClient, devices: DeviceManager, bus: EventBus,
        sync: AdbSync, *, app: str, phone: Callable[[], tuple[str | None, str | None]], vendor: Path = VENDOR_DIR,
        supported: bool = runs_here(),
    ) -> None:
        self._adb, self._daemon, self._remote, self._devices, self._bus, self._sync = adb, daemon, remote, devices, bus, sync
        self._app = app
        self._phone = phone                    # (serial, ANDROID_ID) of the phone that OpenDeX is connected to
        self._vendor = vendor
        self.supported = supported
        self._package: tuple[tuple[int, int], Package | None] | None = None      # (time, size) of the .apk that was hashed
        self._facts: dict[str, Any] | None = None
        self._state: str | None = None
        self._session = 0                      # when it began, in seconds; 0: there is none
        self._session_told = 0.0               # when the app last heard of it
        self._session_task: asyncio.Task | None = None
        self._answers: dict[str, Any] = {}
        self._job: Job | None = None
        self._cancelled = False
        self._unfinished: dict[str, Job] = {}  # ANDROID_ID → the job that a lost line ended
        self._starting = asyncio.Lock()
        self._recognizing = asyncio.Lock()
        self._remote_changed = asyncio.Event()
        self._told: dict[str, Any] | None = None
        self._paired: frozenset[str] = frozenset()
        self._strangers: tuple[Any, ...] | None = None    # the pairings that this phone's app has been compared with
        self._asleep = False
        self._tunnel_port = 5555               # where the phone's adbd listens, for the app's encrypted line
        self._wanted: dict[str, list[str]] = {}
        self.on_remote_change: Callable[[], None] = lambda: None
        self.on_unpaired: Callable[[str], None] = lambda _android_id: None    # the phone that OpenDeX is connected to
        self._was_running = False              # the control process, at the last news of it
        self._follow_remote = Coalescer(self._on_remote, "companion-remote")

    def start(self) -> None:
        if self.supported:
            self._remote.on_picked = self._picked
            self._remote.watch(self._remote_status_changed)

    @property
    def installed(self) -> bool:
        return bool(self._facts and self._facts["installed"])

    @property
    def keyboard_in_use(self) -> bool:
        """At the last look, the phone wrote with the app's keyboard instead of the user's own."""
        return bool(self._facts and self._facts.get("ime_current"))

    async def stop(self) -> None:
        self._follow_remote.cancel()
        await self._stop_telling()
        if self._job is not None:
            await cancel_and_wait(self._job.task)

    # --- what is there ---

    async def bundled(self) -> Package | None:
        """None when the .apk is missing or is not the one that the information file describes. A development build of the app
        is never compared with it, or OpenDeX would offer to replace the one with the other."""
        if self._app != RELEASE_APP:
            return None
        apk = self._vendor / "opendex-mobile.apk"
        try:
            stat = apk.stat()
        except OSError:
            return None
        seen = (stat.st_mtime_ns, stat.st_size)
        if self._package is None or self._package[0] != seen:
            self._package = seen, await asyncio.to_thread(_read_package, apk)
        return self._package[1]

    async def _look(self) -> dict[str, Any] | None:
        self._facts = await self._daemon().companion_state()
        return self._facts

    def _line_of(self, android_id: str | None) -> dict[str, Any] | None:
        """The paired phone as the remote control process sees it."""
        phones = (self._remote.status or {}).get("phones", [])
        return next((phone for phone in phones if phone["android_id"] == android_id), None) if android_id else None

    async def check(self) -> dict[str, Any]:
        """Looks at the phone anew and tells the interface what changed. A pairing whose app is gone ends here."""
        serial, android_id = self._phone()
        if not self.supported:
            return self.status(None)
        package = await self.bundled()
        facts = await self._look() if serial else None
        self._answers = await settings_db.get_companion_answers(android_id) if android_id else {}
        paired = android_id in self._remote.paired()
        self._state = decide(facts, package, paired, self._line_of(android_id))
        if self._state == "removed" and android_id is not None:
            await self._forget_pairing(android_id)
        return await self._tell()

    async def _tell(self) -> dict[str, Any]:
        status = self.status(await self.bundled())
        if status != self._told:
            self._told = status
            await self._bus.emit("companion_state", **status)
        return status

    def status(self, package: Package | None) -> dict[str, Any]:
        """The body of GET /companion; no key and nothing private."""
        if not self.supported:
            return CompanionStatus(supported=False).model_dump()
        _, android_id = self._phone()
        facts, job, process = self._facts, self._job, self._remote.status
        action = allowed(self._state, android_id in self._remote.paired())
        return CompanionStatus(
            supported=True,
            state="interrupted" if android_id is None and self._unfinished else self._state,
            action=action,
            obstacle=obstacle(facts, package) if action and self._state not in FITS else None,
            job=job.view() if job else None,
            installed=facts if facts and facts["installed"] else None,
            bundled=package and vars(package),
            brand=facts["brand"] if facts else None,
            answers=self._answers,
            reply_access=bool(facts and facts.get("reply_access")),
            phones=[{**phone, "this_device": phone["android_id"] == android_id} for phone in (process or {}).get("phones", [])],
            pairing=(process or {}).get("pairing"),
            remote="off" if process is None else "running",
        ).model_dump()

    # --- what happens around it ---

    async def on_ready(self, serial: str) -> None:
        """A phone's session is up. Nobody waits for this."""
        if not self.supported:
            return
        _, android_id = self._phone()
        if android_id is None:
            return
        self._strangers = None             # the app may be another one by now
        await self.recognize(android_id)
        await self.on_line(android_id)
        await self.tell_place(android_id)
        await self._resume(serial, android_id)
        await self._stop_telling()
        self._session_told = time.time()
        self._session = int(self._session_told)
        await self.tell_app()
        self._session_task = spawn_background(self._keep_telling(), "companion-session")

    # --- the phone's windows through the app (opendex_remote/tunnel.py) ---

    # A phone that was added by QR code: adb has not said yet which one it is, so it goes by its app's number.

    async def on_unbound(self) -> None:
        """The session ended. A job cannot go on without it; the next session looks at how far the phone got."""
        job = self._job
        if job is not None and job.running:
            await cancel_and_wait(job.task)
        self._facts = self._state = None
        await self._stop_telling()
        await self._tell()

    async def _sleeps(self, asleep: bool) -> None:
        """This PC goes to sleep or is switched off: the notice on the phone must not go on saying "connected". There are two
        seconds for it, so nothing else is waited for."""
        if self._session:
            await self.tell_app(over=asleep)

    def _remote_status_changed(self) -> None:
        status = self._remote.status
        asleep = self._asleep if status is None else bool(status.get("asleep"))    # its last word before it ended still counts
        if asleep != self._asleep:
            self._asleep = asleep
            spawn_background(self._sleeps(asleep), "companion-sleep")
        self._remote_changed.set()
        self.on_remote_change()
        self._follow_remote()

    async def _on_remote(self) -> None:
        paired = self._remote.paired()
        fresh, gone, self._paired = paired - self._paired, self._paired - paired, paired
        _, android_id = self._phone()
        if android_id is not None and android_id in gone and self._line_of(android_id) is None and not self._somebody_new():
            self.on_unpaired(android_id)       # before anything is asked of the phone: its line may have ended with the pairing
            return await self._tell()
        if android_id in fresh and android_id is not None:
            await self.on_line(android_id)
        running = self._remote.status is not None
        if android_id is not None:
            await self.recognize(android_id)
        if android_id is not None and running and not self._was_running:
            await self.tell_place(android_id)
        self._was_running = running
        if self._facts is None:    # only the line can say which version it is
            self._state = decide(None, await self.bundled(), android_id in paired, self._line_of(android_id))
        await self._tell()

    # --- installing ---

    async def _ask_app(self, method: str, **fields: Any) -> dict[str, Any]:
        """The app's answer, or an empty one: an app that cannot answer is no reason to stop."""
        return (await self._daemon().companion_call(method, fields)).get("data") or {}

    async def is_in_hand(self) -> bool:
        """The app is on the phone's screen, connected: whoever holds the phone is working with it."""
        line = self._line_of(self._phone()[1])
        return line is not None and line["connected"] and bool((await self._ask_app("state")).get("front"))


    # --- the user's word ---

    async def answer(self, answer: CompanionAnswer) -> dict[str, Any]:
        """ "Not now" and "never": what is not asked again, and for how long."""
        _, android_id = self._phone()
        if android_id is None:
            raise NotNow("no_device")
        package = await self.bundled()
        news: dict[str, Any] = {
            "card_no": {"card_no": True},
            "later": {"later_version": package.version_code if package else 0},
            "later_broken": {"later_until": int(time.time()) + LATER_S},
            "never": {"never": True},
        }[answer]
        self._answers = {**await settings_db.get_companion_answers(android_id), **news}
        await settings_db.set_companion_answers(android_id, self._answers)
        return await self._tell()
