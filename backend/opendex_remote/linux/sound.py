"""How loud a Linux PC and its programs are (PulseAudio, or PipeWire in its place), and what plays on it
(MPRIS, which every player and browser speaks)."""
from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Iterable
from typing import Any

from ..media import Player
from ..programs import LONGEST, Program, look
from ..volumes import Session
from .bus import OURS, SESSION, Bus, BusError

log = logging.getLogger(__name__)

_FAMILY = "org.mpris.MediaPlayer2"
_AT, _PLAYER = "/org/mpris/MediaPlayer2", f"{_FAMILY}.Player"


def _percent(sound: Any) -> int:
    """Some desktops allow more than all."""
    return 0 if sound.mute else min(100, round(sound.volume.value_flat * 100))


class PulseOutput:
    """Belongs to the one thread that made it (sources.py)."""

    def __init__(self, pulse: Any = None) -> None:
        import pulsectl

        self._make = lambda: pulsectl.Pulse("OpenDeX Remote")
        self._error = pulsectl.PulseError
        self._pulse = pulse
        self._names: dict[int, str] = {}         # what a program calls itself, by its process

    def level(self) -> int | None:
        sink = self._sink()
        return None if sink is None else _percent(sink)

    def set(self, level: int) -> None:
        sink = self._sink()
        if sink is not None:
            self.change(sink, level)

    def sessions(self) -> Iterable[Session]:
        try:
            streams = self._line().sink_input_list()
        except self._error:
            self._lost()
            return
        for stream in streams:
            pid = str(stream.proplist.get("application.process.id", ""))
            if pid.isdigit():
                self._names[int(pid)] = stream.proplist.get("application.name", "")
                yield _Stream(int(pid), stream, self)

    def program(self, pid: int) -> Program | None:
        """With its own name; the file's is often one of a helper."""
        program = look(pid)
        name = self._names.get(pid)
        return program._replace(name=name[:LONGEST]) if program and name else program

    def change(self, sound: Any, level: int) -> None:
        try:
            self._line().volume_set_all_chans(sound, level / 100)
            if level:
                self._line().mute(sound, False)
        except self._error:
            self._lost()                         # what is read next says so

    def _sink(self) -> Any:
        try:
            line = self._line()
            return line.get_sink_by_name(line.server_info().default_sink_name)
        except self._error:                      # no device, or the server was started anew
            self._lost()
            return None

    def _line(self) -> Any:
        if self._pulse is None:
            self._pulse = self._make()
        return self._pulse

    def _lost(self) -> None:
        self._pulse = None


class _Stream:
    def __init__(self, pid: int, stream: Any, output: PulseOutput) -> None:
        self.pid = pid
        self.playing = not stream.corked
        self._stream = stream
        self._output = output

    def level(self) -> int:
        return _percent(self._stream)

    def set(self, level: int) -> None:
        self._output.change(self._stream, level)


class MprisPlayers:
    """Runs on the thread `media`; the bus has its own."""

    def __init__(self, bus: Bus) -> None:
        self._bus = bus
        self._tracks: dict[str, str] = {}        # a place is told together with its track

    async def _call(self, *call: Any) -> list[Any]:
        return await asyncio.wrap_future(
            asyncio.run_coroutine_threadsafe(self._bus.call(SESSION, *call), self._bus.loop))

    async def read(self) -> list[Player]:
        try:
            names = (await self._call(OURS, "/org/freedesktop/DBus", OURS, "ListNames"))[0]
        except BusError:
            return []
        found = await asyncio.gather(*(
            self._look(name) for name in names if name.startswith(f"{_FAMILY}.")))
        return [player for player in found if player is not None]

    async def _look(self, name: str) -> Player | None:
        about = f"{OURS}.Properties"
        try:
            player = (await self._call(name, _AT, about, "GetAll", "s", _PLAYER))[0]
            called = (await self._call(name, _AT, about, "Get", "ss", _FAMILY, "Identity"))[0]
        except BusError:                         # it went away while it was asked
            return None
        self._tracks[name] = str((player.get("Metadata") or {}).get("mpris:trackid", ""))
        return read(name, str(called), player, int(time.time() * 1_000))

    async def seek(self, app: str, to: int) -> bool:
        track = self._tracks.get(app, "")
        if not track.startswith("/"):
            return False
        return await self._does(app, "SetPosition", "ox", track, to * 1_000)

    async def toggle(self, app: str) -> bool:
        return await self._does(app, "PlayPause")

    async def skip(self, app: str, way: int) -> bool:
        return await self._does(app, "Next" if way > 0 else "Previous")

    async def _does(self, app: str, member: str, *arguments: Any) -> bool:
        try:
            await self._call(app, _AT, _PLAYER, member, *arguments)
        except BusError as error:
            log.info("%s", error)
            return False
        return True


def read(name: str, called: str, about: dict[str, Any], now: int) -> Player | None:
    """MPRIS counts in microseconds. A player that is stopped has nothing to show."""
    state = about.get("PlaybackStatus")
    if state not in ("Playing", "Paused"):
        return None
    length = int((about.get("Metadata") or {}).get("mpris:length") or 0) // 1_000
    pos = about.get("Position")
    return Player(
        name, state == "Playing", None if pos is None else max(0, int(pos) // 1_000),
        length if length > 0 else None, now,
        pos is not None and length > 0 and bool(about.get("CanSeek")), called[:LONGEST],
        (bool(about.get("CanGoPrevious")), bool(about.get("CanGoNext"))))
