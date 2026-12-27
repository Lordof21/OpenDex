"""What the phone itself plays, as OpenDeX's backend tells it: its players, its volume, and which of
its apps are heard here. Belongs to the event loop of the process."""
from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Callable, Coroutine
from typing import TYPE_CHECKING, Any, NamedTuple

from .media import Player
from .protocol import Problem

if TYPE_CHECKING:
    from .app_names import AppNames
    from .backend_client import Backend

log = logging.getLogger(__name__)

MUSIC = 3                                      # AudioManager.STREAM_MUSIC
ECHO_S = 0.4
SEEK_LOOKS_S = (0.3, 0.6)                      # when the phone is asked where the player is now
SEEK_NEAR_MS = 3_000
ROUTE_S = 10.0                                 # the phone opens a capture, or closes one


class Route(NamedTuple):
    """Where the sound of an app comes out: `pc`, `both` or `phone`, and how loud it is here."""

    where: str
    level: int


class PhoneSound(NamedTuple):
    """Read by another thread, so it is replaced as a whole."""

    is_there: bool = False
    level: int | None = None                   # of its media, None until the phone has told
    players: tuple[Player, ...] = ()           # `app` is the package
    routes: tuple[tuple[str, Route], ...] = ()
    one_stream: bool = False                   # Android 11 and 12: all of it comes here as one
    names: tuple[tuple[str, str], ...] = ()
    can_route: bool = False                    # each app's sound may be here, there or in both places


