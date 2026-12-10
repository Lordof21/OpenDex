"""Clipboard between this PC and the phone.

"manual": nothing is read until the user presses a button. "auto": whatever was copied last on either side is put on the
other; content its owner marked private stays where it is. Nothing of the content is logged or stored.

An echo (our own write seen as a new copy) is stopped by comparing: a side that already holds the content is not written.
"""
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import logging
import time
from dataclasses import dataclass

from . import pc as pc_clipboard
from .pc import Content

log = logging.getLogger(__name__)

LIMIT_BYTES = 10 * 1024 * 1024
TICK_S = 1.0


class ClipboardError(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code                    # pc_empty | phone_empty | too_large | unavailable | failed


@dataclass
class Synced:
    direction: str                          # "to_phone" | "to_pc"
    kind: str                               # "text" | "image"
    at: float


def _digest(content: Content) -> str:
    data = content.data.replace(b"\r\n", b"\n") if content.kind == "text" else content.data
    return hashlib.sha256(content.kind.encode() + data).hexdigest()


class ClipboardSync:
    def __init__(self, phone, events, mode_getter, *, pc=pc_clipboard) -> None:
        self._phone, self._events, self._mode_getter, self._pc = phone, events, mode_getter, pc
        self.last: Synced | None = None
        self._lock = asyncio.Lock()
        self._task: asyncio.Task | None = None
        self._pc_seen: int | None = None        # None: not watching yet — what is there now is old, not "just copied"
        self._phone_seen: int | None = None
        self._digest: str | None = None         # what both sides hold, as far as we know

    # ------------------------------------------------------------------ on a button

    async def send(self) -> Synced:
        """PC → phone."""
        async with self._lock:
            return await self._send(manual=True)

    async def fetch(self) -> Synced:
        """Phone → PC."""
        async with self._lock:
            return await self._fetch(manual=True)

    def _require_phone(self) -> None:
        if not self._phone.supported():
            raise ClipboardError("unavailable")

    async def _send(self, *, manual: bool) -> Synced | None:
        self._require_phone()
        content = await asyncio.to_thread(self._pc.read)
        if content.kind == "none":
            if manual:
                raise ClipboardError("pc_empty")
            return None
        if content.private and not manual:
            return None
        if len(content.data) > LIMIT_BYTES:
            raise ClipboardError("too_large")
        digest = _digest(content)
        if not manual and digest == self._digest:
            return None                                      # the phone holds it already (we put it on the PC)
        self._phone_seen = await self._phone.write(content)
        return await self._done("to_phone", content, digest)

    async def _fetch(self, *, manual: bool) -> Synced | None:
        self._require_phone()
        content = await self._phone.read()
        if content.kind == "too_large":
            raise ClipboardError("too_large")
        if content.kind == "none":
            if manual:
                raise ClipboardError("phone_empty")
            return None
        if content.private and not manual:
            return None
        # One letter outside ASCII is OpenDeX's own typing (the phone is handed "ğ" through its clipboard), not a copy.
        if not manual and content.kind == "text" and len(content.data.decode("utf-8", "replace")) == 1 and content.data[0] > 127:
            return None
        digest = _digest(content)
        current = await asyncio.to_thread(self._pc.read)
        if current.kind != "none" and _digest(current) == digest:
            self._digest = digest                            # the PC holds it already: rewriting would drop its formats
            return None if not manual else await self._done("to_pc", content, digest)
        if content.kind == "text":
            await asyncio.to_thread(self._pc.write_text, content.data.decode("utf-8", "replace"))
        else:
            await asyncio.to_thread(self._pc.write_image, content.data)
        self._pc_seen = self._pc.sequence()
        return await self._done("to_pc", content, digest)

    async def _done(self, direction: str, content: Content, digest: str) -> Synced:
        self._digest = digest
        self.last = Synced(direction, content.kind, time.time())
        await self._events.emit("clipboard_synced", direction=direction, kind=content.kind)
        return self.last

    # ------------------------------------------------------------------ automatic

    async def tick(self) -> None:
        """One look at both sides. The first look only notes what is there."""
        if await self._mode_getter() != "auto" or not self._phone.supported():
            self._pc_seen = self._phone_seen = None
            return
        async with self._lock:
            pc_now = self._pc.sequence()
            phone_now, _sensitive = await self._phone.stamp()
            if self._pc_seen is None or self._phone_seen is None:
                self._pc_seen, self._phone_seen = pc_now, phone_now
                return
            # The newest copy wins; both changed within one tick: the PC's (the user is at the PC).
            if pc_now != self._pc_seen:
                self._pc_seen, self._phone_seen = pc_now, phone_now
                await self._send(manual=False)
            elif phone_now != self._phone_seen:
                self._phone_seen = phone_now
                await self._fetch(manual=False)

    async def _run(self) -> None:
        while True:
            try:
                await self.tick()
            except ClipboardError as exc:
                log.info("[clipboard] not synced: %s", exc.code)
            except Exception as exc:  # noqa: BLE001 — a dropped link must not end the watch
                log.debug("[clipboard] tick failed: %s", type(exc).__name__)
            await asyncio.sleep(TICK_S)

    def start(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._run(), name="clipboard-sync")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
            self._task = None
