"""What macOS and Linux do in place of Windows, as far as it can be said without one of them: what is
sent to the system, and what is read out of its answers. Whether the system then does it shows only
there (docs/DEVICE_CHECKLIST.md)."""
from __future__ import annotations

import asyncio
import socket
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from remote_fakes import FakeWin, Pc, PhoneEnd

from opendex_remote import backend_client, habits, posix, runs_here
from opendex_remote.keyboard import KEYS, MODIFIERS, Keyboard
from opendex_remote.linux import keys as linux_keys
from opendex_remote.linux.bus import plain
from opendex_remote.linux.hands import downloads
from opendex_remote.linux.input import X11Input
from opendex_remote.linux.portal import PortalInput, place
from opendex_remote.linux.screen import pipeline
from opendex_remote.linux.sound import read as read_mpris
from opendex_remote.linux.tray import layout
from opendex_remote.linux.x11 import biggest_icon, words
from opendex_remote.mac import keys as mac_keys
from opendex_remote.mac.input import MacInput
from opendex_remote.mac.seen import read as read_window
from opendex_remote.mac.sound import MacPlayers
from opendex_remote.mac.sound import read as read_player
from opendex_remote.picture_memory import fill, ways
from opendex_remote.pointer import InputThread
from opendex_remote.programs import Program
from opendex_remote.system import Ground
from opendex_remote.tray import Item
from opendex_remote.win_input import ALT, CTRL, SHIFT, WINDOWS, Monitor


@pytest.mark.parametrize(("system", "machine", "version", "is_there"), [
    ("win32", "AMD64", "", True),
    ("darwin", "arm64", "14.2", True), ("darwin", "arm64", "13.6", False),
    ("darwin", "x86_64", "15.0", False),
    ("linux", "x86_64", "", True), ("linux", "aarch64", "", False),
])
def test_where_there_is_such_a_process(
    monkeypatch: pytest.MonkeyPatch, system: str, machine: str, version: str, is_there: bool,
) -> None:
    monkeypatch.setattr(sys, "platform", system)
    monkeypatch.setattr("platform.machine", lambda: machine)
    monkeypatch.setattr("platform.mac_ver", lambda: (version, ("", "", ""), machine))
    assert runs_here() is is_there


# --- habits ---

ALL = {"windows": habits.WINDOWS, "mac": habits.MAC, "gnome": habits.linux("ubuntu:GNOME"),
       "kde": habits.linux("KDE")}


@pytest.mark.parametrize("name", ALL)
def test_every_system_knows_every_swipe_and_button(name: str) -> None:
    here = ALL[name]
    assert here.swipes.keys() == habits.WINDOWS.swipes.keys()
    assert here.strip.keys() == habits.WINDOWS.strip.keys()
    for key, mods in (*here.swipes.values(), *here.strip.values()):
        assert (key in KEYS or len(key) == 1) and set(mods) <= MODIFIERS.keys()
        assert here.takes(key, set(mods)), "a gesture is never one of the refused shortcuts"


def test_the_switch_of_a_mac_holds_command() -> None:
    win = FakeWin()
    keyboard = Keyboard(win, InputThread(win), habits=habits.MAC)  # type: ignore[arg-type]
    keyboard.switcher("start", 1)
    keyboard.switcher("end", 1)
    assert [event for event in win.events if event[1] in (ALT, WINDOWS)] == [
        ("key", WINDOWS, True), ("key", WINDOWS, False)]
    keyboard.close()


def test_the_way_to_the_lock_is_another_one_on_a_mac() -> None:
    assert habits.MAC.takes("l", {"win"}) and not habits.WINDOWS.takes("l", {"win", "shift"})
    assert not habits.MAC.takes("q", {"ctrl", "win"}) and habits.MAC.takes("q", {"win"})


async def test_the_phone_hears_what_the_pc_can(pc: Pc) -> None:
    pc.remote.ground = Ground("linux", habits.linux("GNOME"), (), lambda: ("input", "screen"))
    ready = await pc.phone(await pc.pair("1" * 16)).connect()
    assert ready is not None
    state = ready["state"]
    assert (state["os"], state["can"], state["needs"]) == ("linux", [], ["input", "screen"])