class PhoneMedia:
    """`tell` gets the new picture whenever something in it is different."""

    def __init__(
        self, backend: Backend, names: AppNames, tell: Callable[[PhoneSound], None],
        clock: Callable[[], float] = time.time,
    ) -> None:
        self._backend = backend
        self._names = names
        self._tell = tell
        self._clock = clock
        self._sound = PhoneSound()
        self._players: dict[str, Player] = {}
        self._routes: dict[str, Route] = {}
        self._level: int | None = None
        self._steps = 0                        # how many the phone's own volume has
        self._is_here = False                  # a phone is connected to OpenDeX
        self._one_stream = self._can_route = False
        self._echo: dict[str, float] = {}      # what we have just set, and until when it counts
        self._wanted: dict[str, tuple[int, bool]] = {}
        self._sending: asyncio.Task[None] | None = None
        self._running: set[asyncio.Task[None]] = set()
        backend.listeners.append(self)

    # --- what the backend tells ---

    async def joined(self) -> None:
        if (await self._backend.read("/devices/state"))["active_android_id"] is None:
            return
        self._is_here = True
        await self._look()

    async def _look(self) -> None:
        for path, take in (
            ("/media/status", self._take_media), ("/device/volumes", self._take_volumes),
            ("/audio/apps", self._take_routes),
        ):
            try:
                take(await self._backend.read(path))
            except Problem as problem:         # the others may still answer
                log.info("%s: %s", path, problem.code)
        self._publish()

    def heard(self, name: str, about: dict[str, Any]) -> None:
        if name == "device_media_update":
            self._take_media(about)
        elif name == "device_volumes_update":
            self._take_volumes(about)
        elif name == "app_audio_state":
            self._take_route(about)
        elif name == "app_audio_mode":
            self._take_mode(about["mode"])
        elif name == "device_connected":
            self._is_here = True
            self._begin(self._look())
            return
        elif name == "device_lost" and about["reason"] != "transport":
            self._forget()
        else:
            return
        self._publish()

    def left(self) -> None:
        self._forget()
        self._publish()

    def _forget(self) -> None:
        self._is_here = False
        self._players.clear()
        self._routes.clear()
        self._level = None
        self._steps = 0
        self._one_stream = self._can_route = False

    def _begin(self, work: Coroutine[Any, Any, None]) -> None:
        task = asyncio.create_task(work)
        self._running.add(task)
        task.add_done_callback(self._running.discard)

    def _take_media(self, about: dict[str, Any]) -> None:
        """All sessions of the phone, or the news of one."""
        now = int(self._clock() * 1_000)
        sessions = about.get("sessions")
        if isinstance(sessions, list):
            self._players = {one["package"]: _player(one, now) for one in sessions}
        elif about.get("active"):
            self._players[about["package"]] = _player(about, now)
        elif "error" not in about:             # the phone's word that nothing plays
            self._players.clear()

    def _take_volumes(self, about: dict[str, Any]) -> None:
        if about.get("ok") is False:           # it does not answer: better none than an old one
            self._level = None
        for stream in about.get("streams") or ():
            if stream["id"] == MUSIC and stream["max"] > 0:
                self._steps = stream["max"]
                if not self._is_echo("phone:media"):
                    self._level = 0 if stream["muted"] else _percent(
                        stream["current"] / stream["max"])

    def _take_mode(self, mode: str) -> None:
        self._one_stream, self._can_route = mode == "legacy", mode == "per_app"

    def _take_routes(self, about: dict[str, Any]) -> None:
        self._take_mode(about["mode"])
        self._routes.clear()
        for app in about["apps"]:
            self._take_route(app)

    def _take_route(self, app: dict[str, Any]) -> None:
        package = app["package"]
        if not app["windows"]:
            self._routes.pop(package, None)
        elif not self._is_echo(package):
            level = 0 if app["muted"] else _percent(app["volume"])
            self._routes[package] = Route(app["live_route"], level)

    def _publish(self) -> None:
        packages = self._players.keys() | self._routes.keys()
        sound = PhoneSound(
            self._backend.state == "running" and self._is_here,
            self._level, tuple(self._players.values()), tuple(self._routes.items()),
            self._one_stream, tuple((one, self._names.of(one)) for one in sorted(packages)),
            self._can_route,
        )
        if sound != self._sound:
            before, self._sound = self._sound, sound
            self._tell(sound)
            if sound.names != before.names:
                self._begin(self._learn(packages))

    async def _learn(self, packages: set[str]) -> None:
        await self._names.learn(packages)
        self._publish()

    # --- what a phone wants ---

    def set_volume(self, target: str, level: int, final: bool) -> None:
        """`target`: `phone:media` or a package. The last wish counts, and none leaves while the one
        before is still on its way."""
        if target == "phone:media":
            if self._level is None:            # the phone has not told how many steps it has
                return
            self._level = level
        else:
            route = self._routes.get(target)
            if route is None or route.where == "phone":
                return
            self._routes[target] = route._replace(level=level)
        self._echo[target] = asyncio.get_running_loop().time() + ECHO_S
        self._wanted.pop(target, None)         # to the end of the row
        self._wanted[target] = (level, final)
        if self._sending is None or self._sending.done():
            self._sending = asyncio.create_task(self._send(), name="phone-volume")
        self._publish()

    async def _send(self) -> None:
        step = -1
        while self._wanted:
            target = next(iter(self._wanted))
            level, final = self._wanted.pop(target)
            try:
                if target != "phone:media":
                    body: dict[str, Any] = {"volume": level / 100}
                    if not final:
                        body["live"] = True
                    elif level:
                        body["muted"] = False
                    await self._backend.change(
                        f"/audio/apps/{target}", body, otherwise="timeout", method="PUT")
                elif (wanted := round(level * self._steps / 100)) != step:
                    step = wanted
                    await self._backend.change(
                        "/device/volumes", {"stream_id": MUSIC, "value": step}, otherwise="timeout")
            except Problem as problem:
                log.info("a volume of the phone: %s", problem.code)

    async def seek(self, package: str, to: int) -> None:
        """Returns when the player is there."""
        if self._players.get(package) is None:
            raise Problem("source_gone")
        answer = await self._backend.change(
            "/media/seek", {"position": to, "package": package}, otherwise="seek_failed")
        if answer["ok"] is True:
            for pause in SEEK_LOOKS_S:
                await asyncio.sleep(pause)
                self._take_media(await self._backend.read("/media/status?fresh=true"))
                self._publish()
                pos = self._place(package)
                if pos is not None and abs(pos - to) <= SEEK_NEAR_MS:
                    return
        raise Problem("seek_failed")

    async def jump(self, package: str, by: int) -> None:
        pos = self._place(package)
        if pos is None:
            raise Problem("source_gone")
        length = self._players[package].len
        await self.seek(package, max(0, pos + by if length is None else min(pos + by, length)))

    def _place(self, package: str) -> int | None:
        player = self._players.get(package)
        return None if player is None else player.now(int(self._clock() * 1_000))

    async def route(self, package: str, where: str) -> None:
        """`where`: `pc`, `phone` or `both`. The same as in the desktop's media center, also for an app without a window."""
        if package not in self._routes:
            if package not in self._players:
                raise Problem("source_gone")
            if where == "phone":               # there it is
                return
        body: dict[str, Any] = {"route": where}
        if where != "phone" and package not in self._routes:
            body["standalone"] = True
        app = await self._backend.change(
            f"/audio/apps/{package}", body, otherwise="route_failed", within=ROUTE_S, method="PUT")
        self._echo.pop(package, None)
        self._take_route(app)
        self._publish()
        if app["live_route"] != where:
            log.info("the sound of %s stays on %s: %s", package, app["live_route"], app.get("error"))
            raise Problem("route_failed")

    async def toggle(self, package: str) -> None:
        await self._act(package, "toggle")

    async def skip(self, package: str, way: int) -> None:
        await self._act(package, "next" if way > 0 else "prev")

    async def _act(self, package: str, action: str) -> None:
        answer = await self._backend.change(
            "/media/action", {"action": action, "package": package}, otherwise="source_gone")
        if answer["ok"] is not True:
            raise Problem("source_gone")

    def _is_echo(self, target: str) -> bool:
        return self._echo.get(target, 0.0) > asyncio.get_running_loop().time()


def _player(session: dict[str, Any], now: int) -> Player:
    length = int(session.get("duration") or 0)
    # An older helper on the phone does not say whether it can be wound: then it is tried.
    can_seek = session.get("can_seek")
    return Player(
        session["package"], bool(session["is_playing"]), max(0, int(session["position"])),
        length if length > 0 else None, now, length > 0 if can_seek is None else bool(can_seek),
        skips=(bool(session.get("can_prev")), bool(session.get("can_next"))),
    )


def _percent(share: float) -> int:
    return round(min(1.0, max(0.0, share)) * 100)
