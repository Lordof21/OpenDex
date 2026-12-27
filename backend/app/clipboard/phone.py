"""The phone's clipboard, through the daemon (java Clipboard.java). Content travels as files under /data/local/tmp: pushed to
set it, pulled to read it — never through a command line or a log."""
from __future__ import annotations

import asyncio
import os
import shlex
import tempfile
from pathlib import Path

from ..apps import dropped_files
from ..device.adb import Adb
from .pc import Content

DIR = "/data/local/tmp/opendex-clip"
#: Where a picture is left on the phone: an app can only be given a picture the media index knows.
PICTURE = "/storage/emulated/0/Download/OpenDeX/clipboard.png"
TIMEOUT_S = 60.0


class PhoneClipboard:
    def __init__(self, adb: Adb, daemon_getter, serial_getter) -> None:
        self._adb, self._daemon, self._serial = adb, daemon_getter, serial_getter

    def supported(self) -> bool:
        daemon = self._daemon()
        return bool(self._serial()) and daemon is not None and daemon.supports("clipboard")

    async def _call(self, command: str) -> dict:
        reply = await self._daemon()._send_rpc_full(command, "clipboard", timeout=15.0, quiet=True)
        if not reply or not reply.get("ok", False):
            raise OSError("the phone did not answer the clipboard request")
        return reply

    def supports_events(self) -> bool:
        """The phone's helper can say when its clipboard changes (an older jar cannot: it has to be asked)."""
        daemon = self._daemon()
        return daemon is not None and daemon.supports("clip_events")

    async def watch(self, on: bool) -> bool:
        """Arm (or disarm) the helper's clip listener. True: it will push `clip_changed {stamp}` — nothing needs asking."""
        reply = await self._call("clip_watch on" if on else "clip_watch off")
        return bool(reply.get("push"))

    def subscribe(self, callback):
        """`callback({stamp, sensitive})` on every clip_changed; returns the unsubscribe function."""
        return self._daemon().subscribe("clip_changed", callback)

    async def stamp(self) -> tuple[int, bool]:
        """(when it last changed, marked sensitive) — the content is not read."""
        reply = await self._call("clip_stamp")
        return int(reply.get("stamp") or 0), bool(reply.get("sensitive"))

    async def read(self) -> Content:
        reply = await self._call("clip_get")
        kind, private = reply.get("kind"), bool(reply.get("sensitive"))
        path = str(reply.get("path") or "")
        if kind == "too_large":
            return Content("too_large", private=private)
        if kind not in ("text", "image") or not path.startswith(DIR + "/"):
            return Content("none", private=private)
        serial = self._serial()
        try:
            data = await self._pull(path)
        finally:                                             # nothing of it stays on the phone, also when it could not be fetched
            await self._adb.shell(f"rm -f {shlex.quote(path)}", serial=serial)
        return Content(kind, data, private)

    async def _pull(self, remote: str) -> bytes:
        handle, local = tempfile.mkstemp(prefix="opendex-clip-")
        os.close(handle)
        try:
            await self._adb.run("pull", remote, local, serial=self._serial(), timeout_s=TIMEOUT_S)
            return await asyncio.to_thread(Path(local).read_bytes)
        finally:
            os.unlink(local)

    async def write(self, content: Content) -> int:
        """Puts the content on the phone's clipboard; the stamp it then has."""
        serial = self._serial()
        handle, local = tempfile.mkstemp(prefix="opendex-clip-", suffix=".png" if content.kind == "image" else ".txt")
        try:
            with os.fdopen(handle, "wb") as stream:
                stream.write(content.data)
            if content.kind == "text":
                remote = f"{DIR}/in.txt"
                await self._adb.shell(f"mkdir -p {DIR}", serial=serial)
                await self._adb.run("push", local, remote, serial=serial, timeout_s=TIMEOUT_S)
                try:
                    reply = await self._call(f"clip_set text {remote}")
                finally:
                    await self._adb.shell(f"rm -f {remote}", serial=serial)
            else:
                await self._adb.shell(f"mkdir -p {shlex.quote(dropped_files.PHONE_INBOX)}", serial=serial)
                await self._adb.run("push", local, PICTURE, serial=serial, timeout_s=TIMEOUT_S)
                uri = await dropped_files.media_uri(self._adb, serial, PICTURE)
                if uri is None:
                    raise OSError("the phone did not index the picture")
                reply = await self._call(f"clip_set uri {uri}")
            return int(reply.get("stamp") or 0)
        finally:
            os.unlink(local)