async def test_windows_offers_everything(phone: PhoneEnd, pc: Pc) -> None:
    state = pc.remote.state()
    assert state["os"] == "windows" and state["needs"] == []
    assert state["can"] == ["windows", "arrange", "touch", "feel"]


# --- keys ---

@pytest.mark.parametrize("codes", [mac_keys.CODES | {mac_keys.MEDIA_PLAY: 0}, linux_keys.SYMS])
def test_every_key_of_the_protocol_has_a_code(codes: dict[int, int]) -> None:
    letters = [ord(char) for char in "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"]
    for vk in (*KEYS.values(), *MODIFIERS.values(), *letters):
        assert vk in codes, hex(vk)
    assert len({codes[vk] for vk in letters}) == len(letters)


def test_a_character_has_its_name_in_x() -> None:
    assert [linux_keys.sym_of(char) for char in "aÇş😀"] == [0x61, 0xC7, 0x100_015F, 0x101_F600]


# --- the mouse and the keyboard of a Mac ---

class Quartz:
    """Remembers what is posted."""

    def __init__(self) -> None:
        self.at = SimpleNamespace(x=100.4, y=50.0)
        self.sent: list[dict[str, Any]] = []
        self.session: dict[str, Any] = {}

    def CGEventSourceCreate(self, _state: int) -> None: ...

    def CGSessionCopyCurrentDictionary(self) -> dict[str, Any]:
        return self.session

    def CGEventCreate(self, _source: Any) -> None: ...

    def CGEventGetLocation(self, _event: Any) -> Any:
        return self.at

    def CGEventCreateMouseEvent(self, _s: Any, kind: int, at: Any, button: int) -> dict[str, Any]:
        return {"kind": kind, "at": at, "button": button}

    def CGEventCreateKeyboardEvent(self, _s: Any, code: int, down: bool) -> dict[str, Any]:
        return {"code": code, "down": down}

    def CGEventCreateScrollWheelEvent(self, _s: Any, *way: int) -> dict[str, Any]:
        return {"wheel": way}

    def CGEventSetIntegerValueField(self, event: dict[Any, Any], field: int, value: int) -> None:
        event[field] = value

    def CGEventSetFlags(self, event: dict[str, Any], flags: int) -> None:
        event["flags"] = flags

    def CGEventKeyboardSetUnicodeString(self, event: dict[str, Any], length: int, text: str) -> None:
        event["text"] = (length, text)

    def CGEventPost(self, _tap: int, event: dict[str, Any]) -> None:
        self.sent.append(event)
        if "at" in event:
            self.at = SimpleNamespace(x=event["at"][0], y=event["at"][1])


class Mac:
    def __init__(self) -> None:
        self.now = 10.0
        self.quartz = Quartz()
        self.input = MacInput(self.quartz, lambda: self.now)

    def click(self, name: str = "left") -> list[int]:
        """How many in a row macOS is told, for the button's way down and up."""
        before = len(self.quartz.sent)
        self.input.button(name, True, None)
        self.input.button(name, False, None)
        return [event[1] for event in self.quartz.sent[before:]]


def test_the_second_click_says_that_it_is_one() -> None:
    mac = Mac()
    assert mac.click() == [1, 1]
    mac.now += 0.2
    assert mac.click() == [2, 2]
    mac.now += 0.2
    assert mac.click("right") == [1, 1]
    mac.now += 1
    assert mac.click() == [1, 1], "too late"
    mac.now += 0.1
    mac.input.move_to(300, 300)
    assert mac.click() == [1, 1], "elsewhere"


def test_a_movement_with_a_button_down_is_a_drag() -> None:
    mac = Mac()
    moved, dragged = 5, 6
    mac.input.move_to(110, 50)
    mac.input.button("left", True, None)
    mac.input.move_to(120, 55)
    mac.input.button("left", False, None)
    mac.input.move_to(130, 55)
    assert [event["kind"] for event in mac.quartz.sent] == [moved, 1, dragged, 2, moved]
    drag = mac.quartz.sent[2]
    assert (drag["at"], drag[4], drag[5]) == ((120, 55), 10, 5)


