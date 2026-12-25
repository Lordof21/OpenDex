"""How loud this PC and its programs are. Everything here runs on the one thread that made it
(sources.py). Windows offers to call back on every change; asking a few times a second needs no such
threads and also notices the headphones that were just plugged in.
"""
from __future__ import annotations

from collections.abc import Callable, Iterable
from typing import Any, NamedTuple, Protocol

from . import programs
from .programs import Program

_PLAYBACK, _MULTIMEDIA = 0, 1
_ACTIVE, _EXPIRED = 1, 2


class Sound(NamedTuple):
    """One program, with all the streams that it plays."""

    key: str
    program: Program
    level: int
    playing: bool


class Session(Protocol):
    """One stream of a program."""

    pid: int
    playing: bool

    def level(self) -> int: ...

    def set(self, level: int) -> None: ...


class Output(Protocol):
    """Where the sound comes out. `None` for a level while there is nothing."""

    def level(self) -> int | None: ...

    def set(self, level: int) -> None: ...

    def sessions(self) -> Iterable[Session]: ...


class Volumes:
    def __init__(
        self, output: Output | None = None,
        look: Callable[[int], Program | None] = programs.look,
    ) -> None:
        self._output = output or WindowsOutput()
        self._look = look
        self._known: dict[int, Program | None] = {}

    def main(self) -> int | None:
        return self._output.level()

    def set_main(self, level: int) -> None:
        self._output.set(level)

    def apps(self) -> list[Sound]:
        """Without OpenDeX: what it plays is the phone's, and has its level there."""
        return [
            Sound(
                program.key, program, max(one.level() for one in sessions),
                any(one.playing for one in sessions),
            )
            for program, sessions in self._groups()
            if not program.is_opendex
        ]

    def own(self) -> int | None:
        """How loud OpenDeX itself is here, None while it is silent. On an older Android all that
        the phone plays comes in this one stream."""
        levels = [
            one.level() for program, sessions in self._groups() if program.is_opendex
            for one in sessions
        ]
        return max(levels, default=None)

    def set_own(self, level: int) -> None:
        for program, sessions in self._groups():
            if program.is_opendex:
                for session in sessions:
                    session.set(level)

    def set_app(self, key: str, level: int) -> bool:
        """All of its streams, as Windows' own mixer does. False when it is gone."""
        for program, sessions in self._groups():
            if program.key == key:
                for session in sessions:
                    session.set(level)
                return True
        return False

    def _groups(self) -> list[tuple[Program, list[Session]]]:
        groups: dict[str, tuple[Program, list[Session]]] = {}
        sessions = list(self._output.sessions())
        # A number may be another process by the time it comes back.
        self._known = {one.pid: self._program(one.pid) for one in sessions}
        for session in sessions:
            program = self._known[session.pid]
            if program is not None:
                groups.setdefault(program.key, (program, []))[1].append(session)
        return list(groups.values())

    def _program(self, pid: int) -> Program | None:
        return self._known[pid] if pid in self._known else self._look(pid)


# --- Windows ---

class WindowsOutput:
    """The device that Windows plays on at the moment, asked anew every time."""

    def __init__(self) -> None:
        from comtypes import CLSCTX_ALL, CLSCTX_INPROC_SERVER, COMError, CoCreateInstance
        from pycaw.api.audioclient import ISimpleAudioVolume
        from pycaw.api.audiopolicy import IAudioSessionControl2, IAudioSessionManager2
        from pycaw.api.endpointvolume import IAudioEndpointVolume
        from pycaw.api.mmdeviceapi import IMMDeviceEnumerator
        from pycaw.constants import CLSID_MMDeviceEnumerator

        self._error = COMError
        self._context = CLSCTX_ALL
        self._interfaces = (IAudioEndpointVolume, IAudioSessionManager2)
        self._session_interfaces = (IAudioSessionControl2, ISimpleAudioVolume)
        self._devices = CoCreateInstance(
            CLSID_MMDeviceEnumerator, IMMDeviceEnumerator, CLSCTX_INPROC_SERVER)
        self._id = ""
        self._volume: Any = None
        self._manager: Any = None

    def level(self) -> int | None:
        try:
            self._follow()
            return 0 if self._volume.GetMute() else _percent(
                self._volume.GetMasterVolumeLevelScalar())
        except self._error:                    # no device, or it was pulled out just now
            return None

    def set(self, level: int) -> None:
        try:
            self._follow()
            self._volume.SetMasterVolumeLevelScalar(level / 100, None)
            if level:
                self._volume.SetMute(0, None)
        except self._error:
            pass                               # what was read next says so

    def sessions(self) -> Iterable[Session]:
        try:
            self._follow()
            streams = self._manager.GetSessionEnumerator()
            for number in range(streams.GetCount()):
                control, volume = (
                    streams.GetSession(number).QueryInterface(interface)
                    for interface in self._session_interfaces
                )
                pid, state = control.GetProcessId(), control.GetState()
                if pid and state != _EXPIRED:  # without a process it is Windows' own sounds
                    yield _Stream(pid, state == _ACTIVE, volume, self._error)
        except self._error:
            return

    def _follow(self) -> None:
        device = self._devices.GetDefaultAudioEndpoint(_PLAYBACK, _MULTIMEDIA)
        name = device.GetId()
        if name == self._id:
            return
        self._volume, self._manager = (
            device.Activate(interface._iid_, self._context, None).QueryInterface(interface)
            for interface in self._interfaces
        )
        self._id = name


class _Stream:
    def __init__(self, pid: int, playing: bool, volume: Any, error: type[Exception]) -> None:
        self.pid = pid
        self.playing = playing
        self._volume = volume
        self._error = error

    def level(self) -> int:
        try:
            return 0 if self._volume.GetMute() else _percent(self._volume.GetMasterVolume())
        except self._error:
            return 0

    def set(self, level: int) -> None:
        try:
            self._volume.SetMasterVolume(level / 100, None)
            if level:
                self._volume.SetMute(0, None)
        except self._error:
            pass


def _percent(share: float) -> int:
    return round(share * 100)
