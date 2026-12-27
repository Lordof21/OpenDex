"""What makes a sound or can be wound, on this PC and on the phone, in the one list that the phone
shows (docs/PHONE_APP_PROTOCOL.md, "Source").

This PC is read on a thread of its own while at least one phone is connected; what the phone plays
comes from phone_media.py. `messages` is replaced as a whole, so whoever looks at it needs no lock,
and sees by its identity whether it is news.
"""
from __future__ import annotations

import asyncio
import hashlib
import logging
import threading
import time
from collections.abc import Callable, Coroutine, Mapping, Sequence
from pathlib import PureWindowsPath
from typing import TYPE_CHECKING, Any, NamedTuple

from .media import Player
from .phone_media import PhoneSound, Route
from .protocol import Problem
from .volumes import Sound, Volumes

if TYPE_CHECKING:
    from .media import Players
    from .phone_media import PhoneMedia

log = logging.getLogger(__name__)

MAIN, PHONE, ALL_OF_PHONE = "pc:main", "phone:media", "phone:all"
PHONE_APP = "phone:app:"
MOST = 24
LOOK_S, LOOK_AT_APPS_S = 0.25, 1.0
ECHO_S = 0.4                    # the old level still comes back that long after a new one was set
SEEK_S, SEEK_LOOK_S, SEEK_NEAR_MS = 1.2, 0.1, 3_000
ASIDE_MS = 700                  # a place that is this close to where it had to be by now is no news

BROWSERS = frozenset(("chrome", "msedge", "firefox", "brave", "opera", "vivaldi", "arc", "zen"))
# They tell Windows nothing. While one is in front its arrow keys wind it.
WITH_KEYS = frozenset((
    "vlc", "mpv", "mpc-hc", "mpc-hc64", "mpc-be", "mpc-be64", "potplayermini", "potplayermini64",
    "smplayer", "kmplayer", "kmplayer64",
))

Message = dict[str, Any]
Item = dict[str, Any]
NOTHING: Message = {"items": [], "volume": None, "video": None}


class Messages(NamedTuple):
    """For the phone that OpenDeX works with, and for another one, whose list has only this PC."""

    whole: Message = NOTHING
    pc: Message = NOTHING


class Here(NamedTuple):
    """What this PC plays at one moment."""

    main: int | None = None
    apps: Sequence[Sound] = ()
    players: Sequence[Player] = ()
    own: int | None = None      # OpenDeX itself
    front: str = ""             # the .exe of the window in front


class Machine(NamedTuple):
    volumes: Volumes
    players: Players
    front: Callable[[], str]


class Starts:
    """Who began to play last. Windows and Android tell only who plays now."""

    def __init__(self) -> None:
        self._playing: set[str] = set()
        self._order: dict[str, int] = {}
        self._last = 0

    def note(self, playing: set[str], known: set[str]) -> Mapping[str, int]:
        for source in sorted(playing - self._playing):
            self._last += 1
            self._order[source] = self._last
        self._playing = playing
        self._order = {source: number for source, number in self._order.items() if source in known}
        return self._order


def app_id(key: str) -> str:
    """No path of this PC reaches the phone."""
    return "pc:app:" + hashlib.sha256(key.encode()).hexdigest()[:16]


def build(here: Here, phone: PhoneSound, starts: Starts) -> Messages:
    ours, theirs = _pc_items(here), _phone_items(here, phone)
    everything = [*ours, *theirs]
    if len(ours) == 1 and here.main is None and not theirs:
        return Messages()
    order = starts.note(
        {item["id"] for item in everything if item["playing"]}, {item["id"] for item in everything})
    for item in everything:
        item["order"] = order.get(item["id"], 0)
    return Messages(_message(everything), _message(ours))


def _message(items: list[Item]) -> Message:
    # Who plays comes first, so that a list that is too long loses the silent ones.
    items = sorted(items, key=lambda item: (
        item["id"] not in (MAIN, PHONE), not item["playing"], item["name"].casefold()))[:MOST]
    windable = [item for item in items if item["video"] and _can_move(item["video"])]
    last = max(windable, key=lambda item: (item["playing"], item["order"]), default=None)
    return {"items": items, "volume": _main_volume(items), "video": last["id"] if last else None}