def test_a_zoom_does_not_enlarge_the_macs_screen() -> None:
    mac = Mac()
    mac.input.keys(((CTRL, True),))
    for _ in range(3):
        mac.input.wheel(80, 0)
    mac.input.wheel(-250, 0)
    mac.input.keys(((CTRL, False),))
    assert not any("wheel" in event for event in mac.quartz.sent)
    steps = [event["code"] for event in mac.quartz.sent if event["down"]][1:]
    assert steps == [mac_keys.PLUS, mac_keys.PLUS, mac_keys.MINUS, mac_keys.MINUS]
    mac.input.wheel(12, -12)
    assert mac.quartz.sent[-1]["wheel"] == (0, 2, 10, 10)


def test_a_shortcut_carries_what_is_held() -> None:
    mac = Mac()
    left = KEYS["left"]
    mac.input.keys(((CTRL, True), (left, True), (left, False), (CTRL, False)))
    control, arrow = 0x4_0000, 0xA0_0000
    assert [event["flags"] for event in mac.quartz.sent] == [
        control, control | arrow, control | arrow, 0]
    mac.input.keys(((WINDOWS, True), (ord("Q"), True)))
    assert mac.quartz.sent[-1]["text"] == (1, "q")


def test_behind_the_lock_only_releases_leave() -> None:
    mac = Mac()
    mac.input.button("left", True, None)
    mac.quartz.session = {"CGSSessionScreenIsLocked": True}
    mac.now += 1
    assert not mac.input.allowed()
    assert not mac.input.move_to(1, 1) and not mac.input.unicode("x")
    assert mac.input.button("left", False, None)
    assert mac.quartz.sent[-1]["kind"] == 2


def test_a_character_beyond_16_bits_counts_twice() -> None:
    mac = Mac()
    mac.input.unicode("😀")
    assert [event["text"] for event in mac.quartz.sent] == [(2, "😀")] * 2


# --- X11 and Wayland ---

class Display:
    """A keyboard on which only `a` stands; the keys from 100 on are empty."""

    def __init__(self) -> None:
        self.display = SimpleNamespace(info=SimpleNamespace(min_keycode=8, max_keycode=101))
        self.learned: list[tuple[int, int]] = []

    def keysym_to_keycode(self, sym: int) -> int:
        return {0x61: 38, 0xFFE3: 37}.get(sym, 0)

    def get_keyboard_mapping(self, first: int, count: int) -> list[list[int]]:
        return [[0, 0] if first + at >= 100 else [1, 1] for at in range(count)]

    def change_keyboard_mapping(self, code: int, syms: list[tuple[int, int]]) -> None:
        self.learned.append((code, syms[0][0]))

    def sync(self) -> None: ...

    def flush(self) -> None: ...

    def pending_events(self) -> int:
        return 0


@pytest.fixture
def x11(monkeypatch: pytest.MonkeyPatch) -> tuple[X11Input, list[tuple[int, ...]], Display]:
    import threading

    sent: list[tuple[int, ...]] = []

    def fake_input(_display: Any, kind: int, detail: int, x: int = 0, y: int = 0) -> None:
        sent.append((kind, detail, x, y))

    xtest = SimpleNamespace(fake_input=fake_input)
    monkeypatch.setitem(sys.modules, "Xlib", SimpleNamespace())
    monkeypatch.setitem(sys.modules, "Xlib.ext", SimpleNamespace(xtest=xtest))
    display = Display()
    line: Any = SimpleNamespace(display=display, lock=threading.RLock())
    return X11Input(line, lambda: False, lambda _s: None), sent, display


def test_a_letter_of_no_layout_borrows_an_empty_key(x11: Any) -> None:
    hands, sent, display = x11
    for char in "şşı":
        assert hands.unicode(char)
    assert display.learned == [(101, 0x100_015F), (100, 0x100_0131)]
    assert [code for _, code, *_ in sent] == [101, 101, 101, 101, 100, 100]
    assert hands.unicode("ğ"), "the one that has waited longest is given away"
    assert display.learned[-1] == (101, 0x100_011F)


