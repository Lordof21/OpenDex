"""The list of what makes a sound or can be wound (sources.py, volumes.py, media.py)."""
from __future__ import annotations

import asyncio
import time
from collections.abc import Iterator
from typing import Any

import pytest
from remote_fakes import Pc, PhoneEnd

from opendex_remote import sources, volumes
from opendex_remote.media import Player
from opendex_remote.phone_media import PhoneSound, Route
from opendex_remote.programs import Program
from opendex_remote.protocol import Problem
from opendex_remote.sources import (
    ALL_OF_PHONE, MAIN, MOST, NOTHING, PHONE, Here, Item, Machine, Message, Messages, Sources,
    Starts, app_id, build, settled, stamped,
)
from opendex_remote.volumes import Sound, Volumes

CHROME = Program(r"C:\Programs\chrome.exe", "", "Google Chrome", False)
SPOTIFY = Program(r"C:\Apps\Spotify.exe", "Spotify_x", "Spotify", False)
OWN = Program(r"C:\OpenDeX\msedgewebview2.exe", "", "WebView2", True)


class Stream:
    def __init__(self, pid: int, level: int, playing: bool = False) -> None:
        self.pid = pid
        self.playing = playing
        self.now = level

    def level(self) -> int:
        return self.now

    def set(self, level: int) -> None:
        self.now = level


class Speakers:
    def __init__(self, *streams: Stream) -> None:
        self.now: int | None = 40
        self.streams = list(streams)

    def level(self) -> int | None:
        return self.now

    def set(self, level: int) -> None:
        self.now = level

    def sessions(self) -> list[Stream]:
        return self.streams


PROGRAMS = {1: CHROME, 2: CHROME, 3: SPOTIFY, 4: OWN}


@pytest.fixture
def speakers() -> Speakers:
    return Speakers(Stream(1, 80), Stream(2, 30, True), Stream(3, 55), Stream(4, 90, True),
                    Stream(5, 10))


# --- programs ---

def test_a_program_is_one_row_with_all_its_streams(speakers: Speakers) -> None:
    apps = Volumes(speakers, PROGRAMS.get).apps()
    assert [(app.program.name, app.level, app.playing) for app in apps] == [
        ("Google Chrome", 80, True), ("Spotify", 55, False),
    ], "without OpenDeX itself, and without a process that is gone"


def test_all_streams_of_a_program_are_set_and_no_other(speakers: Speakers) -> None:
    mixer = Volumes(speakers, PROGRAMS.get)
    assert mixer.set_app(CHROME.key, 20)
    assert [stream.now for stream in speakers.streams] == [20, 20, 55, 90, 10]
    assert not mixer.set_app("gone", 20)
    assert mixer.own() == 90, "its own is not in the list, and has a way of its own"
    mixer.set_own(15)
    assert speakers.streams[3].now == 15


def test_a_process_is_looked_at_once_while_it_plays(speakers: Speakers) -> None:
    asked: list[int] = []
    mixer = Volumes(speakers, lambda pid: asked.append(pid) or PROGRAMS.get(pid))
    mixer.apps()
    mixer.apps()
    assert sorted(asked) == [1, 2, 3, 4, 5]
    gone = speakers.streams.pop(0)
    mixer.apps()
    speakers.streams.append(gone)
    mixer.apps()
    assert asked[5:] == [1], "the number may belong to someone else by now"


# --- players ---

VLC = Program(r"C:\Programs\VLC\vlc.exe", "", "VLC media player", False)
FIREFOX = Program(r"C:\Programs\firefox.exe", "", "Firefox", False)
STORE = Program(r"C:\WindowsApps\Music.exe", "Maker.Music_8wekyb3d8bbwe", "Music", False)
NOW = 1_700_000_000_000


def player(app: str, playing: bool = True, pos: int | None = 10_000, **more: Any) -> Player:
    about = {"len": 200_000, "at": NOW, "seekable": True, **more}
    return Player(app, playing, pos, about["len"], about["at"], about["seekable"])


