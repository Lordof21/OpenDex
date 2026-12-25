"""One phone's connection: reads its messages, lets through what it may do now, and hands the work
to its owner. Makes no Windows call itself."""
from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

from . import protocol
from .pointer import ZOOM, Pointer
from .protocol import Beat, Motion, Problem

if TYPE_CHECKING:
    from .app import Remote
    from .line_tcp import Channel
    from .store import Phone

log = logging.getLogger(__name__)

LOOK_S = 0.1                                   # between two looks at the gates and the clocks
ZOOMING = "zoom"                               # stands beside the buttons that are held
MOST_MESSAGES, MOST_REQUESTS = 1_000, 200      # in one second

# They act on the PC, so they pass both gates: the phone's permission and an open lock.
GATED = frozenset(("press", "end"))


def may_talk(hello: dict[str, Any]) -> str | None:
    """None, or why the two versions cannot understand each other."""
    if hello["proto"] < protocol.PROTO_MIN:
        return "proto_app_old"
    if hello["proto_min"] > protocol.PROTO:
        return "proto_pc_old"
    return None


class Session:
    def __init__(
        self, remote: Remote, channel: Channel, phone: Phone, hello: dict[str, Any]
    ) -> None:
        self.phone = phone
        self.app = hello["app"]
        self.line = channel.line
        self.proto = hello["proto"]
        self.has_moved = False                 # whether a finger has moved the pointer yet
        self._remote = remote
        self._channel = channel
        self._pointer = Pointer(remote.win, remote.input)
        self._state = self._collect()
        self._clock = asyncio.get_running_loop().time
        self._heard = self._clock()
        self._beaten = self._heard             # last sign of a finger on the glass
        self._holding: set[str] = set()
        self._closed = False                   # the phone may still be talking, but not to us
        self._second = (self._heard, 0, 0)     # when it began, its messages, its requests
        self._handlers: dict[str, Callable[[dict[str, Any]], None]] = {
            "bye": self._on_bye,
            "ping": self._on_ping,
            "press": self._on_press,
            "end": self._on_end,
        }

    async def run(self) -> None:
        """Until the phone leaves, falls silent or talks nonsense."""
        self._channel.tell("ready", **self._remote.about(), state=self._state)
        watcher = asyncio.create_task(self._watch())
        # Without its watcher a connection could hold a button for ever.
        watcher.add_done_callback(lambda _: self._channel.close())
        reason = "ended"
        try:
            while (frame := await self._channel.read()) is not None:
                self._heard = self._clock()
                if not self._closed:
                    self._take(*frame)
        except Problem as problem:
            reason = problem.code
        finally:
            watcher.cancel()
            self._let_go()
            self._channel.close()
            log.info("phone %s: %s, Windows refused %d inputs so far",
                     self.phone.model, reason, self._remote.win.refused)
            await asyncio.wait((watcher,))

    def close(self, reason: str) -> None:
        """Counts at once; `run` ends by itself when the phone hangs up."""
        if self._closed:
            return
        self._closed = True
        self._let_go()
        self._channel.tell("bye", reason=reason)
        self._channel.farewell()

    # --- what arrives ---

    def _take(self, kind: int, body: bytes) -> None:
        message = protocol.decode_json(body) if kind == protocol.JSON else None
        self._count("rid" in message if message else False)
        try:
            if message is not None:
                self._on_message(message)
            elif kind == protocol.MOTION:
                self._on_motion(Motion.read(body))
            elif kind == protocol.BEAT:
                Beat.read(body)
                self._beaten = self._heard
        except Problem as problem:
            if problem.code != "bad_message":
                raise
            log.info("a message was dropped: %s", message["t"] if message else kind)
            if message is not None and type(message.get("rid")) is int:
                self._channel.tell("result", rid=message["rid"], ok=False, code=problem.code)

    def _on_message(self, message: dict[str, Any]) -> None:
        clean = protocol.check(message)
        handler = self._handlers.get(message["t"])
        if clean is not None and handler and (clean["t"] not in GATED or self._open()):
            handler(clean)

    def _count(self, is_request: bool) -> None:
        began, messages, requests = self._second
        if self._heard - began >= 1:
            began, messages, requests = self._heard, 0, 0
        self._second = (began, messages + 1, requests + is_request)
        if messages >= MOST_MESSAGES or requests >= MOST_REQUESTS:
            raise Problem("bad_message")

    def _on_bye(self, _message: dict[str, Any]) -> None:
        self._channel.close()

    def _on_ping(self, message: dict[str, Any]) -> None:
        self._channel.tell("pong", n=message["n"])

    def _on_motion(self, packet: Motion) -> None:
        self._beaten = self._heard
        if self._open():
            if packet.mode == ZOOM:   # it holds Ctrl
                self._holding.add(ZOOMING)
            self._remote.input.post(self._pointer.motion, packet)
            if not self.has_moved:
                self.has_moved = True
                self._remote.changed()

    def _on_press(self, message: dict[str, Any]) -> None:
        self._beaten = self._heard
        button, down = message["b"], message["down"]
        (self._holding.add if down else self._holding.discard)(button)
        place = (message["g"], message["s"], message["x"], message["y"])
        self._remote.input.post(self._pointer.press, button, down, *place)

    def _on_end(self, message: dict[str, Any]) -> None:
        self._holding.discard(ZOOMING)
        place = (message["g"], message["s"], message["x"], message["y"])
        self._remote.input.post(self._pointer.end, message["mode"], *place)

    # --- what the phone may do, and what it is told about the PC ---

    def _open(self) -> bool:
        return bool(self._state["control"] == "on" and self._state["lock"] == "open")

    def _collect(self) -> dict[str, Any]:
        """Every field of the protocol's `state`."""
        app = "ok"
        if self.proto != protocol.PROTO:
            app = "app_old" if self.proto < protocol.PROTO else "pc_old"
        control = "on" if self.phone.control else "off"
        return {**self._remote.state(), "control": control, "app": app}

    async def _watch(self) -> None:
        """A cut cable is not announced: the clocks notice a silent phone and a lost finger."""
        while True:
            now = self._clock()
            if now - self._heard > protocol.SILENCE_MS / 1_000:
                self._channel.close()
                return
            lost_at = self._beaten + protocol.BEAT_LOST_MS / 1_000
            if self._holding and now >= lost_at:
                self._let_go()
            state = self._collect()
            if state != self._state:
                self._state = state
                self._channel.tell("state", **state)
                self._let_go()
            pause = min(LOOK_S, lost_at - now) if self._holding else LOOK_S
            await asyncio.sleep(max(pause, 0.001))

    def _let_go(self) -> None:
        self._holding.clear()
        self._remote.input.post(self._pointer.release_all)
