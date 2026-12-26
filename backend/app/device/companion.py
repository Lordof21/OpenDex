"""OpenDeX's own, optional app on the phone: is it there, does it fit, install or update it, pair it, remove it.

Nothing about the phone is remembered between two looks: another PC may have replaced the app meanwhile. Nothing is ever
installed without a press, here or on the phone, and never an older version over a newer one.
"""
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import logging
import mimetypes
import posixpath
import re
import secrets
import shlex
import socket
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from opendex_remote import runs_here

from ..apps.dropped_files import classify, media_uri
from ..companion_key import CERT_SHA256
from ..config import VENDOR_DIR
from ..events import Coalescer, EventBus, cancel_and_wait, spawn_background
from ..fs.adb_sync import AdbSync
from ..fs.errors import FsError
from ..schemas.companion import CompanionAction, CompanionAnswer, CompanionJob, CompanionStatus
from ..storage import settings_db
from .adb import Adb, AdbError, is_through_app, is_wireless
from .device_daemon_client import DeviceDaemonClient
from .device_manager import DeviceManager
from .remote_client import RemoteClient, RemoteError

log = logging.getLogger(__name__)

APK_ON_PHONE = "/data/local/tmp/opendex-mobile.apk"
RELEASE_APP = "com.opendex.phone"
PICKER = "com.opendex.phone.files.PickActivity"
DISCONNECT_TAG = "opendex.disconnect"     # LiveNotice.java
NEEDED_BYTES = 250_000_000
OLDEST_ANDROID = 29
INSTALL_TIMEOUT_S = 300.0      # some phones scan the app, or wait for a press on their own screen
GREETING_TIMEOUT_S = 15.0
LISTENER_TIMEOUT_S = 5.0
TUNNEL_TIMEOUT_S = 12.0
WAIT_LIMIT_S = 600.0           # for the user to unlock the phone, or for a file that the app is sending
LATER_S = 24 * 3600
CHUNK = 256 * 1024
APP_COMES_S = 12.0             # an app in the background hears the call at once; a sleeping phone takes its time
TELL_EVERY_S = 40.0            # the app takes its notice about the session away after 100 s without a word
# These refuse an installation from a PC until a switch in the developer options is on, and then ask on their own screen,
# which they cannot do while it is locked.
ASKS_ON_ITS_SCREEN = frozenset({"xiaomi", "redmi", "poco"})
# An app of this OpenDeX, or a newer one that it understands: nothing to install.
FITS = frozenset({"same", "newer_ok"})
# What the user can put right and try again; the copy on the phone waits for that.
LIFTABLE = frozenset({"user_restricted", "confirm_closed", "verification", "no_space"})