@pytest.mark.parametrize(("app", "program"), [
    ("chrome.exe", CHROME), ("Chrome", CHROME), ("Chrome.UserData.Profile1", CHROME),
    (r"C:\Programs\VLC\vlc.exe", VLC), ("308046B0AF4A39CB", FIREFOX), ("firefox.exe", FIREFOX),
    ("Maker.Music_8wekyb3d8bbwe!App", STORE), ("com.squirrel.spotify.Spotify", FIREFOX),
])
def test_a_player_belongs_to_the_program_that_it_names(app: str, program: Program) -> None:
    others = {CHROME, VLC, FIREFOX, STORE} - {program}
    is_known = "squirrel" not in app
    assert player(app).belongs_to(program) is is_known
    assert not any(player(app).belongs_to(other) for other in others)


@pytest.mark.parametrize(("app", "name"), [
    ("vlc.exe", "Vlc"), ("Maker.Music_8wekyb3d8bbwe!App", "Music"),
    ("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify", "Spotify"),
])
def test_a_player_without_a_program_still_has_a_name(app: str, name: str) -> None:
    assert player(app).name == name


def test_a_player_goes_on_between_two_words() -> None:
    assert player("a").now(NOW + 5_000) == 15_000
    assert player("a", playing=False).now(NOW + 5_000) == 10_000
    assert player("a").now(NOW + 999_000) == 200_000, "and not past its end"
    assert player("a", pos=None).now(NOW) is None


# --- the list ---

def sound(name: str, playing: bool = False, program: Program | None = None) -> Sound:
    return Sound(name, program or Program(name, "", name, False), 50, playing)


def built(here: Here, phone: PhoneSound | None = None, starts: Starts | None = None) -> Message:
    return build(here, phone or PhoneSound(), starts or Starts()).whole


def item(message: Message, name: str) -> Item:
    return next(one for one in message["items"] if one["name"] == name)


def test_who_plays_stands_above_and_no_path_leaves_the_pc() -> None:
    message = built(Here(40, [sound("b"), sound("c", True), sound("a")]))
    assert [one["name"] for one in message["items"]] == ["", "c", "a", "b"]
    assert message["items"][0]["id"] == message["volume"] == MAIN
    assert "chrome.exe" not in str(built(Here(40, [Sound(CHROME.key, CHROME, 1, True)])))


def test_the_list_has_an_end_and_an_empty_pc_none() -> None:
    message = built(Here(40, [sound(str(number)) for number in range(40)]))
    assert len(message["items"]) == MOST
    assert built(Here()) is NOTHING
    assert built(Here(None, [sound("a")]))["items"][0]["level"] is None


def test_four_players_at_once_are_told_apart() -> None:
    here = Here(
        40,
        [Sound(CHROME.key, CHROME, 80, True), Sound(SPOTIFY.key, SPOTIFY, 55, True),
         Sound(VLC.key, VLC, 60, True)],
        [player("Chrome"), player("Spotify_x!Spotify", pos=50_000), player("opendex.exe")],
        front="vlc.exe",
    )
    phone = PhoneSound(
        True, 70, (player("com.video"),), (("com.video", Route("pc", 35)),),
        names=(("com.video", "Video"),))
    message = built(here, phone)
    assert [(one["name"], one["side"], one["level"]) for one in message["items"]] == [
        ("", "pc", 40), ("", "phone", 70), ("Google Chrome", "pc", 80), ("Spotify", "pc", 55),
        ("Video", "phone", 35), ("VLC media player", "pc", 60),
    ]
    assert item(message, "Google Chrome")["browser"] and "browser" not in item(message, "Spotify")
    assert item(message, "Spotify")["video"]["pos"] == 50_000
    vlc = item(message, "VLC media player")["video"]
    assert vlc["arrows"] and vlc["pos"] is None, "in front its arrow keys wind it"
    assert item(built(here._replace(front="")), "VLC media player")["video"] is None


def test_a_player_whose_program_is_silent_has_no_level() -> None:
    message = built(Here(40, [sound("other", True)], [player("music.exe", playing=False)]))
    music = item(message, "Music")
    assert music["level"] is None and music["video"]["seekable"]
    assert item(message, "other")["video"] is None, "no guess"


