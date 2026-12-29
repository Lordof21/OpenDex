"""What is asked of an app that is there: the notice about the session, files, the access to notifications."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import mimetypes
import posixpath
import shlex
import socket
import time
from typing import Any, Literal


from ...apps.dropped_files import media_uri
from ...events import cancel_and_wait, spawn_background
from ...storage import settings_db
from ..adb import AdbError
from . import rules
from .rules import (
    PICKER,
    DISCONNECT_TAG,
    NotNow,
)

log = logging.getLogger("app.device.companion")


class RequestsMixin:
    """Part of :class:`~app.device.companion.Companion`, whose fields it uses."""

    async def tell_app(self, *, over: bool = False) -> None:
        """Whether its touchpad may open over the lock screen, and the session that its notice is about. The app keeps the first
        answer, so another phone and a new installation hear it too. Once its notice has run out, the time in it begins anew: after a
        night asleep it said "connected" for all of it."""
        _, android_id = self._phone()
        if android_id in self._remote.paired():
            settings = await settings_db.get_project_settings()
            now = time.time()
            if self._session and not over and not 0 <= now - self._session_told < rules.NOTICE_LASTS_S:
                self._session = int(now)
            session = 0 if over else self._session
            answer = await self._daemon().companion_call(
                "setting", {"lock_screen": settings.phone_over_lock, "session": session, "pc": socket.gethostname()})
            if over:
                self._session_told = 0.0
            elif answer.get("ok"):
                self._session_told = now

    async def _keep_telling(self) -> None:
        while True:
            await asyncio.sleep(rules.TELL_EVERY_S)
            if not self._asleep:           # a PC in modern standby still runs now and then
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
        """Gives the app access to notifications, or takes it back. Only a phone that refuses this over adb shows its own page for it:
        with the access given there is nothing for the user to do there, also while the app's part is still starting (after an update)."""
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
            done = bool(facts.get("reply_access")) == on or await self._allow_listener(serial, on)
            # Some phones show the access as given and do not start the app's part. Giving it once more does.
            if done and on and not await self._listens():
                await self._allow_listener(serial, False)
                done = await self._allow_listener(serial, True)
                if done and not await self._listens():
                    log.warning("[Companion] notification access is given, but the app's part has not started")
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
        until = time.monotonic() + rules.LISTENER_TIMEOUT_S
        while not (await self._ask_app("state")).get("reply_ready"):
            if time.monotonic() > until:
                return False
            await asyncio.sleep(0.5)
        return True