def _can_move(video: dict[str, Any]) -> bool:
    return bool(video["seekable"] or video["arrows"])


def _main_volume(items: list[Item]) -> str:
    """This PC's, unless all that is heard comes out of the phone."""
    def is_heard_there(item: Item) -> bool:
        return item["side"] == "phone" and item["level"] is None

    playing = [item for item in items if item["playing"]]
    phone_only = bool(playing) and all(map(is_heard_there, playing))
    has_level = any(item["id"] == PHONE and item["level"] is not None for item in items)
    return PHONE if phone_only and has_level else MAIN


def _pc_items(here: Here) -> list[Item]:
    items = [_item(MAIN, "pc", "", here.main)]
    unclaimed = [player for player in here.players if not player.is_opendex]
    # A program with two players is wound by the one that plays.
    unclaimed.sort(key=lambda player: not player.playing)
    for app in here.apps:
        stem = PureWindowsPath(app.program.path).stem.lower()
        own = [player for player in unclaimed if player.belongs_to(app.program)]
        unclaimed = [player for player in unclaimed if player not in own]
        is_front = PureWindowsPath(app.program.path).name.lower() == here.front
        playing = own[0].playing if own else app.playing
        video = _video(own[0], is_front) if own else None
        if video is None and is_front and stem in WITH_KEYS:
            video = {**_NO_PLACE, "arrows": True}
        items.append(_item(
            app_id(app.key), "pc", app.program.name, app.level, playing, video,
            browser=stem in BROWSERS,
        ))
    # It has made no sound yet, or its sound belongs to a program with another name. No guess.
    items.extend(
        _item(app_id(player.app), "pc", player.name, None, player.playing, _video(player, False))
        for player in unclaimed
    )
    return items


def _phone_items(here: Here, phone: PhoneSound) -> list[Item]:
    if not phone.is_there:
        return []
    items = [_item(PHONE, "phone", "", phone.level)]
    if phone.one_stream and here.own is not None:
        items.append(_item(ALL_OF_PHONE, "phone", "", here.own))
    players = {player.app: player for player in phone.players}
    routes, names = dict(phone.routes), dict(phone.names)
    for package in sorted(players.keys() | routes.keys()):
        player = players.get(package)
        route = routes.get(package, Route("phone", 0))
        if player is None and route.where == "phone":
            continue                           # a silent app on the phone is nothing to adjust
        item = _item(
            PHONE_APP + package, "phone", names.get(package, package),
            None if route.where == "phone" else route.level,
            player is not None and player.playing,
            None if player is None else _video(player, False), copy=route.where == "both",
        )
        items.append({**item, "where": route.where} if phone.can_route else item)
    return items


def _item(
    number: str, side: str, name: str, level: int | None, playing: bool = False,
    video: dict[str, Any] | None = None, *, copy: bool = False, browser: bool = False,
) -> Item:
    return {
        "id": number, "side": side, "name": name, "level": level, "copy": copy,
        "playing": playing, "video": video, "order": 0, **({"browser": True} if browser else {}),
    }


_NO_PLACE = {"pos": None, "len": None, "at": 0, "seekable": False, "live": False}


def _video(player: Player, is_front: bool) -> dict[str, Any]:
    return {
        "pos": player.pos, "len": player.len, "at": player.at, "seekable": player.seekable,
        "arrows": is_front and not player.seekable,
        "live": player.playing and player.len is None and not player.seekable,
        **{name: True for name, can in zip(("prev", "next"), player.skips, strict=True) if can},
    }


def stamped(message: Message, now: int) -> Message:
    """With the time at which it leaves, so that the phone needs no clock like ours."""
    return {**message, "items": [
        {**item, "video": item["video"] and {**item["video"], "now": now}}
        for item in message["items"]
    ]}


def settled(new: Messages, old: Messages) -> Messages:
    """The old one where nothing is news. A player that goes on as it should tells a new place each
    time, and that is none."""
    return Messages(*(_same(ours, before) for ours, before in zip(new, old, strict=True)))


def _same(new: Message, old: Message) -> Message:
    before = {item["id"]: item["video"] for item in old["items"]}
    for item in new["items"]:
        video, known = item["video"], before.get(item["id"])
        if video and known and _goes_on(video, known, item["playing"]):
            item["video"] = {**video, "pos": known["pos"], "at": known["at"]}
    return old if new == old else new