class NotNow(Exception):
    """The request cannot be done, and nothing was started: `no_device`, `not_allowed`, `need_adb`, `not_installed`."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class _Stop(Exception):
    """Ends a job. `blocked`: the user has to do something first."""

    def __init__(self, code: str, *, blocked: bool = False) -> None:
        super().__init__(code)
        self.code, self.blocked = code, blocked


@dataclass(frozen=True)
class Package:
    """The app that came with this OpenDeX: vendor/opendex-mobile.json, and the .apk beside it."""

    version_code: int
    version_name: str
    protocol: int
    sha256: str
    cert_sha256: str
    path: Path


@dataclass
class Job:
    action: CompanionAction
    android_id: str
    serial: str
    by: Literal["pc", "phone"]
    again: bool = False                 # the one automatic repetition after a lost line
    step: str = "checking"
    waiting: bool = False
    percent: int | None = None
    code: str | None = None
    need_bytes: int | None = None
    free_bytes: int | None = None
    id: str = field(default_factory=lambda: secrets.token_hex(4))
    task: asyncio.Task | None = None

    @property
    def running(self) -> bool:
        return self.task is not None and not self.task.done()

    def view(self) -> dict[str, Any]:
        return {name: getattr(self, name) for name in CompanionJob.model_fields}


# ---------------------------------------------------------------- decisions (pure)


def decide(facts: dict[str, Any] | None, package: Package | None, paired: bool, line: dict[str, Any] | None = None) -> str | None:
    """What stands between this OpenDeX and the app on the phone. ``facts``: what the phone's daemon says; without adb only
    ``line`` is known, the version the app named when it connected. None: nothing is known.

    Message formats one apart still understand each other; further apart, the older side has to be updated."""
    if facts is not None and not facts["installed"]:
        return "removed" if paired else "not_installed"
    if facts is not None:
        version, spoken = facts["version_code"], facts["protocol"]
        if package is not None and facts["cert_sha256"] != package.cert_sha256:
            return "foreign"
    elif line is not None and line.get("app") and line.get("proto"):
        version, spoken = line["app"], line["proto"]
    else:
        return None
    if package is None:
        return "same"
    if spoken < package.protocol - 1:
        return "old_broken"
    if spoken > package.protocol + 1:
        return "pc_old"
    if version != package.version_code:
        return "old_ok" if version < package.version_code else "newer_ok"
    return "same"


def allowed(state: str | None, paired: bool) -> CompanionAction | None:
    """The one action that a state admits. An app that needs no update is only paired, or opened if it knows this PC."""
    if state in FITS:
        return "open" if paired else "install"
    if state in ("not_installed", "removed"):
        return "install"
    return {"old_ok": "update", "old_broken": "update", "foreign": "replace"}.get(state or "")


def obstacle(facts: dict[str, Any] | None, package: Package | None, sending: bool = False) -> str | None:
    """What keeps an installation from starting; the first one that applies."""
    if facts is None:
        return "need_adb"
    if facts["sdk"] < OLDEST_ANDROID or "arm64-v8a" not in facts["abis"]:
        return "unsupported"
    if package is None:
        return "package_missing"
    if sending:
        return "busy"
    if facts.get("free_bytes", NEEDED_BYTES) < NEEDED_BYTES:
        return "no_space"
    if facts.get("locked") and facts["brand"].lower() in ASKS_ON_ITS_SCREEN:
        return "locked"
    return None


def refusal(output: str, seconds: float, brand: str) -> str:
    """`pm install`'s verdict as one of the panel's names, or Android's own name for the rest. The same refusal comes at once
    when the switch is off, and later when the user closed the question on the phone."""
    code, _, name = classify(output)
    if code == "user_restricted":
        asked = seconds >= 3 and brand.lower() in ASKS_ON_ITS_SCREEN
        return "confirm_closed" if asked else "user_restricted"
    return {"verification_failure": "verification", "insufficient_storage": "no_space"}.get(code) or name or "other"


# ---------------------------------------------------------------- the phone


class Companion:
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
        self._session = int(time.time())
        await self.tell_app()
        self._session_task = spawn_background(self._keep_telling(), "companion-session")

    async def recognize(self, android_id: str) -> None:
        """A phone that was paired by QR code is known by its app alone, and not which phone it is. The app says over adb who it is,
        and from then on the pairing counts for this phone like one that was made over adb. Who comes while it is asked waits for
        the answer: without it, the phone that was just added would be taken for another one."""
        async with self._recognizing:
            await self._recognize(android_id)

    async def _recognize(self, android_id: str) -> None:
        unnamed = {phone["phone"] for phone in (self._remote.status or {}).get("phones", []) if not phone["android_id"]}
        strangers = android_id, frozenset(unnamed)
        if not unnamed:
            self._strangers = None         # whoever comes next is asked, also one that was here before
        if not unnamed or strangers == self._strangers:
            return
        app = (await self._ask_app("state")).get("phone")
        if app is None:                    # no app, or not reachable yet
            return
        self._strangers = strangers
        if app not in unnamed:
            return
        try:
            await self._remote.call("known", phone=app, android_id=android_id)
        except RemoteError as exc:
            self._strangers = None
            log.info("[Companion] the phone paired by QR code was not recognized: %s", exc.code)
            return
        self._remote.look_again()
        await self._sees(lambda: self.android_id_of(app) == android_id, timeout_s=2.0)
        await self.on_line(android_id)
        await self.tell_place(android_id)
        await self.tell_app()

    async def tell_place(self, android_id: str) -> None:
        """Where the phone is in the network, for the app's own wireless line: the control process opens the way from this side
        (opendex_remote/knock.py), as adb does, so that pulling the cable changes nothing. Kept by that process as long as it
        hears from us, so it is told anew when the phone's lines change and when the process comes back."""
        if not self.supported or self._remote.status is None:    # nobody is paired, and nobody is about to be
            return
        serials = [d.serial for d in self._devices.current() if d.android_id == android_id and self._devices.is_usable(d.serial)]
        addresses: list[str] = []
        if serials:
            try:
                listed = await self._adb.shell("ip -4 -o addr show scope global", serial=serials[0], timeout_s=5.0)
                addresses = re.findall(r"\binet (\d+(?:\.\d+){3})/", listed)[:8]
            except AdbError as exc:
                log.info("[Companion] the phone does not say where it is: %s", exc)
                addresses = [s.rpartition(":")[0] for s in serials
                             if re.fullmatch(r"\d+(\.\d+){3}:\d+", s) and not is_through_app(s)]
        try:
            await self._remote.call("near", android_id=android_id, addrs=addresses)
        except RemoteError as exc:
            log.info("[Companion] the control process was not told where the phone is: %s", exc.code)

    # --- the phone's windows through the app (opendex_remote/tunnel.py) ---

    def can_tunnel(self, android_id: str | None) -> bool:
        return self.supported and android_id is not None and android_id in self._remote.paired()

    def apps_here(self) -> frozenset[str]:
        """The paired phones whose app is connected to this PC now."""
        paired = self._remote.paired() if self.supported else frozenset()
        phones = (self._remote.status or {}).get("phones", [])
        return frozenset(phone["android_id"] for phone in phones if phone["connected"] and phone["android_id"] in paired)

    async def want(self, phones: dict[str, list[str]]) -> None:
        """OpenDeX waits for these: ANDROID_ID and where the phone was the last time. The control process calls them until they
        are not wanted any more, or until this backend is gone."""
        if self._remote.status is None:
            self._wanted = {}                 # it knows nothing of what an earlier one was told
            return
        for android_id in self._wanted.keys() | phones.keys():
            if self._wanted.get(android_id) == phones.get(android_id):
                continue
            try:
                await self._remote.call("want", android_id=android_id, on=android_id in phones, addrs=phones.get(android_id, []))
            except RemoteError as exc:
                log.info("[Companion] the control process was not told who is wanted: %s", exc.code)
                return
        self._wanted = dict(phones)

    async def app_comes(self, android_id: str, timeout_s: float) -> bool:
        """Is the phone's app here, now or within this time?"""
        return await self._sees(lambda: android_id in self.apps_here(), timeout_s)

    async def _sees(self, is_so: Callable[[], bool], timeout_s: float) -> bool:
        """Whether the control process says so, now or within this time."""
        with contextlib.suppress(asyncio.TimeoutError):
            async with asyncio.timeout(timeout_s):
                while not is_so():
                    self._remote_changed.clear()
                    await self._remote_changed.wait()
        return is_so()

    # A phone that was added by QR code: adb has not said yet which one it is, so it goes by its app's number.

    def _added(self, phone: str) -> dict[str, Any]:
        phones = (self._remote.status or {}).get("phones", [])
        return next((line for line in phones if line["phone"] == phone), {})

    def _somebody_new(self) -> bool:
        """Such a phone is here now. It can be the one that was known, paired anew."""
        return any(line["connected"] and not line["android_id"] for line in (self._remote.status or {}).get("phones", []))

    def android_id_of(self, phone: str) -> str:
        """Empty as long as nobody knows."""
        return self._added(phone).get("android_id", "")

    async def open_tunnel_of(self, phone: str, adb_port: int) -> str:
        """`open_tunnel` for such a phone, whose app has just been used and so is on the screen."""
        await self._remote_is_there()
        self._tunnel_port = adb_port
        way = await self._remote.call("tunnel", phone=phone, on=True, port=adb_port)
        if not await self._sees(lambda: bool(self._added(phone).get("tunnel_here")), APP_COMES_S):
            is_here = self._added(phone).get("connected")
            await self.close_tunnel_of(phone)
            raise NotNow("app_silent" if is_here else "open_app")
        return f"127.0.0.1:{way['port']}"

    async def close_tunnel_of(self, phone: str) -> None:
        with contextlib.suppress(RemoteError):
            await self._remote.call("tunnel", phone=phone, on=False, port=0)

    async def name(self, phone: str, android_id: str) -> None:
        """adb has said which phone it is: from now on this is a pairing like one that was made over the cable."""
        await self._remote.call("known", phone=phone, android_id=android_id)
        self._strangers = None
        self._remote.look_again()
        await self._sees(lambda: self.android_id_of(phone) == android_id, timeout_s=2.0)

    async def open_tunnel(self, android_id: str, adb_port: int, serial: str | None) -> str:
        """The serial under which adb finds this phone behind its app, once the app is there. ``serial``: an adb connection that
        still works, over which the app is started; without one the control process calls it (opendex_remote/knock.py)."""
        if not self.can_tunnel(android_id):
            raise NotNow("not_installed")
        await self._remote_is_there()
        await self.tell_place(android_id)      # so that this PC knocks: its firewall would keep the phone out
        self._tunnel_port = adb_port
        way = await self._remote.call("tunnel", android_id=android_id, on=True, port=adb_port)
        if serial is not None:
            out = await self._start_tunnel(serial, way["addrs"])
            if "Error" in out or "Exception" in out:
                log.warning("[Companion] the app's encrypted line did not start: %s", out.strip()[:200])
                await self.close_tunnel(android_id)
                raise NotNow("app_old" if "not found" in out.lower() else "app_silent")
        elif not way["told"] and not way["here"] and not await self.app_comes(android_id, APP_COMES_S):
            await self.close_tunnel(android_id)
            raise NotNow("open_app")
        until = time.monotonic() + TUNNEL_TIMEOUT_S
        while not (self._line_of(android_id) or {}).get("tunnel_here"):
            self._remote_changed.clear()
            try:
                await asyncio.wait_for(self._remote_changed.wait(), max(0.0, until - time.monotonic()))
            except asyncio.TimeoutError:
                await self.close_tunnel(android_id)
                raise NotNow("app_silent") from None
        return f"127.0.0.1:{way['port']}"

    async def _start_tunnel(self, serial: str, addrs: list[str]) -> str:
        return await self._adb.shell(
            f"am start-foreground-service -n {shlex.quote(self._app)}/com.opendex.phone.link.TunnelService"
            f" --ei port {int(self._tunnel_port)} --es addrs {shlex.quote(','.join(addrs))} 2>&1; true", serial=serial)

    async def renew_tunnel(self, android_id: str) -> bool:
        """Whether the app is there again. When it was ended and the phone hangs on a cable too, it is started anew."""
        line = self._line_of(android_id) or {}
        if line.get("tunnel_here") or not line:
            return bool(line)
        way = await self._remote.call("tunnel", android_id=android_id, on=True, port=self._tunnel_port)
        other = next((d.serial for d in self._devices.current() if d.android_id == android_id
                      and not is_through_app(d.serial) and self._devices.is_usable(d.serial)), None)
        if other is not None and not way["here"]:
            await self._start_tunnel(other, way["addrs"])
        return bool(way["here"])

    async def close_tunnel(self, android_id: str) -> None:
        """The app notices that nobody wants it any more, and ends its part."""
        if self.can_tunnel(android_id):
            with contextlib.suppress(RemoteError):
                await self._remote.call("tunnel", android_id=android_id, on=False, port=0)

    async def on_line(self, android_id: str) -> None:
        """The phone is on a cable (again): its ports lead here. The session may well be a wireless one."""
        if not self.supported or android_id not in self._remote.paired():
            return
        serial = next((d.serial for d in self._devices.current()
                       if d.android_id == android_id and not is_wireless(d.serial) and self._devices.is_usable(d.serial)), None)
        if serial is None:
            return
        try:
            for port in self._remote.ports:
                if await self._adb.reverse(port, serial):
                    return
            log.warning("[Companion] all ports are taken on the phone: no line over the cable")
        except AdbError as exc:
            log.info("[Companion] no line over the cable: %s", exc)

    async def _keep_telling(self) -> None:
        while True:
            await asyncio.sleep(TELL_EVERY_S)
            await self.tell_app()

    async def _stop_telling(self) -> None:
        self._session = 0
        task, self._session_task = self._session_task, None
        if task is not None:
            await cancel_and_wait(task)

    async def end_session(self) -> None:
        """The session is about to end; the phone's daemon, through which the app hears of it, is still there."""
        if self._session:
            await self._stop_telling()
            await self.tell_app()

    def asks_to_disconnect(self, notice: dict[str, Any]) -> bool:
        """ "Disconnect" was pressed in the app's notice. While it is not on the screen the app has no line to this PC, so it says
        so with a notice of its own, which the phone's daemon sees. Android vouches for the package."""
        return (
            bool(self._session) and notice.get("package") == self._app and notice.get("tag") == DISCONNECT_TAG
            and self._phone()[1] in self._remote.paired()
        )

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

    async def install(self, action: CompanionAction, by: Literal["pc", "phone"] = "pc") -> Job:
        """Starts the job, or joins the one that is running."""
        serial, android_id = self._phone()
        if serial is None or android_id is None or not self.supported:
            raise NotNow("no_device")
        async with self._starting:
            job = self._job
            if job is not None and job.running:
                return job
            await self.check()
            # The rule that nothing older ever replaces something newer is kept here, not in the interface.
            if allowed(self._state, android_id in self._remote.paired()) != action:
                raise NotNow("not_allowed")
            return self._begin(Job(action, android_id, serial, by))

    def _begin(self, job: Job) -> Job:
        self._job = job
        self._cancelled = False
        self._unfinished.pop(job.android_id, None)
        job.task = spawn_background(self._run(job), "companion-install")
        return job

    async def cancel(self) -> None:
        """Stops a job that has not begun to install, or puts away one that has ended."""
        job = self._job
        if job is None or job.running and job.step not in ("checking", "blocked", "copying"):
            raise NotNow("not_allowed")   # half an installation is worse than a whole one
        if not job.running:
            self._job = None
            await self._drop_copy(job.serial)
            await self._tell()
            return
        self._cancelled = True
        await cancel_and_wait(job.task)

    async def _run(self, job: Job) -> None:
        log.info("[Companion] %s (asked by the %s)", job.action, job.by)
        keep_copy = False
        try:
            await self._steps(job)
        except _Stop as stop:
            keep_copy = stop.code in LIFTABLE
            await self._step(job, "blocked" if stop.blocked else "failed", stop.code)
        except asyncio.CancelledError:
            if self._cancelled:
                self._job = None
                await self._drop_copy(job.serial)
                await self._tell()
            else:
                self._interrupted(job)
            raise
        except (AdbError, FsError, RemoteError) as exc:
            log.warning("[Companion] %s failed: %s", job.action, exc)
            if self._devices.is_usable(job.serial):
                await self._step(job, "failed", exc.code if isinstance(exc, (FsError, RemoteError)) else "other")
            else:
                self._interrupted(job)
                await self._tell()
        except Exception:  # noqa: BLE001 — the panel must not wait for a job that is gone
            log.exception("[Companion] %s failed", job.action)
            await self._step(job, "failed", "other")
        else:
            await settings_db.delete_companion_answers(job.android_id)
            await self._step(job, "done")
        if not keep_copy:
            await self._drop_copy(job.serial)
        await self.check()     # what is left to do: after a failed pairing the app is there, and only the pairing is not

    def _interrupted(self, job: Job) -> None:
        job.step, job.code = "failed", "interrupted"
        self._unfinished[job.android_id] = job

    async def _resume(self, serial: str, android_id: str) -> None:
        """The phone is back after a job that lost it: it may have finished alone. Otherwise the job is repeated once."""
        lost = self._unfinished.pop(android_id, None)
        await self.check()
        if lost is None or lost.again:
            return
        # Now installed, or never needed: what is left is the pairing, and that is what `install` does then.
        action = allowed(self._state, android_id in self._remote.paired())
        if action in (None, "open"):
            lost.step, lost.code = "done", None
            await self._tell()
        elif action in (lost.action, "install"):
            self._begin(Job(action, android_id, serial, lost.by, again=True))

    async def _step(self, job: Job, step: str, code: str | None = None, waiting: bool = False) -> None:
        job.step, job.code, job.waiting, job.percent = step, code, waiting, None
        await self._tell()

    async def _steps(self, job: Job) -> None:
        await self._step(job, "checking")
        fresh = was_open = False
        facts = self._facts
        if self._state not in FITS:
            facts = await self._clear_the_way(job)
            package = await self.bundled()
            assert package is not None     # _clear_the_way
            fresh = not facts["installed"]
            await self._copy(job, package)
            was_open = await self._close_app(job)
            await self._install(job, facts["brand"])
            await self._step(job, "verifying")
            # "Success" is not enough: some phones say it and keep the old one.
            facts = await self._look()
            if facts and facts.get("version_code") != package.version_code:
                raise _Stop("version_unchanged")
        if facts is None:
            raise FsError("device_offline")
        paired = job.android_id in self._remote.paired() and not await self._has_forgotten(job.android_id)
        if not paired:
            await self._step(job, "pairing")
            await self._pair(job)
        if fresh or was_open or not paired or job.action == "open":
            await self._open(job, wait=not facts.get("locked"))

    async def _clear_the_way(self, job: Job) -> dict[str, Any]:
        """The phone's facts, once nothing stands in the way. Waits for what ends by itself or with one press on the phone."""
        until = time.monotonic() + WAIT_LIMIT_S
        while True:
            facts = await self._look()
            name = obstacle(facts, await self.bundled(), await self._is_sending(facts))
            if name is None:
                assert facts is not None
                await self._step(job, "checking")
                return facts
            job.need_bytes, job.free_bytes = (NEEDED_BYTES, facts["free_bytes"]) if name == "no_space" and facts else (None, None)
            if name not in ("locked", "busy") or time.monotonic() >= until:
                raise _Stop(name, blocked=True)
            if job.code != name:
                await self._step(job, "blocked", name, waiting=True)
                if name == "locked":
                    await self._adb.shell("input keyevent KEYCODE_WAKEUP", serial=job.serial)
            with contextlib.suppress(asyncio.TimeoutError):   # the phone says when it is unlocked; older ones only when asked
                await self._bus.wait_for("device_states_update", _is_unlocked, timeout=5.0 if name == "busy" else 30.0)

    async def _is_sending(self, facts: dict[str, Any] | None) -> bool:
        if not facts or not facts["installed"] or self._state == "foreign":
            return False
        return bool((await self._ask_app("state")).get("sending"))

    async def _ask_app(self, method: str, **fields: Any) -> dict[str, Any]:
        """The app's answer, or an empty one: an app that cannot answer is no reason to stop."""
        return (await self._daemon().companion_call(method, fields)).get("data") or {}

    async def is_in_hand(self) -> bool:
        """The app is on the phone's screen, connected: whoever holds the phone is working with it."""
        line = self._line_of(self._phone()[1])
        return line is not None and line["connected"] and bool((await self._ask_app("state")).get("front"))

    async def _copy(self, job: Job, package: Package) -> None:
        """Copying and installing are two steps: only so is there a percentage, and a point up to which it can be stopped."""
        if await self._hash_on_phone(job.serial) == package.sha256:
            return
        await self._step(job, "copying")
        size, sent = package.path.stat().st_size, 0
        session = await self._sync.open(job.serial)
        try:
            await session.push_begin(APK_ON_PHONE)
            with package.path.open("rb") as source:
                while chunk := await asyncio.to_thread(source.read, CHUNK):
                    await session.push_data(chunk)
                    sent += len(chunk)
                    if job.percent != (percent := sent * 100 // size):
                        job.percent = percent
                        await self._tell()
            await session.push_end(int(time.time()))
        finally:
            await session.close()
        if await self._hash_on_phone(job.serial) != package.sha256:
            raise _Stop("hash_mismatch")

    async def _hash_on_phone(self, serial: str) -> str:
        out = await self._adb.shell(f"sha256sum {APK_ON_PHONE} 2>/dev/null; true", serial=serial)
        return out[:64]

    async def _drop_copy(self, serial: str) -> None:
        if self._devices.is_usable(serial):
            with contextlib.suppress(AdbError):
                await self._adb.shell(f"rm -f {APK_ON_PHONE}", serial=serial, timeout_s=5.0)

    async def _close_app(self, job: Job) -> bool:
        """Tells a connected app that it is being replaced, so that it says "updating" and not "lost". True: it was in front."""
        if self._state in ("not_installed", "removed", "foreign"):
            return False
        in_front = bool((await self._ask_app("state")).get("front"))
        line = self._line_of(job.android_id)
        if line is not None and line["connected"]:
            with contextlib.suppress(RemoteError):
                await self._remote.call("cut", phone=line["phone"], reason="replaced")
        return in_front

    async def _install(self, job: Job, brand: str) -> None:
        await self._step(job, "installing")
        app = shlex.quote(self._app)
        if job.action == "replace":    # another key: Android never lets the two share their data
            await self._pm(job.serial, f"uninstall {app}")
        started = time.monotonic()
        out = await self._pm(job.serial, f"install -r {APK_ON_PHONE}")
        if "Success" not in out.splitlines():
            code = refusal(out, time.monotonic() - started, brand)
            log.warning("[Companion] the phone refused the app: %s", code)
            raise _Stop(code, blocked=code in LIFTABLE)

    async def _pm(self, serial: str, command: str) -> str:
        """`pm` writes its verdict to either stream and may fail with it; the verdict is what counts."""
        return await self._adb.shell(f"pm {command} 2>&1; true", serial=serial, timeout_s=INSTALL_TIMEOUT_S)

    # --- pairing ---

    async def _has_forgotten(self, android_id: str) -> bool:
        """The app is not the one that this PC paired with: its data was cleared on the phone, or another build of it took its place
        here. It would never connect. False also when the app cannot be asked."""
        line, state = self._line_of(android_id), await self._ask_app("state")
        if line is None or not state.get("phone"):
            return False
        ours = (self._remote.status or {}).get("pc")
        pairs = [pair for pair in state.get("pairs", []) if pair["pc"] == ours and pair["valid"]]
        return state["phone"] != line["phone"] or not pairs

    async def _pair(self, job: Job) -> None:
        """The process makes a key, the app stores it over adb, the process stores it. Broken off anywhere, both forget."""
        await self._remote_is_there()
        async with self._remote.line() as line:
            offer = await line.ask("pair.begin", android_id=job.android_id, name=self._devices.cached_model(job.serial) or "")
            try:
                answer = await self._daemon().companion_call("pair", offer)
                if not answer.get("ok"):
                    raise _Stop("pair_failed")
                app = answer["data"]
                await line.ask(
                    "pair.finish", android_id=job.android_id, phone=app["phone"], endpoint=app.get("endpoint", ""),
                    model=app["model"][:60], control=True)
            except BaseException:
                await self._ask_app("unpair", pc=offer["pc"])
                raise
        self._remote.look_again()
        await self.on_line(job.android_id)
        await self.tell_app()

    async def _remote_is_there(self) -> None:
        """The shell starts the control process when an installation begins; it may still be on its way."""
        until = time.monotonic() + GREETING_TIMEOUT_S
        while True:
            try:
                await self._remote.call("status")
                return
            except RemoteError:
                if time.monotonic() > until:
                    raise
            await asyncio.sleep(0.5)

    async def _open(self, job: Job, *, wait: bool) -> None:
        """Opens the app and waits until it has found this PC. On a locked phone it opens once the user unlocks it."""
        await self._adb.shell(f"am start -n {shlex.quote(self._app)}/.MainActivity", serial=job.serial)
        until = time.monotonic() + GREETING_TIMEOUT_S
        while wait and not (self._line_of(job.android_id) or {}).get("connected"):
            self._remote_changed.clear()
            try:
                await asyncio.wait_for(self._remote_changed.wait(), until - time.monotonic())
            except asyncio.TimeoutError:
                raise _Stop("no_greeting") from None

    async def _forget_pairing(self, android_id: str) -> None:
        line = self._line_of(android_id)
        if line is not None:
            with contextlib.suppress(RemoteError):
                await self._remote.call("unpair", phone=line["phone"])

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

    async def remove(self) -> dict[str, Any]:
        serial, android_id = self._phone()
        if serial is None or android_id is None:
            raise NotNow("no_device")
        if self._job is not None and self._job.running:
            raise NotNow("not_allowed")
        await self._ask_app("unpair")
        await self._pm(serial, f"uninstall {shlex.quote(self._app)}")
        await self._forget_pairing(android_id)
        await settings_db.delete_companion_answers(android_id)
        self._job = None
        return await self.check()

    async def tell_app(self, *, over: bool = False) -> None:
        """Whether its touchpad may open over the lock screen, and the session that its notice is about. The app keeps the first
        answer, so another phone and a new installation hear it too."""
        _, android_id = self._phone()
        if android_id in self._remote.paired():
            settings = await settings_db.get_project_settings()
            await self._ask_app("setting", lock_screen=settings.phone_over_lock, session=0 if over else self._session, pc=socket.gethostname())

    async def file_left(self, serial: str, path: str) -> None:
        """A file that nobody has taken lies in the phone's Download folder. The app says so there; without the app nobody does."""
        if not self.installed:
            return
        uri = await media_uri(self._adb, serial, path)
        if uri is not None:
            name = posixpath.basename(path)
            await self._ask_app("arrived", name=name[:200], uri=uri, mime=mimetypes.guess_type(name)[0] or "")

    async def pick(self, accept: Literal["image", "any"], multiple: bool) -> str:
        """Has the user choose something on the phone, for a program that waits for a file here. The number of the request; the files
        follow as `phone_pick_result`."""
        serial, android_id = self._phone()
        if android_id not in self._remote.paired():
            serial, android_id = None, self._any_connected()
        if android_id is None:
            raise NotNow("no_device")
        asked = await self._remote.call("pick", android_id=android_id, accept=accept, multiple=multiple)
        # The app opens it itself when it is connected. Asked for twice, it still opens once.
        is_open = asked["told"]
        if serial is not None:
            with contextlib.suppress(AdbError):
                out = await self._adb.shell(
                    f"am start -n {shlex.quote(self._app)}/{PICKER} --es pick {asked['pick']} --es pc {asked['pc']}"
                    f" --es accept {accept} --ez multiple {str(multiple).lower()} 2>&1", serial=serial)
                is_open = is_open or "Error" not in out
        if not is_open:
            raise NotNow("no_device")
        return asked["pick"]

    def _any_connected(self) -> str | None:
        """A paired phone may be here without adb, over its own line."""
        phones = (self._remote.status or {}).get("phones", [])
        return next((phone["android_id"] for phone in phones if phone["connected"]), None)

    def _picked(self, pick: str, paths: list[str]) -> None:
        spawn_background(self._bus.emit("phone_pick_result", pick=pick, paths=paths), "companion-picked")

    async def set_reply_access(self, on: bool) -> Literal["done", "open_on_phone"]:
        """Gives the app access to notifications, or takes it back. A phone that refuses this over adb shows its own page for it."""
        serial, android_id = self._phone()
        if serial is None or android_id is None:
            raise NotNow("no_device")
        async with self._starting:
            if self._job is not None and self._job.running:
                raise NotNow("not_allowed")
            facts = await self._look()
            if facts is None:
                raise NotNow("need_adb")
            if not facts["installed"]:
                raise NotNow("not_installed")
            done = await self._allow_listener(serial, on)
            # Some phones show the access as given and do not start the app's part. Giving it once more does.
            if done and on and not await self._listens():
                await self._allow_listener(serial, False)
                done = await self._allow_listener(serial, True) and await self._listens()
            if not done:
                await self._adb.shell("am start -a android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS", serial=serial)
            await self._tell()
            return "done" if done else "open_on_phone"

    async def _allow_listener(self, serial: str, on: bool) -> bool:
        listener = shlex.quote(f"{self._app}/com.opendex.phone.reply.ReplyListener")
        await self._adb.shell(f"cmd notification {'allow' if on else 'disallow'}_listener {listener} 2>&1; true", serial=serial)
        facts = await self._look()
        return bool(facts and facts.get("reply_access")) == on

    async def _listens(self) -> bool:
        until = time.monotonic() + LISTENER_TIMEOUT_S
        while not (await self._ask_app("state")).get("reply_ready"):
            if time.monotonic() > until:
                return False
            await asyncio.sleep(0.5)
        return True

    async def update_asked(self, phone: str) -> Job:
        """ "Update" pressed on the phone. Installing needs adb, and adb needs this very phone."""
        _, android_id = self._phone()
        line = self._line_of(android_id)
        if line is None or line["phone"] != phone:
            raise NotNow("need_adb")
        return await self.install("update", "phone")


def _is_unlocked(payload: dict[str, Any]) -> bool:
    return payload.get("states", {}).get("phone_locked") is False


def _read_package(apk: Path) -> Package | None:
    try:
        about = json.loads(apk.with_suffix(".json").read_text("utf-8"))
        with apk.open("rb") as source:
            digest = hashlib.file_digest(source, "sha256").hexdigest()
        if not CERT_SHA256 or about["cert_sha256"] != CERT_SHA256:
            log.error("[Companion] opendex-mobile.json names a signer that is not ours")
            return None
        if digest != about["sha256"]:
            log.error("[Companion] opendex-mobile.apk is not the one that opendex-mobile.json describes")
            return None
        return Package(
            about["version_code"], about["version_name"], about["protocol"], digest, about["cert_sha256"], apk)
    except (OSError, ValueError, KeyError) as exc:
        log.error("[Companion] opendex-mobile.json is not readable: %s", type(exc).__name__)
        return None