def test_where_an_app_of_the_phone_is_heard() -> None:
    phone = PhoneSound(
        True, 70, (player("a"), player("b"), player("c")),
        (("a", Route("pc", 30)), ("b", Route("both", 40)), ("d", Route("phone", 100))),
        names=tuple((one, one) for one in "abcd"))
    message = built(Here(40), phone)
    assert [(one["name"], one["level"], one["copy"]) for one in message["items"][2:]] == [
        ("a", 30, False), ("b", 40, True), ("c", None, False),
    ]
    assert message["volume"] == MAIN
    assert all("where" not in one for one in message["items"]), "this phone cannot move them"
    movable = built(Here(40), phone._replace(can_route=True))["items"][2:]
    assert [one["where"] for one in movable] == ["pc", "both", "phone"]
    alone = phone._replace(players=(player("c"),), routes=())
    assert built(Here(40), alone)["volume"] == PHONE, "everything that is heard comes from there"
    assert built(Here(40), alone._replace(level=None))["volume"] == MAIN
    assert built(Here(40, [sound("x", True)]), alone)["volume"] == MAIN


def test_an_older_android_is_one_row() -> None:
    phone = PhoneSound(True, 70, one_stream=True)
    assert [one["id"] for one in built(Here(40, own=60), phone)["items"]] == [
        MAIN, PHONE, ALL_OF_PHONE]
    assert ALL_OF_PHONE not in str(built(Here(40), phone))


def test_another_phone_sees_only_this_pc() -> None:
    messages = build(Here(40), PhoneSound(True, 70), Starts())
    assert [one["id"] for one in messages.pc["items"]] == [MAIN]
    assert len(messages.whole["items"]) == 2


def test_the_one_that_started_last_is_wound() -> None:
    starts = Starts()
    chrome, vlc = Sound(CHROME.key, CHROME, 80, True), Sound(SPOTIFY.key, SPOTIFY, 55, True)
    both = [player("Chrome"), player("Spotify_x!Spotify")]
    assert item(built(Here(40, [chrome], both[:1]), starts=starts), "Google Chrome")["order"] == 1
    message = built(Here(40, [chrome, vlc], both), starts=starts)
    assert message["video"] == app_id(SPOTIFY.key)
    paused = [both[0], both[1]._replace(playing=False)]
    assert built(Here(40, [chrome, vlc], paused), starts=starts)["video"] == app_id(CHROME.key)
    live = player("Chrome", pos=5, len=None, seekable=False)
    message = built(Here(40, [chrome], [live]), starts=starts)
    assert message["video"] is None and item(message, "Google Chrome")["video"]["live"]


def test_a_player_that_goes_on_is_no_news() -> None:
    def at(pos: int, at: int, playing: bool = True) -> Messages:
        chrome = Sound(CHROME.key, CHROME, 80, playing)
        here = Here(40, [chrome], [player("Chrome", playing, pos, at=at)])
        return build(here, PhoneSound(), Starts())

    first = at(10_000, NOW)
    assert settled(at(12_100, NOW + 2_000), first) == first
    assert settled(at(12_100, NOW + 2_000), first).whole is first.whole
    assert settled(at(15_000, NOW + 2_000), first).whole["items"][1]["video"]["pos"] == 15_000
    assert settled(at(10_000, NOW, playing=False), first).whole is not first.whole


def test_the_time_is_told_when_the_list_leaves() -> None:
    message = built(Here(40, [], [player("Chrome")]))
    assert stamped(message, 5)["items"][1]["video"]["now"] == 5
    assert stamped(message, 5)["items"][0]["video"] is None
    assert "now" not in message["items"][1]["video"]


# --- on its thread ---

class Box:
    """The players of this PC: one that does what it is told, and one that only says so."""

    def __init__(self) -> None:
        self.pos = {"Chrome": 10_000, "liar.exe": 10_000}
        self.playing = True
        self.track = 5

    async def read(self) -> list[Player]:
        at = int(time.time() * 1_000)
        return [player(app, self.playing, pos, at=at) for app, pos in self.pos.items()]

    async def seek(self, app: str, to: int) -> bool:
        if app == "Chrome":
            self.pos[app] = to
        return True

    async def toggle(self, app: str) -> bool:
        self.playing = not self.playing
        return app == "Chrome"

    async def skip(self, app: str, way: int) -> bool:
        self.track += way
        return app == "Chrome"


@pytest.fixture
def box() -> Box:
    return Box()