def test_a_wheel_of_x_has_whole_clicks(x11: Any) -> None:
    hands, sent, _ = x11
    for _ in range(4):
        hands.wheel(-20, 0)
    hands.wheel(0, 120)
    assert [button for kind, button, *_ in sent if kind == 4] == [5, 7, 7]


def test_wayland_gets_ways_and_names_of_keys() -> None:
    told: list[tuple[Any, ...]] = []
    portal: Any = SimpleNamespace(
        monitors=list, notify=lambda *what: told.append(what) or True)
    hands = PortalInput(portal, lambda: False)
    hands.move_by(3, -4)
    hands.wheel(120, 0)
    hands.button("right", True, (5, 5))
    hands.keys(((SHIFT, True), (ord("A"), False)))
    assert told == [
        ("PointerMotion", "dd", 3.0, -4.0), ("PointerAxis", "dd", 0.0, -15.0),
        ("PointerButton", "iu", 0x111, 1), ("KeyboardKeysym", "iu", 0xFFE1, 1),
        ("KeyboardKeysym", "iu", 0x61, 0)]
    assert hands.cursor() is None and hands.refused == 0


def test_a_screen_of_the_portal_has_its_place() -> None:
    assert place({"size": [1920, 1080]}) == (0, 0, 1920, 1080)
    assert place({"size": [800, 600], "position": [1920, 0]}) == (1920, 0, 2720, 600)


def test_what_the_bus_wraps_is_unwrapped() -> None:
    def wrapped(value: Any) -> Any:
        return SimpleNamespace(signature="v", value=value)

    assert plain([wrapped({"a": wrapped([1, wrapped("b")])})]) == [{"a": [1, "b"]}]


def test_frames_come_through_a_program_of_the_system() -> None:
    line = " ".join(pipeline(42, (1280, 720)))
    assert "pipewiresrc path=42" in line and "format=NV12,width=1280,height=720" in line


def test_the_menu_of_a_linux_panel() -> None:
    def variant(kind: str, value: Any) -> Any:
        return kind, value

    number, about, below = layout([Item("My_phone"), Item("Cut", "cut", "1")], variant)
    assert number == 0 and about == {"children-display": ("s", "submenu")}
    first, second = (entry[1] for entry in below)
    assert first[0] == 1 and first[1]["label"] == ("s", "My__phone") and first[1]["enabled"] == ("b", False)
    assert second[0] == 2 and second[1]["enabled"] == ("b", True)


def test_a_place_left_of_the_first_screen_fits_into_a_message() -> None:
    assert words((1, -5)) == [1, 0xFFFF_FFFB, 0, 0, 0]


# --- what the systems answer ---

def test_a_window_of_a_mac() -> None:
    window = read_window({
        "kCGWindowNumber": 7, "kCGWindowOwnerPID": 9, "kCGWindowOwnerName": "Notes",
        "kCGWindowBounds": {"X": 10, "Y": 20.4, "Width": 300, "Height": 200},
        "kCGWindowSharingState": 0, "kCGWindowIsOnscreen": True})
    assert window.rect == (10, 20, 310, 220)
    assert not window.is_open and window.is_shown and window.title == ""


def test_what_music_says() -> None:
    player = read_player("com.apple.Music", "Music", "playing\n12500\n200000\n", 5)
    assert player is not None and player.name == "Music" and player.playing and player.seekable
    assert (player.pos, player.len, player.now(1_005)) == (12_500, 200_000, 13_500)
    assert read_player("com.apple.Music", "Music", "", 5) is None


