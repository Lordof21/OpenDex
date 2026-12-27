"""The app's own encrypted line and the tunnel for adb that runs in it: who is on it, who may, and when it is opened again."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import re
import shlex
import time
from collections.abc import Callable
from typing import Any


from ..adb import AdbError, is_through_app, is_wireless
from ..remote_client import RemoteError
from . import rules
from .rules import (
    TUNNEL_TIMEOUT_S,
    NotNow,
)

log = logging.getLogger("app.device.companion")


class LineMixin:
    """Part of :class:`~app.device.companion.Companion`, whose fields it uses."""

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
        if not await self._sees(lambda: bool(self._added(phone).get("tunnel_here")), rules.APP_COMES_S):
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
        elif not way["told"] and not way["here"] and not await self.app_comes(android_id, rules.APP_COMES_S):
            await self.close_tunnel(android_id)
            raise NotNow("open_app")
        until = time.monotonic() + TUNNEL_TIMEOUT_S
        while not (self._line_of(android_id) or {}).get("tunnel_here"):
            self._remote_changed.clear()
            try:
                await asyncio.wait_for(self._remote_changed.wait(), max(0.0, until - time.monotonic()))
            except TimeoutError:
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

    async def cut_line(self, android_id: str | None) -> None:
        """The app's touchpad and picture end as well, until the user asks for them on the phone."""
        line = self._line_of(android_id) if android_id else None
        if line and line.get("connected"):
            with contextlib.suppress(RemoteError):
                await self._remote.call("cut", phone=line["phone"], reason="cut")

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