@pytest.fixture
def running(
    speakers: Speakers, box: Box, monkeypatch: pytest.MonkeyPatch,
) -> Iterator[Sources]:
    monkeypatch.setattr(sources, "LOOK_S", 0.005)
    monkeypatch.setattr(sources, "LOOK_AT_APPS_S", 0.005)
    monkeypatch.setattr(sources, "ECHO_S", 0.1)
    monkeypatch.setattr(sources, "SEEK_S", 0.1)
    monkeypatch.setattr(sources, "SEEK_LOOK_S", 0.005)
    one = Sources(lambda: Machine(Volumes(speakers, PROGRAMS.get), box, lambda: ""))
    one.start()
    yield one
    one.stop()


async def level(running: Sources, source: str, wanted: int | None) -> None:
    def now() -> int | None:
        return {one["id"]: one["level"] for one in running.messages.whole["items"]}.get(source, -1)

    async with asyncio.timeout(5):
        while now() != wanted:
            await asyncio.sleep(0.002)


async def test_a_wish_is_carried_out_and_seen(running: Sources, speakers: Speakers) -> None:
    await level(running, MAIN, 40)
    for wish in range(60, 70):
        running.set_volume(MAIN, wish, final=False)
    await level(running, MAIN, 69)
    running.set_volume(app_id(CHROME.key), 5, final=True)
    await level(running, app_id(CHROME.key), 5)
    assert (speakers.now, speakers.streams[1].now) == (69, 5)
    running.set_volume("pc:app:unknown", 5, final=True)
    speakers.now = 12
    await level(running, MAIN, 12)


async def test_the_old_level_does_not_come_back_for_a_moment(
    running: Sources, speakers: Speakers, monkeypatch: pytest.MonkeyPatch,
) -> None:
    await level(running, MAIN, 40)
    monkeypatch.setattr(speakers, "set", lambda _level: None)   # Windows is slow
    running.set_volume(MAIN, 70, final=True)
    await level(running, MAIN, 70)
    await level(running, MAIN, 40)


async def test_without_a_device_there_is_a_row_without_a_level(
    running: Sources, speakers: Speakers,
) -> None:
    await level(running, MAIN, 40)
    speakers.now = None
    await level(running, MAIN, None)


