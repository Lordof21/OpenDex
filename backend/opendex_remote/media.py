"""What plays on this PC and where it is: the players that Windows shows on its lock screen.

Everything here runs on the one thread that made it (sources.py). What is playing, a title or an
artist, is never asked for.
"""
from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import PureWindowsPath
from typing import Any, NamedTuple, Protocol

from .programs import Program

# Firefox tells Windows a number made of its folder. This is the one of its usual folder.
_FIREFOX = "308046b0af4a39cb"
_ENGINE = "msedgewebview2"
_TICKS = 10_000                                # of 100 ns in a millisecond
_NEVER = 2000                                  # who has told no place has one from the year 1601


class Player(NamedTuple):
    app: str                                   # what Windows calls it: a file or a name
    playing: bool
    pos: int | None                            # ms, at the time `at`
    len: int | None                            # ms; None for a live stream
    at: int                                    # ms since 1970
    seekable: bool
    called: str = ""                           # by its own account, where the system passes that on
    skips: tuple[bool, bool] = (False, False)  # whether there is a track before this one, and after it

    def now(self, clock: int) -> int | None:
        """Where it is at the time `clock`. Players tell their place only now and then."""
        if self.pos is None:
            return None
        pos = self.pos + (max(0, clock - self.at) if self.playing else 0)
        return pos if self.len is None else min(pos, self.len)

    def belongs_to(self, program: Program) -> bool:
        if program.package:
            return self.app.partition("!")[0] == program.package
        name = PureWindowsPath(self.app.lower()).name
        words = name.replace("!", ".").replace(_FIREFOX, "firefox").split(".")
        if "chromium" in words:                # what Chrome calls itself, too
            words.append("chrome")
        return PureWindowsPath(program.path).stem.lower() in words

    @property
    def is_opendex(self) -> bool:
        """What OpenDeX plays is the phone's, and stands there with the phone's own name."""
        name = self.app.lower()
        return "opendex" in name or _ENGINE in name or "opendex" in self.called.lower()

    @property
    def name(self) -> str:
        """For a player that makes no sound just now, so that no program is known for it."""
        if self.called:
            return self.called
        family, _, app = self.app.partition("!")
        if app and app.lower() != "app":
            return app
        if "_" in family and not family.lower().endswith(".exe"):
            return family.partition("_")[0].rpartition(".")[2]
        return PureWindowsPath(family).stem.capitalize()


class Players(Protocol):
    async def read(self) -> list[Player]: ...

    async def seek(self, app: str, to: int) -> bool:
        """Whether it has taken the wish; whether it goes there shows only by itself."""
        ...

    async def toggle(self, app: str) -> bool: ...

    async def skip(self, app: str, way: int) -> bool:
        """`way`: 1 to the next track, -1 to the one before."""
        ...


def load() -> None:
    """Everything of Windows that a look at the players needs. Raises when something was not packed."""
    import winrt.windows.foundation
    import winrt.windows.foundation.collections
    import winrt.windows.media.control
    import winrt.windows.storage.streams  # noqa: F401


class WindowsPlayers:
    def __init__(self) -> None:
        self._manager: Any = None

    async def read(self) -> list[Player]:
        try:
            return [self._look(session) for session in await self._sessions()]
        except OSError:                        # it went away while it was asked
            return []

    async def seek(self, app: str, to: int) -> bool:
        session = await self._find(app)
        if session is None:
            return False
        try:
            start = session.get_timeline_properties().start_time
            ticks = to * _TICKS + start // timedelta(microseconds=1) * 10
            return bool(await session.try_change_playback_position_async(ticks))
        except OSError:
            return False

    async def toggle(self, app: str) -> bool:
        session = await self._find(app)
        try:
            return session is not None and bool(await session.try_toggle_play_pause_async())
        except OSError:
            return False

    async def skip(self, app: str, way: int) -> bool:
        session = await self._find(app)
        try:
            return session is not None and bool(await (
                session.try_skip_next_async() if way > 0 else session.try_skip_previous_async()))
        except OSError:
            return False

    async def _sessions(self) -> list[Any]:
        if self._manager is None:
            from winrt.windows.media.control import (
                GlobalSystemMediaTransportControlsSessionManager as Manager,
            )
            self._manager = await Manager.request_async()
        return list(self._manager.get_sessions())

    async def _find(self, app: str) -> Any | None:
        try:
            found = (one for one in await self._sessions() if one.source_app_user_model_id == app)
            return next(found, None)
        except OSError:
            return None

    @staticmethod
    def _look(session: Any) -> Player:
        info, line = session.get_playback_info(), session.get_timeline_properties()
        playing = info.playback_status.name == "PLAYING"
        length = (line.end_time - line.start_time) // timedelta(milliseconds=1)
        told: datetime = line.last_updated_time
        pos = (line.position - line.start_time) // timedelta(milliseconds=1)
        knows = told.year > _NEVER
        return Player(
            session.source_app_user_model_id, playing, max(0, pos) if knows else None,
            length if length > 0 else None,
            int(told.astimezone(UTC).timestamp() * 1_000) if knows else 0,
            knows and bool(info.controls.is_playback_position_enabled),
            skips=(bool(info.controls.is_previous_enabled), bool(info.controls.is_next_enabled)),
        )
