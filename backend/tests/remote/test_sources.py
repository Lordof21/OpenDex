"""The list of what makes a sound, and how loud it is (sources.py, volumes.py)."""
from __future__ import annotations

import asyncio
from collections.abc import Iterator

import pytest
from remote_fakes import Pc, PhoneEnd

from opendex_remote import sources, volumes
from opendex_remote.programs import Program
from opendex_remote.sources import MAIN, MOST, NOTHING, Sources, app_id, build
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


# --- the list ---

def sound(name: str, playing: bool = False) -> Sound:
    return Sound(name, Program(name, "", name, False), 50, playing)


def test_who_plays_stands_above_and_no_path_leaves_the_pc() -> None:
    message = build(40, [sound("b"), sound("c", True), sound("a")])
    assert [item["name"] for item in message["items"]] == ["", "c", "a", "b"]
    assert message["items"][0]["id"] == message["volume"] == MAIN
    assert "chrome.exe" not in str(build(40, [Sound(CHROME.key, CHROME, 1, True)]))


def test_the_list_has_an_end_and_an_empty_pc_none() -> None:
    message = build(40, [sound(str(number)) for number in range(40)])
    assert len(message["items"]) == MOST
    assert build(None, []) is NOTHING
    assert build(None, [sound("a")])["items"][0]["level"] is None


# --- on its thread ---

@pytest.fixture
def running(speakers: Speakers, monkeypatch: pytest.MonkeyPatch) -> Iterator[Sources]:
    monkeypatch.setattr(sources, "LOOK_S", 0.005)
    monkeypatch.setattr(sources, "LOOK_AT_APPS_S", 0.005)
    monkeypatch.setattr(sources, "ECHO_S", 0.1)
    one = Sources(lambda: Volumes(speakers, PROGRAMS.get))
    one.start()
    yield one
    one.stop()


async def level(running: Sources, source: str, wanted: int) -> None:
    async with asyncio.timeout(5):
        while {i["id"]: i["level"] for i in running.message["items"]}.get(source) != wanted:
            await asyncio.sleep(0.002)


async def test_a_wish_is_carried_out_and_seen(running: Sources, speakers: Speakers) -> None:
    await level(running, MAIN, 40)
    for wish in range(60, 70):
        running.set_volume(MAIN, wish)
    await level(running, MAIN, 69)
    running.set_volume(app_id(CHROME.key), 5)
    await level(running, app_id(CHROME.key), 5)
    assert (speakers.now, speakers.streams[1].now) == (69, 5)
    running.set_volume("pc:app:unknown", 5)
    speakers.now = 12
    await level(running, MAIN, 12)


async def test_the_old_level_does_not_come_back_for_a_moment(
    running: Sources, speakers: Speakers, monkeypatch: pytest.MonkeyPatch,
) -> None:
    await level(running, MAIN, 40)
    monkeypatch.setattr(speakers, "set", lambda _level: None)   # Windows is slow
    running.set_volume(MAIN, 70)
    await level(running, MAIN, 70)
    await level(running, MAIN, 40)


async def test_without_a_device_there_is_a_row_without_a_level(
    running: Sources, speakers: Speakers,
) -> None:
    await level(running, MAIN, 40)
    speakers.now = None
    async with asyncio.timeout(5):
        while running.message["items"][0]["level"] is not None:
            await asyncio.sleep(0.002)


def test_a_phone_that_goes_at_once_leaves_no_list(speakers: Speakers) -> None:
    one = Sources(lambda: Volumes(speakers, PROGRAMS.get))
    one.start()
    thread = one._thread
    one.stop()
    assert thread is not None
    thread.join(5)
    assert not thread.is_alive() and one.message is NOTHING


# --- over the connection ---

@pytest.fixture
async def phone(pc: Pc) -> PhoneEnd:
    end = pc.phone(await pc.pair("1" * 16))
    await end.connect()
    return end


async def test_a_phone_hears_the_list_only_while_it_may_control(pc: Pc, phone: PhoneEnd) -> None:
    assert pc.sources.runs
    pc.sources.message = build(40, [])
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