async def test_the_levels_are_there_without_the_players(
    running: Sources, speakers: Speakers, box: Box, monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A part of Windows that was not packed once took the whole list with it."""
    async def broken() -> list[Player]:
        raise ImportError("winrt.windows.media.control could not read its projection table")

    monkeypatch.setattr(box, "read", broken)
    speakers.now = 33
    await level(running, MAIN, 33)
    speakers.now = 34
    await level(running, MAIN, 34)
    await level(running, app_id(CHROME.key), 80)
    assert sum("players of this PC" in one.message for one in caplog.records) == 1, "said once"


async def test_a_seek_counts_when_the_player_is_there(running: Sources, box: Box) -> None:
    await level(running, app_id("liar.exe"), None)
    await running.seek(app_id(CHROME.key), 90_000)
    assert box.pos["Chrome"] == 90_000
    await running.jump(app_id(CHROME.key), -10_000)
    assert 79_000 < box.pos["Chrome"] < 82_000
    await running.jump(app_id(CHROME.key), 10_000_000)
    assert box.pos["Chrome"] == 200_000, "its end"
    with pytest.raises(Problem, match="seek_failed"):
        await running.seek(app_id("liar.exe"), 90_000)
    with pytest.raises(Problem, match="source_gone"):
        await running.seek("pc:app:gone", 90_000)


async def test_play_and_pause(running: Sources, box: Box) -> None:
    await level(running, app_id("liar.exe"), None)
    await running.toggle(app_id(CHROME.key))
    assert not box.playing
    with pytest.raises(Problem, match="source_gone"):
        await running.toggle(app_id("liar.exe"))
    with pytest.raises(Problem, match="source_gone"):
        await running.toggle("phone:app:com.video")


async def test_the_next_track_and_the_one_before(running: Sources, box: Box) -> None:
    await level(running, app_id("liar.exe"), None)
    await running.skip(app_id(CHROME.key), 1)
    assert box.track == 6
    await running.skip(app_id(CHROME.key), -1)
    assert box.track == 5
    for source in (app_id("liar.exe"), "phone:app:com.video"):
        with pytest.raises(Problem, match="source_gone"):
            await running.skip(source, 1)


def test_only_a_player_with_other_tracks_says_so() -> None:
    can = {name: sources._video(player("Chrome", pos=5)._replace(skips=skips), False)
           for name, skips in (("none", (False, False)), ("next", (False, True)))}
    assert "next" not in can["none"] and "prev" not in can["none"]
    assert can["next"]["next"] is True and "prev" not in can["next"]


def test_a_phone_that_goes_at_once_leaves_no_list(speakers: Speakers, box: Box) -> None:
    one = Sources(lambda: Machine(Volumes(speakers, PROGRAMS.get), box, lambda: ""))
    one.start()
    thread = one._thread
    one.stop()
    assert thread is not None
    thread.join(5)
    assert not thread.is_alive() and one.messages.whole is NOTHING


# --- over the connection ---

async def test_a_phone_hears_the_list_only_while_it_may_control(pc: Pc, phone: PhoneEnd) -> None:
    assert pc.sources.runs
    pc.sources.show(built(Here(40)))
    assert (await phone.hears("sources"))["items"][0]["level"] == 40
    await pc.remote.set_control(pc.store.all()[0], False)
    assert (await phone.hears("sources"))["items"] == []
    phone.tell("volume", src=MAIN, level=5, final=True, n=1)
    phone.tell("ping", n=1)
    await phone.hears("pong")
    assert pc.sources.wishes == []


async def test_a_wish_that_was_overtaken_does_not_count(pc: Pc, phone: PhoneEnd) -> None:
    pc.win.is_open = False                      # music may be turned down behind the lock screen
    for n, wish in ((1, 10), (3, 30), (2, 20)):
        phone.tell("volume", src=MAIN, level=wish, final=False, n=n)
    await pc.until(lambda: len(pc.sources.wishes) == 2)
    assert pc.sources.wishes == [(MAIN, 10), (MAIN, 30)]


async def test_a_player_without_a_place_is_wound_with_keys(
    pc: Pc, phone: PhoneEnd, monkeypatch: pytest.MonkeyPatch,
) -> None:
    pressed: list[str] = []
    session = pc.remote._sessions["1" * 16]
    monkeypatch.setattr(session._keyboard, "key", lambda name, _mods: pressed.append(name))
    pc.sources.with_keys = {"pc:app:vlc"}
    phone.tell("arrows", rid=1, src="pc:app:vlc", n=-3)
    assert (await phone.hears("result"))["ok"]
    phone.tell("media", rid=2, src="pc:app:vlc", act="toggle")
    assert (await phone.hears("result"))["ok"]
    assert pressed == ["left", "left", "left", "space"]
    phone.tell("arrows", rid=3, src="pc:app:other", n=1)
    assert (await phone.hears("result"))["code"] == "source_gone"
    phone.tell("media", rid=4, src="pc:app:other", act="jump", by=10_000)
    assert (await phone.hears("result"))["ok"]
    assert pc.sources.asked == [("jump", "pc:app:other", 10_000)]


async def test_nobody_listens_when_no_phone_is_there(pc: Pc, phone: PhoneEnd) -> None:
    phone.tell("bye", reason="user")
    await pc.until(lambda: not pc.sources.runs)


@pytest.mark.windows
def test_the_real_mixer() -> None:
    from opendex_remote.com import enter

    enter()
    mixer = volumes.Volumes()
    before = mixer.main()
    assert before is not None and 0 <= before <= 100
    mixer.set_main(before)
    assert mixer.main() == before
    assert all(app.program.name and 0 <= app.level <= 100 for app in mixer.apps())


def test_a_new_thread_waits_for_the_old_one(speakers: Speakers, box: Box) -> None:
    """A phone that is back at once: two of them used the same things for a moment."""
    one = Sources(lambda: Machine(Volumes(speakers, PROGRAMS.get), box, lambda: ""))
    import threading

    holds, seen = threading.Event(), []
    looks = one._watch

    async def slow(over: Any) -> None:
        seen.append("in")
        if len(seen) == 1:
            holds.wait(5)
        await looks(over)
        seen.append("out")

    one._watch = slow  # type: ignore[method-assign]
    one.start()
    one.stop()
    one.start()
    second = one._thread
    one.stop()
    holds.set()
    assert second is not None
    second.join(5)
    assert seen == ["in", "out", "in", "out"]
