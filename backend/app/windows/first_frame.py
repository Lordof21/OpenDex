"""An encoder that starts and stays silent.

scrcpy confirms a resize with its session packet, and it writes that packet BEFORE the encoder has produced anything. Some hardware
encoders accept a size and then never deliver a frame at it, without an error (a HONOR V30, Kirin 990: 728x1280, not a multiple of
16; Android-Dex issue #201). The resize then counts as done and the window stays black, or keeps its last picture, for good.

A display that has just been given to an encoder always yields a frame within a moment (scrcpy also repeats the last one every
100 ms), so no frame for TIMEOUT_S after a session packet means that this encoder is stuck. ``recover`` is then called with 1, 2, 3 …
until it answers False or a frame arrives. The count starts again only with a frame: a phone that cannot be helped is not restarted
for ever.
"""
from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable

from ..events import spawn_background

log = logging.getLogger(__name__)

# (window id, attempt from 1) → False when there is nothing left to try
Recover = Callable[[str, int], Awaitable[bool]]


class FirstFrameWatch:
    TIMEOUT_S = 2.5         # a fresh encoder's first frame takes 0.1-0.4 s on a phone; a slow Wi-Fi link adds well under a second

    def __init__(self, recover: Recover, *, present: asyncio.Event) -> None:
        self._recover = recover
        self._present = present                                  # cleared: nobody reads the pictures (set_away), so none can arrive
        self._waits: dict[str, tuple[float, int, Callable[[], int | None]]] = {}
        self._tasks: dict[str, asyncio.Task] = {}
        self._attempts: dict[str, tuple[int, int]] = {}          # window → (recoveries tried, frames it had then)

    def expect(self, window_id: str, frames: Callable[[], int | None]) -> None:
        """An encoder has just started for this window. ``frames``: how many frames came so far, None when the window is gone or
        has no encoder on purpose (minimized)."""
        seen = frames()
        if seen is None:
            return
        if self._attempts.get(window_id, (0, seen))[1] != seen:
            self._attempts.pop(window_id)                        # it did deliver since: a new story
        self._waits[window_id] = (time.monotonic(), seen, frames)
        task = self._tasks.get(window_id)
        if task is None or task.done():
            self._tasks[window_id] = spawn_background(self._watch(window_id), name=f"first-frame-{window_id}")

    def forget(self, window_id: str) -> None:
        for known in (self._waits, self._attempts):
            known.pop(window_id, None)

    async def _watch(self, window_id: str) -> None:
        while (wait := self._waits.get(window_id)) is not None:
            since, seen, frames = wait
            remaining = since + self.TIMEOUT_S - time.monotonic()
            if remaining > 0:
                await asyncio.sleep(remaining)
                await self._present.wait()
                continue                                         # a newer encoder may have started meanwhile
            now = frames()
            if now is None or now != seen:
                self.forget(window_id)
                return
            attempt = self._attempts.get(window_id, (0, seen))[0] + 1
            self._attempts[window_id] = (attempt, seen)
            log.warning("[FirstFrame] %s: kodlayıcı %.1f sn'dir kare vermiyor — kurtarma %d", window_id[:8], self.TIMEOUT_S, attempt)
            self._waits[window_id] = (time.monotonic(), seen, frames)
            if not await self._recover(window_id, attempt):
                log.error("[FirstFrame] %s: kodlayıcı hiçbir yolla kare vermedi", window_id[:8])
                self._waits.pop(window_id, None)                 # the attempts stay: only a frame clears them
                return