def _goes_on(video: dict[str, Any], known: dict[str, Any], playing: bool) -> bool:
    if video["pos"] is None or known["pos"] is None or video["len"] != known["len"]:
        return False
    passed = video["at"] - known["at"] if playing else 0
    return bool(abs(video["pos"] - known["pos"] - passed) <= (ASIDE_MS if playing else 0))


class Sources:
    def __init__(
        self, open_machine: Callable[[], Machine] | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.messages = Messages()
        self._open_machine = open_machine or _open_machine
        self._clock = clock
        self._thread: threading.Thread | None = None
        self._last: threading.Thread | None = None          # also after `stop`: it may not be over yet
        self._over = threading.Event()
        self._loop: asyncio.AbstractEventLoop
        self._wake: asyncio.Event
        self._machine: Machine
        self._phone = PhoneSound()
        self._phone_media: PhoneMedia | None = None
        self._starts = Starts()
        self._apps: list[Sound] = []
        self._players: list[Player] = []
        self._own: int | None = None
        self._looked = -LOOK_AT_APPS_S
        self._told = False                             # that the players cannot be read
        self._wanted: dict[str, int] = {}              # set by phones, not yet by us
        self._echo: dict[str, tuple[int, float]] = {}  # what we have set, and until when it counts

    # --- from the event loop of the process ---

    def start(self) -> None:
        self._over = threading.Event()
        self._thread = self._last = threading.Thread(
            target=self._run, args=(self._over, self._last), name="media", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        """Does not wait: the thread of a new start does, before it touches what the old one still uses."""
        self._over.set()
        self._thread = None
        self.messages = Messages()

    def listen_to(self, phone_media: PhoneMedia) -> None:
        self._phone_media = phone_media

    def phone_plays(self, phone: PhoneSound) -> None:
        self._phone = phone
        self._hurry()

    def set_volume(self, source: str, level: int, final: bool) -> None:
        """The last wish counts; one that was overtaken is never carried out."""
        if source == PHONE or source.startswith(PHONE_APP):
            if self._phone_media is not None:
                self._phone_media.set_volume(source.removeprefix(PHONE_APP), level, final)
            return
        self._wanted[source] = level
        self._hurry()

    async def seek(self, source: str, to: int) -> None:
        """Returns when the player is there."""
        if source.startswith(PHONE_APP):
            await self._phone_player().seek(source.removeprefix(PHONE_APP), to)
        else:
            await self._ask(self._seek(source, lambda _pos: to))

    async def jump(self, source: str, by: int) -> None:
        if source.startswith(PHONE_APP):
            await self._phone_player().jump(source.removeprefix(PHONE_APP), by)
        else:
            await self._ask(self._seek(source, lambda pos: pos + by))

    async def route(self, source: str, where: str) -> None:
        """Where the sound of an app of the phone comes out."""
        if not source.startswith(PHONE_APP):
            raise Problem("route_failed")
        await self._phone_player().route(source.removeprefix(PHONE_APP), where)

    async def toggle(self, source: str) -> None:
        if source.startswith(PHONE_APP):
            await self._phone_player().toggle(source.removeprefix(PHONE_APP))
        else:
            await self._ask(self._toggle(source))

    async def skip(self, source: str, way: int) -> None:
        """To the next track, or to the one before with -1."""
        if source.startswith(PHONE_APP):
            await self._phone_player().skip(source.removeprefix(PHONE_APP), way)
        else:
            await self._ask(self._skip(source, way))

    def takes_keys(self, source: str) -> bool:
        """Whether its window is in front and nothing but the keyboard winds it."""
        return any(
            item["id"] == source and item["video"] and item["video"]["arrows"]
            for item in self.messages.pc["items"]
        )

    def _phone_player(self) -> PhoneMedia:
        if self._phone_media is None or not self._phone.is_there:
            raise Problem("source_gone")
        return self._phone_media

    def _hurry(self) -> None:
        if self._thread is not None:
            try:
                self._loop.call_soon_threadsafe(self._wake.set)
            except (AttributeError, RuntimeError):     # not up yet, and it looks by itself; or over
                pass

    async def _ask(self, work: Coroutine[Any, Any, None]) -> None:
        """Lets the thread do it: what it has opened belongs to it."""
        try:
            done = asyncio.run_coroutine_threadsafe(work, self._loop)
        except (AttributeError, RuntimeError):         # not up yet, or over
            work.close()
            raise Problem("source_gone") from None
        await asyncio.wrap_future(done)

    # --- the thread `media` ---

    def _run(self, over: threading.Event, before: threading.Thread | None) -> None:
        if before is not None:
            before.join()
        try:
            asyncio.run(self._watch(over))
        except Exception:
            log.exception("the levels cannot be read")
            self.messages = Messages()

    async def _watch(self, over: threading.Event) -> None:
        self._machine = self._open_machine()
        self._loop, self._wake = asyncio.get_running_loop(), asyncio.Event()
        self._looked = -LOOK_AT_APPS_S
        while not over.is_set():
            self._carry_out()
            if self._clock() - self._looked >= LOOK_AT_APPS_S:
                await self._look()
            messages = settled(build(self._here(), self._phone, self._starts), self.messages)
            if not over.is_set():
                self.messages = messages
            try:
                await asyncio.wait_for(self._wake.wait(), LOOK_S)
            except TimeoutError:
                pass
            self._wake.clear()

    async def _look(self) -> None:
        self._looked = self._clock()
        self._apps = self._machine.volumes.apps()
        self._own = self._machine.volumes.own()
        try:
            self._players = await self._machine.players.read()
            self._told = False
        except Exception:                      # the levels do without: they are what is looked for first
            self._players = []
            if not self._told:
                self._told = True
                log.exception("the players of this PC cannot be read")

    def _carry_out(self) -> None:
        while self._wanted:
            source, level = self._wanted.popitem()
            if source == MAIN:
                self._machine.volumes.set_main(level)
            elif source == ALL_OF_PHONE:
                self._machine.volumes.set_own(level)
            elif key := next((app.key for app in self._apps if app_id(app.key) == source), None):
                self._machine.volumes.set_app(key, level)
            else:
                continue
            self._echo[source] = (level, self._clock() + ECHO_S)

    def _here(self) -> Here:
        now = self._clock()
        self._echo = {source: echo for source, echo in self._echo.items() if echo[1] > now}
        level = {source: level for source, (level, _) in self._echo.items()}
        return Here(
            level.get(MAIN, self._machine.volumes.main()),
            [app._replace(level=level.get(app_id(app.key), app.level)) for app in self._apps],
            self._players, level.get(ALL_OF_PHONE, self._own), self._machine.front(),
        )

    def _player(self, source: str) -> Player:
        program = next((app.program for app in self._apps if app_id(app.key) == source), None)
        own = [
            player for player in self._players
            if (player.belongs_to(program) if program else app_id(player.app) == source)
        ]
        if not own:
            raise Problem("source_gone")
        return min(own, key=lambda player: not player.playing)

    async def _seek(self, source: str, where: Callable[[int], int]) -> None:
        player = self._player(source)
        pos = player.now(_milliseconds())
        if pos is None:
            raise Problem("seek_failed")
        to = max(0, where(pos))
        if player.len is not None:
            to = min(to, player.len)
        if not await self._machine.players.seek(player.app, to):
            raise Problem("seek_failed")
        until = self._clock() + SEEK_S
        while self._clock() < until:
            await asyncio.sleep(SEEK_LOOK_S)
            await self._look()
            now = self._player(source).now(_milliseconds())
            if now is not None and abs(now - to) <= SEEK_NEAR_MS:
                self._wake.set()
                return
        self._wake.set()                       # the phone is shown where it really is
        raise Problem("seek_failed")

    async def _toggle(self, source: str) -> None:
        self._done(await self._machine.players.toggle(self._player(source).app))

    async def _skip(self, source: str, way: int) -> None:
        self._done(await self._machine.players.skip(self._player(source).app, way))

    def _done(self, has_taken_it: bool) -> None:
        if not has_taken_it:
            raise Problem("source_gone")
        self._looked = -LOOK_AT_APPS_S
        self._wake.set()


def _milliseconds() -> int:
    return int(time.time() * 1_000)


def _open_machine() -> Machine:
    from .com import enter
    from .desk import Desk
    from .media import WindowsPlayers

    enter()
    return Machine(Volumes(), WindowsPlayers(), Desk().front)
