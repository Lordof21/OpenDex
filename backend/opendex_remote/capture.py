"""The live picture as the rest of the process sees it. The work is chain.py's, in a process that
this file starts, talks to and ends."""
from __future__ import annotations

import asyncio
import json
import logging
import subprocess
import sys
from asyncio.subprocess import Process
from collections.abc import AsyncIterator
from typing import Any, NamedTuple, Self

import psutil  # type: ignore[import-untyped]

from .chain import FAILED, FRAME, FRAME_HEAD, HEAD, OPENED
from .protocol import Problem, Rect

log = logging.getLogger(__name__)

FIRST_FRAME_S = 3.5                     # a PC that saves its battery is slow; the phone gives up after 5
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
ABOVE_NORMAL = getattr(subprocess, "ABOVE_NORMAL_PRIORITY_CLASS", 0)


class Source(NamedTuple):
    """A window, or a part of a monitor."""

    window: int
    monitor: Rect
    rect: Rect
    stream: int = 0             # Wayland's own number for what it shows


class Wish(NamedTuple):
    most: tuple[int, int]       # what the phone can show
    codecs: tuple[str, ...]
    rate: int


class Opened(NamedTuple):
    codec: str
    width: int
    height: int
    header: bytes
    family: str                 # of the encoder: the next one starts with it
    is_place: bool = False      # a place on the screen, which the window may leave


class Frame(NamedTuple):
    time_us: int
    is_key: bool
    rect: Rect
    data: memoryview


class Chain:
    """One process, for one picture. Started ahead of time, it is ready when somebody taps a
    window: loading FFmpeg takes longer than the first frame does."""

    def __init__(self, process: Process) -> None:
        self._process = process
        self._is_closed = False                # by us: its end is no news

    @classmethod
    async def start(cls) -> Self:
        return cls(await asyncio.create_subprocess_exec(
            *ourselves(), "--chain",
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            limit=1 << 20, creationflags=NO_WINDOW | ABOVE_NORMAL))

    @property
    def pid(self) -> int:
        return self._process.pid

    async def open(self, source: Source, wish: Wish, family: str = "") -> Opened:
        """Raises what the phone is told: `no_encoder`, `window_gone` or `view_failed`."""
        self._say({"t": "open", "window": source.window, "monitor": source.monitor,
                   "rect": source.rect, "stream": source.stream, "w": wish.most[0], "h": wish.most[1],
                   "codecs": wish.codecs, "rate": wish.rate, "family": family})
        try:
            async with asyncio.timeout(FIRST_FRAME_S):
                kind, body = await self._read()
        except TimeoutError:
            log.warning("no picture: no frame of a %s within %.1f s (encoder %s)",
                        "window" if source.window else "screen", FIRST_FRAME_S, family or "not known yet")
            raise Problem("view_failed") from None
        if kind != OPENED:
            raise self._problem(body)
        about = json.loads(body)
        return Opened(about["codec"], about["w"], about["h"], bytes.fromhex(about["header"]),
                      about["family"], about["is_place"])

    async def frames(self) -> AsyncIterator[Frame]:
        """Until the source is over. Every frame has to be answered with `taken`."""
        while True:
            kind, body = await self._read()
            if kind != FRAME:
                raise self._problem(body)
            time_us, is_key, *rect = FRAME_HEAD.unpack_from(body)
            yield Frame(time_us, bool(is_key), (rect[0], rect[1], rect[2], rect[3]),
                        memoryview(body)[FRAME_HEAD.size:])

    def taken(self) -> None:
        """The line has room again."""
        self._say({"t": "taken"})

    def ask_key(self) -> None:
        self._say({"t": "key"})

    def set_rate(self, bits: int) -> None:
        self._say({"t": "rate", "bits": bits})

    async def close(self) -> None:
        """The driver takes the encoder and the source back when their process ends."""
        self._is_closed = True
        if self._process.returncode is None:
            self._process.kill()
        await self._process.wait()

    async def _read(self) -> tuple[int, bytes]:
        assert self._process.stdout is not None
        try:
            kind, size = HEAD.unpack(await self._process.stdout.readexactly(HEAD.size))
            return kind, await self._process.stdout.readexactly(size)
        except asyncio.IncompleteReadError:         # it was ended, or a driver took it down
            return FAILED, b'{"code": "view_failed", "why": "the process ended"}'

    def _problem(self, body: bytes) -> Problem:
        failure = json.loads(body)
        if not self._is_closed:
            log.warning("no picture: %s", failure["why"])
        return Problem(failure["code"])

    def _say(self, message: dict[str, Any]) -> None:
        assert self._process.stdin is not None
        self._process.stdin.write(json.dumps(message).encode() + b"\n")


def ourselves() -> list[str]:
    """The command that starts this program once more. Nuitka's program is its own interpreter and
    knows no `-m`, and its `sys.executable` names a Python that is not there."""
    if is_packaged():
        return [psutil.Process().exe()]
    return [sys.executable, "-m", "opendex_remote"]


def is_packaged() -> bool:
    return "__compiled__" in globals()
