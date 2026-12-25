"""The way from a phone's pad into an OpenDeX window. Over such a window two fingers are not a mouse
wheel: they are told to OpenDeX's backend, which lays two fingers on the app itself, so that it
scrolls, throws and zooms as if it were under the hand (app/input/pad_hand.py)."""
from __future__ import annotations

import asyncio
import json
import logging
from typing import TYPE_CHECKING, Any

from websockets.exceptions import WebSocketException

if TYPE_CHECKING:
    from .backend_client import Backend
    from .desk import Desk

log = logging.getLogger(__name__)

PATH = "/ws/pad"
AGAIN_S = 2.0


class PadLine:
    """Belongs to the event loop. Open for as long as the backend's events are heard."""

    def __init__(self, backend: Backend, desk: Desk) -> None:
        self._backend = backend
        self._desk = desk
        self._aimed = False                    # the pointer is on the picture of an app
        self._owns: set[str] = set()           # the phones whose pad is in front
        self._out: asyncio.Queue[dict[str, Any]] | None = None
        self._running: asyncio.Task[None] | None = None
        backend.listeners.append(self)

    def takes(self) -> bool:
        """Whether a gesture that begins now belongs to an OpenDeX window. The window may be covered
        by another program that the page has not noticed yet, so Windows is asked too."""
        return self._out is not None and self._aimed and self._desk.over_opendex()

    def tell(self, name: str, **fields: Any) -> None:
        if self._out is not None:
            self._out.put_nowait({"t": name, **fields})

    def own(self, phone: str, does: bool) -> None:
        """Three fingers on that phone (its android id) are the pad's, and not a screenshot."""
        if does == (phone in self._owns):
            return
        (self._owns.add if does else self._owns.discard)(phone)
        self.tell("own", phones=sorted(self._owns))

    # --- what the backend's events say ---

    async def joined(self) -> None:
        self.left()
        self._running = asyncio.create_task(self._run(), name="pad-line")

    def heard(self, name: str, about: dict[str, Any]) -> None:
        pass

    def left(self) -> None:
        if self._running is not None:
            self._running.cancel()
        self._running = self._out = None
        self._aimed = False

    async def _run(self) -> None:
        while True:
            try:
                async with self._backend.line(PATH) as line:
                    out: asyncio.Queue[dict[str, Any]] = asyncio.Queue()

                    async def send(line: Any = line, out: Any = out) -> None:
                        while True:
                            await line.send(json.dumps(await out.get()))

                    sending = asyncio.create_task(send())
                    self._out = out
                    if self._owns:
                        self.tell("own", phones=sorted(self._owns))
                    try:
                        async for text in line:
                            self._aimed = bool(json.loads(text)["aimed"])
                    finally:
                        self._out, self._aimed = None, False
                        sending.cancel()
                        await asyncio.gather(sending, return_exceptions=True)
            except (OSError, WebSocketException, ValueError, KeyError) as error:
                log.info("no line for the pad: %s", type(error).__name__)
            await asyncio.sleep(AGAIN_S)