async def test_a_closed_player_is_not_opened_by_a_question() -> None:
    asked: list[Any] = []

    def tell(*lines: str) -> str:
        asked.append(lines)
        return "ok" if len(lines) == 3 and "position to" in lines[1] else "paused\n0\n1000"

    players = MacPlayers(tell, lambda app: app == "com.spotify.client")
    assert [player.name for player in await players.read()] == ["Spotify"]
    assert await players.seek("com.spotify.client", 1_250)
    assert not await players.toggle("com.apple.Music")
    assert {line[0] for line in asked} == {"com.spotify.client"}


def test_what_a_linux_player_says() -> None:
    name = "org.mpris.MediaPlayer2.chromium.instance42"
    about = {"PlaybackStatus": "Playing", "Position": 3_000_000, "CanSeek": True,
             "Metadata": {"mpris:length": 60_000_000}}
    player = read_mpris(name, "Chrome", about, 5)
    assert player is not None and player.name == "Chrome" and player.seekable
    assert (player.pos, player.len) == (3_000, 60_000)
    assert player.belongs_to(Program("/opt/google/chrome/chrome", "", "Chrome", False))
    assert read_mpris(name, "Chrome", {"PlaybackStatus": "Stopped"}, 5) is None
    ours = read_mpris("org.mpris.MediaPlayer2.WebKit", "OpenDeX", about, 5)
    assert ours is not None and ours.is_opendex


def test_the_smallest_icon_that_is_large_enough() -> None:
    icons = [1, 1, 0xFF00_0001, 2, 2, *[0x8011_2233] * 4, 3, 3, *[5] * 9]
    assert biggest_icon(icons, 2) == (2, 2, b"\x33\x22\x11\x80" * 4)
    assert (biggest_icon(icons, 96) or (0,))[0] == 3
    assert biggest_icon([4_000, 4_000, 1], 96) is None and biggest_icon([], 96) is None


def test_the_folder_for_downloads_has_the_users_name(tmp_path: Path) -> None:
    assert downloads('XDG_DOWNLOAD_DIR="$HOME/İndirilenler"\n', tmp_path) == tmp_path / "İndirilenler"
    assert downloads('XDG_DOWNLOAD_DIR="$HOME"\n', tmp_path) == tmp_path / "Downloads"
    assert downloads("", tmp_path) == tmp_path / "Downloads"


# --- posix.py ---

def test_the_way_out_of_a_linux_network() -> None:
    table = ("Iface\tDestination\tGateway \tFlags\tRefCnt\n"
             "wlan0\t0001A8C0\t00000000\t0001\t0\nwlan0\t00000000\t0101A8C0\t0003\t0\n")
    assert posix.routed(table) == ("192.168.1.1",)
    assert posix.routed("Iface\n") == ()


def test_which_card_of_a_mac_is_a_cable() -> None:
    ports = ("\nHardware Port: Wi-Fi\nDevice: en0\nEthernet Address: a4\n"
             "\nHardware Port: USB 10/100/1000 LAN\nDevice: en7\nEthernet Address: a5\n"
             "\nHardware Port: Thunderbolt Bridge\nDevice: bridge0\nEthernet Address: a6\n")
    assert posix.cables(ports) == {"en7"}


def test_another_program_does_not_get_the_libraries_of_an_appimage() -> None:
    env = {"APPDIR": "/tmp/.mount_x", "LD_LIBRARY_PATH": "/tmp/.mount_x/usr/lib", "HOME": "/home/a"}
    assert posix.outside(env) == {"HOME": "/home/a"}
    assert posix.outside({"LD_LIBRARY_PATH": "/opt"}) == {"LD_LIBRARY_PATH": "/opt"}


def test_opendex_is_started_by_its_system(monkeypatch: pytest.MonkeyPatch) -> None:
    me = Path("/Applications/OpenDeX.app/Contents/Library/LoginItems/OpenDeX Remote.app/Contents/MacOS/x")
    monkeypatch.setattr(posix, "MAC", True)
    assert posix.opendex_command((), me) == ["/usr/bin/open", str(Path("/Applications/OpenDeX.app"))]
    assert posix.opendex_command(("--launcher",), me) == ["/usr/bin/open", "opendex://launcher"]
    assert posix.opendex_command((), Path("/usr/bin/python3")) is None
    monkeypatch.setattr(posix, "MAC", False)
    monkeypatch.setenv("APPIMAGE", "/home/a/OpenDeX.AppImage")
    assert posix.opendex_command(("--launcher",)) == ["/home/a/OpenDeX.AppImage", "--launcher"]
    assert backend_client.posix is posix


