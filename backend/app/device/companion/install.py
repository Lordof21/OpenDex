"""The job: copy, install or replace the app, pair it, open it; break off and go on after a lost line."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import shlex
import time
from typing import Any, Literal


from ...events import cancel_and_wait, spawn_background
from ...fs.errors import FsError
from ...schemas.companion import CompanionAction
from ...storage import settings_db
from ..adb import AdbError
from ..remote_client import RemoteError
from . import rules
from .rules import (
    APK_ON_PHONE,
    NEEDED_BYTES,
    INSTALL_TIMEOUT_S,
    CHUNK,
    FITS,
    LIFTABLE,
    NotNow,
    _Stop,
    Package,
    Job,
    allowed,
    obstacle,
    refusal,
    _is_unlocked,
)

log = logging.getLogger("app.device.companion")


class InstallMixin:
    """Part of :class:`~app.device.companion.Companion`, whose fields it uses."""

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
        until = time.monotonic() + rules.WAIT_LIMIT_S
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
        until = time.monotonic() + rules.GREETING_TIMEOUT_S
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
        until = time.monotonic() + rules.GREETING_TIMEOUT_S
        while wait and not (self._line_of(job.android_id) or {}).get("connected"):
            self._remote_changed.clear()
            try:
                await asyncio.wait_for(self._remote_changed.wait(), until - time.monotonic())
            except TimeoutError:
                raise _Stop("no_greeting") from None

    async def _forget_pairing(self, android_id: str) -> None:
        line = self._line_of(android_id)
        if line is not None:
            with contextlib.suppress(RemoteError):
                await self._remote.call("unpair", phone=line["phone"])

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

    async def update_asked(self, phone: str) -> Job:
        """ "Update" pressed on the phone. Installing needs adb, and adb needs this very phone."""
        _, android_id = self._phone()
        line = self._line_of(android_id)
        if line is None or line["phone"] != phone:
            raise NotNow("need_adb")
        return await self.install("update", "phone")