def test_a_window_that_moves_late_is_waited_for(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(posix, "SETTLE_LOOK_S", 0.001)
    places = iter(["old", "old", "half", "new", "new", "never asked"])
    posix.settle(lambda: next(places), "old")
    assert next(places) == "never asked"


@pytest.mark.skipif(sys.platform == "win32", reason="a socket of Unix")
async def test_the_shell_is_told_and_can_read_it_later(tmp_path: Path) -> None:
    heard: list[bytes] = []

    async def shell(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        heard.append(await reader.readline())
        writer.write(b'{"ok":true}\n')
        writer.close()

    server = await asyncio.start_unix_server(shell, tmp_path / "shell.sock")
    show = posix.shell_signs(tmp_path / "phones.json", tmp_path / "shell.sock")
    await asyncio.to_thread(show, "a1", True)
    server.close()
    assert heard == [b'{"op": "phone", "id": "a1", "here": true}\n']
    await asyncio.to_thread(show, "b2", False)     # nobody listens: only the file knows
    assert (tmp_path / "phones.json").read_text() == '{"a1": true, "b2": false}\n'


@pytest.mark.skipif(sys.platform == "win32", reason="fcntl")
def test_a_second_copy_ends_itself(tmp_path: Path) -> None:
    first = posix.single_instance("1", tmp_path / "running")
    assert first is not None and posix.single_instance("1", tmp_path / "running") is None
    first.close()
    second = posix.single_instance("2", tmp_path / "running")
    assert second is not None
    second.close()


# --- the picture ---

def test_the_encoder_of_the_last_time_goes_first() -> None:
    job = {"codecs": ["hevc", "h264"], "family": "x264"}
    assert [(way.codec, way.family) for way in ways(job, ("nvenc", "x264"))] == [
        ("hevc", "nvenc"), ("h264", "x264"), ("h264", "nvenc")]


@pytest.mark.parametrize("room", [4, 6])
def test_rows_of_another_length_are_copied_one_by_one(room: int) -> None:
    class Plane(bytearray):
        line_size = room
        buffer_size = room * 2

        def update(self, data: bytes) -> None:
            self[:] = data

    plane = Plane(room * 2)
    fill(plane, memoryview(b"abcdefgh"), 4, 4, 2)
    assert bytes(plane) == (b"abcdefgh" if room == 4 else b"abcd\0\0efgh\0\0")


async def test_a_finger_is_a_mouse_where_nobody_takes_touches(pc: Pc) -> None:
    from opendex_remote.live import View

    view: Any = SimpleNamespace(_live=SimpleNamespace(ground=Ground("macos", can=("windows",))))
    View.use(view, "touch")
    assert view.input == "mouse"
    view._live.ground = Ground()
    View.use(view, "touch")
    assert view.input == "touch"


def test_the_sockets_of_this_system_are_named_as_the_code_thinks() -> None:
    if sys.platform.startswith("linux"):
        assert socket.AF_NETLINK
    assert Monitor(0, 0, 1, 1, 1.0).scale == 1


def test_a_clipboard_tool_that_hangs_does_not_stop_the_next_one(monkeypatch: pytest.MonkeyPatch) -> None:
    import subprocess
    from types import SimpleNamespace

    from opendex_remote.linux import hands

    asked = []

    def run(tool: list[str], **_more: Any) -> Any:
        asked.append(tool[0])
        if len(asked) == 1:
            raise subprocess.TimeoutExpired(tool, 1)
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(hands.posix, "shell_copy", lambda _text: False)
    monkeypatch.setattr(hands.shutil, "which", lambda name: name)
    monkeypatch.setattr(hands.subprocess, "run", run)
    hands.LinuxExplorer(None).copy("x")  # type: ignore[arg-type]
    assert len(asked) == 2
