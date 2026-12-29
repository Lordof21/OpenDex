"""One phone's connection: reads its messages, lets through what it may do now, and hands the work
to its owner. Makes no Windows call itself."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import math
import time
from collections import deque
from collections.abc import Awaitable, Callable, Coroutine
from typing import TYPE_CHECKING, Any

from . import protocol
from .devret import slot_of
from .keyboard import Keyboard
from .live import Ask
from .pointer import RECENT_MS, SCROLL, ZOOM, Pointer, since
from .protocol import Beat, Motion, Problem, Touch
from .sources import NOTHING, PHONE_APP, stamped
from .touch import Touchscreen, on_screen
from .win_input import FINGER_LANDS, FINGER_LIFTS
from .window_list import WindowList

if TYPE_CHECKING:
    from .app import Remote
    from .line_tcp import Channel
    from .store import Phone

log = logging.getLogger(__name__)

LOOK_S = 0.1                                   # between two looks at the gates and the clocks
# Stand beside the buttons that are held.
# A scroll in an OpenDeX window glides on when the fingers left it this fast (app/input/pad_hand.py), and for about so long.
GLIDES_FROM, GLIDES_S = 8.3, 1.5
ZOOMING, SWITCHING, TOUCHING = "zoom", "switcher", "touch"
TAP_PX = 24                                    # a finger that went further has moved something, not chosen it
SETTLE_S = 0.12                                # a click opens a page or moves the text cursor
ARROW_S = 0.03                                 # between two arrow keys for a player
MOST_MESSAGES, MOST_REQUESTS = 1_000, 200      # in one second
LET_GO = 2**63                                 # beyond every number of a packet

# They act on the PC, so they pass both gates: the phone's permission and an open lock.
GATED = frozenset((
    "press", "end", "swipe", "switcher", "launcher", "key", "text", "arrows", "win.list",
    "win.close", "view.open", "strip", "file.show",
))
# These start something that does no harm behind a lock.
FORBIDDEN = GATED | {
    "volume", "seek", "media", "power", "devret.list", "devret.move", "go", "file.offer",
    "opendex.start", "opendex.repair", "update.ask", "view.resize", "view.set",
}

# After these the phone sends the same file once more, now or later.
SENT_AGAIN = frozenset(("permission_off", "pc_locked", "hash_mismatch"))

# Over an OpenDeX window they are that window's: into a small one on top of all others, and back.
WINDOW_SWIPES = {(4, "up"): "larger", (4, "down"): "smaller"}

# Buttons beside a live picture that are Android's own keys, for an app of the phone. The others are
# shortcuts of the system (habits.py).
APP_STRIP = {"back": "back", "home": "android_home", "recents": "app_switch"}

Work = Callable[[dict[str, Any]], Awaitable[dict[str, Any] | None]]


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
        self._pointer = Pointer(
            remote.win, remote.input, remote.desk.looks_around, remote.tray.halo)
        self._screen = Touchscreen(remote.win, remote.input)
        self._keyboard = Keyboard(remote.win, remote.input, habits=remote.ground.habits)
        self._sources = NOTHING                # the list that the phone has
        self._volumes = -1                     # the number of its last wish
        self._surface = "none"                 # what it shows
        self._wants_to_feel = False
        self._unmeant: set[str] = set()        # buttons that only brought a window to the front
        self._owns_fingers = False             # its touchpad is in front: the phone's own shortcuts are off
        self._devret: dict[str, Any] | None = None         # the list of apps that it has
        self._icons: set[str] = set()          # and the pictures
        self._listing = asyncio.Lock()
        self._windows = WindowList(remote.windows, remote.devret, phone, channel)
        self._showing: asyncio.Task[None] | None = None    # the list of windows, picture by picture
        self._following: asyncio.Task[None] | None = None  # and what changes in it
        self._state = self._collect()
        self._clock = asyncio.get_running_loop().time
        self._heard = self._clock()
        self._beaten = self._heard             # last sign of a finger on the glass
        self._holding: set[str] = set()
        self._routed: tuple[int, bool] | None = None       # the last gesture of two fingers: its number, and
        self._way_seq = -1                     # whether it is an OpenDeX window's
        self._way_past: deque[tuple[Motion, float]] = deque()     # its last bit, and when that was heard
        self._threw = 0.0                      # until then an app there may still glide
        self._closed = False                   # the phone may still be talking, but not to us
        self._second = (self._heard, 0, 0)     # when it began, its messages, its requests
        self._handlers: dict[str, Callable[[dict[str, Any]], None]] = {
            "bye": self._on_bye,
            "ping": self._on_ping,
            "press": self._on_press,
            "end": self._on_end,
            "swipe": self._on_swipe,
            "switcher": self._on_switcher,
            "launcher": self._on_launcher,
            "key": self._on_key,
            "text": self._on_text,
            "volume": self._on_volume,
            "surface": self._on_surface,
            "prefs": self._on_prefs,
            "win.list": self._on_win_list,
            "view.resize": lambda message: self._later(remote.live.resize(
                phone.id, message["view"], (message["w"], message["h"]))),
            "view.set": lambda message: self._later(remote.live.set(
                phone.id, message["view"], message["mobile"], message["input"])),
            "view.close": lambda message: self._later(
                remote.live.close(phone.id, message["view"])),
            "view.key": self._on_view_key,
            "strip": lambda message: self._later(self._on_strip(message["act"])),
            "devret.list": self._on_devret_list,
            "file.offer": lambda message: self._later(self._offered(message)),
            "file.cancel": lambda message: self._later(
                remote.files.cancel(phone.id, message["file"])),
            "pick.done": lambda message: remote.files.chosen(
                phone.id, message["pick"], message["files"]),
        }
        # What has a `rid`, and so gets an answer: it may take a while, and the pointer must not.
        self._works: dict[str, Work] = {
            "seek": self._on_seek,
            "media": self._on_media,
            "arrows": self._on_arrows,
            "power": self._on_power,
            "win.close": self._on_win_close,
            "view.open": self._on_view_open,
            "devret.move": self._on_devret_move,
            "go": self._on_go,
            "file.show": self._on_show,
            "opendex.start": self._start_opendex,
            "opendex.repair": self._repair_opendex,
            "update.ask": self._ask_update,
        }
        self._working: set[asyncio.Task[None]] = set()
        self._looking: asyncio.Task[None] | None = None    # for the text cursor, after a click
        self._tapped: tuple[int, int] | None = None        # where the finger on the picture has landed, as long as it stays there

    async def run(self) -> None:
        """Until the phone leaves, falls silent or talks nonsense."""
        self._channel.tell("ready", **self._remote.about(), state=self._state)
        self._remote.tell_tunnel(self)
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
            for work in self._working:
                work.cancel()
            if not self._closed:       # else another connection of this phone may feel by now
                self._closed = True
                self._feel_or_not()
            self._let_go()
            self._keyboard.close()
            self._channel.close()
            log.info("phone %s: %s, Windows refused %d inputs so far",
                     self.phone.model, reason, self._remote.win.refused)
            await asyncio.wait((watcher, *self._working))

    def close(self, reason: str) -> None:
        """Counts at once; `run` ends by itself when the phone hangs up."""
        if self._closed:
            return
        self._closed = True
        self._feel_or_not()
        self._let_go()
        self._keyboard.drop()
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
            elif kind == protocol.TOUCH:
                self._on_touch(Touch.read(body))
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
        if clean is None:
            return
        name, refusal = clean["t"], self._refusal(clean["t"])
        if name in self._works:
            self._begin(self._work(name, clean, refusal))
        elif name in self._handlers and refusal is None:
            self._handlers[name](clean)
        elif name == "file.offer" and refusal is not None:
            self.tell_file(clean["file"], refusal)

    def _begin(self, work: Coroutine[Any, Any, None]) -> asyncio.Task[None]:
        """Something that takes a while. It ends with the connection."""
        task = asyncio.create_task(work)
        self._working.add(task)
        task.add_done_callback(self._working.discard)
        return task

    def _later(self, work: Coroutine[Any, Any, None]) -> None:
        self._begin(work)

    async def _work(self, name: str, message: dict[str, Any], refusal: str | None) -> None:
        """Every request gets exactly one answer."""
        result: dict[str, Any] = {"ok": True}
        try:
            if refusal is not None:
                raise Problem(refusal)
            data = await self._works[name](message)
            if data is not None:
                result["data"] = data
        except Problem as problem:
            result = {"ok": False, "code": problem.code}
        except Exception:                      # one broken request must not end the connection
            log.exception("%s failed", name)
            result = {"ok": False, "code": "timeout"}
        self._channel.tell("result", rid=message["rid"], **result)

    def _count(self, is_request: bool) -> None:
        began, messages, requests = self._second
        if self._heard - began >= 1:
            began, messages, requests = self._heard, 0, 0
        self._second = (began, messages + 1, requests + is_request)
        if messages >= MOST_MESSAGES or requests >= MOST_REQUESTS:
            raise Problem("bad_message")

    def _on_bye(self, message: dict[str, Any]) -> None:
        if message["reason"] == "unpaired":
            self._remote.forgotten_by(self.phone)
        self._channel.close()

    def _on_ping(self, message: dict[str, Any]) -> None:
        self._channel.tell("pong", n=message["n"])

    def _on_motion(self, packet: Motion) -> None:
        self._beaten = self._heard
        if self._open():
            if packet.mode in (SCROLL, ZOOM) and self._into_window(packet):
                self._note_finger()
                return
            if packet.mode == ZOOM:   # it holds Ctrl
                self._holding.add(ZOOMING)
            self._remote.input.post(self._pointer.motion, packet)
            self._note_finger()

    def _into_window(self, packet: Motion) -> bool:
        """Two fingers over an OpenDeX window. Whose a gesture is, is settled when it begins."""
        if self._routed is None or packet.gesture != self._routed[0]:
            is_newer = self._routed is None or 0 < (packet.gesture - self._routed[0]) % 65_536 < 32_768
            if not is_newer:
                return self._routed is not None and self._routed[1]
            if packet.mode == SCROLL and packet.x == packet.y == 0 and packet.seq == 0:
                # A finger on the pad stops what still glides, and there only this one can.
                stops, self._threw = self._heard < self._threw, 0.0
                if stops:
                    self._remote.pad.tell("stop")
                return stops
            self._routed, self._way_seq = (packet.gesture, self._remote.pad.takes()), -1
            self._threw = 0.0
            self._way_past.clear()
        if not self._routed[1]:
            return False
        if packet.seq > self._way_seq:
            self._way_seq = packet.seq
            self._way_past.append((packet, self._heard))
            while since(self._way_past[0][0], packet) > RECENT_MS:
                self._way_past.popleft()
            self._tell_way(packet.mode, packet.gesture, packet.x, packet.y)
        return True

    def _way_speed(self, mode: int) -> dict[str, float]:
        """How fast the fingers left the pad, in mm/s by the phone's own clock: the messages come in clusters."""
        if mode != SCROLL:
            return {}
        if len(self._way_past) < 2:
            return {"vx": 0.0, "vy": 0.0}
        (first, _), (last, heard) = self._way_past[0], self._way_past[-1]
        # Fingers that rested before they lifted sent nothing meanwhile, and the rest counts.
        ms = max(1.0, since(first, last) + (self._heard - heard) * 1_000)
        return {"vx": (last.x - first.x) / ms, "vy": (last.y - first.y) / ms}

    def _tell_way(self, mode: int, gesture: int, x: int, y: int) -> None:
        if mode == ZOOM:
            self._remote.pad.tell("zoom", g=gesture, log=x / 1_000_000)
        else:
            self._remote.pad.tell("scroll", g=gesture, x=x / 1_000, y=y / 1_000)

    def _on_touch(self, touch: Touch) -> None:
        self._beaten = self._heard
        view = self._remote.live.view(self.phone.id, touch.view)
        rect = view.under_finger(touch.frame) if view and self._open() else None
        if rect is None:
            self._holding.discard(TOUCHING)
            self._remote.input.post(self._screen.cancel)
            if any(finger.phase == FINGER_LANDS for finger in touch.fingers):
                self._brings_front()
            return
        self._remote.input.post(self._screen.frame, touch.fingers, rect)
        self._note_finger()
        places = [on_screen((finger.x, finger.y), rect) for finger in touch.fingers]
        if TOUCHING not in self._holding:
            self._tapped = places[0] if places else None
        if self._tapped and any(max(abs(x - self._tapped[0]), abs(y - self._tapped[1])) > TAP_PX for x, y in places):
            self._tapped = None                    # it scrolls, or there are two
        if any(finger.phase < FINGER_LIFTS for finger in touch.fingers):
            self._holding.add(TOUCHING)
        elif TOUCHING in self._holding:
            self._holding.discard(TOUCHING)
            if self._tapped:
                self._clicked(self._tapped)

    def _note_finger(self) -> None:
        if not self.has_moved:
            self.has_moved = True
            self._remote.changed()

    def _on_press(self, message: dict[str, Any]) -> None:
        self._beaten = self._heard
        button, down = message["b"], message["down"]
        if down and self._brings_front():
            self._unmeant.add(button)
        if button in self._unmeant:            # nor its end, which follows
            if not down:
                self._unmeant.discard(button)
            return
        (self._holding.add if down else self._holding.discard)(button)
        place = (message["g"], message["s"], message["x"], message["y"])
        self._remote.input.post(self._pointer.press, button, down, *place)
        if button == "left":
            self._remote.feel.hold(self.phone.id, down)
            if not down:
                pointer = self._remote.desk.pointer()
                self._clicked((pointer.x, pointer.y) if pointer else None)

    def _brings_front(self) -> bool:
        """The first touch of a window that lies under another one only brings it to the front."""
        if not self._open() or not self._remote.live.is_behind(self.phone.id):
            return False
        self._later(self._bring_front())
        return True

    async def _bring_front(self) -> None:
        with contextlib.suppress(Problem):     # a program that hangs stays where it is
            await self._remote.live.front(self.phone.id)

    def _clicked(self, at: tuple[int, int] | None) -> None:
        if self._looking is not None:
            self._looking.cancel()
        self._looking = self._begin(self._look_for_caret(at))

    async def _look_for_caret(self, at: tuple[int, int] | None) -> None:
        """Whether the click has gone into a text box: then the phone brings its keyboard. Not when one merely has the focus."""
        await asyncio.sleep(SETTLE_S)
        caret = await self._remote.desk.caret(at)
        if caret is not None:
            self._channel.tell("caret", **caret._asdict())

    def _on_end(self, message: dict[str, Any]) -> None:
        self._holding.discard(ZOOMING)
        if self._routed == (message["g"], True):
            if message["s"] > self._way_seq:
                self._tell_way(message["mode"], message["g"], message["x"], message["y"])
                speed = self._way_speed(message["mode"])
                self._remote.pad.tell("end", **speed)
                glides = math.hypot(*speed.values()) >= GLIDES_FROM
                self._threw = self._heard + GLIDES_S if glides else 0.0
            return
        place = (message["g"], message["s"], message["x"], message["y"])
        self._remote.input.post(self._pointer.end, message["mode"], *place)

    def _on_swipe(self, message: dict[str, Any]) -> None:
        swipe = message["fingers"], message["dir"]
        if swipe in WINDOW_SWIPES and self._remote.pad.takes():
            self._remote.pad.tell("act", act=WINDOW_SWIPES[swipe])
            return
        shortcut = self._remote.ground.habits.swipes.get(swipe)
        if shortcut is not None:
            self._keyboard.key(*shortcut)

    def _on_switcher(self, message: dict[str, Any]) -> None:
        self._beaten = self._heard
        phase = message["phase"]
        is_open = phase in ("start", "step")
        (self._holding.add if is_open else self._holding.discard)(SWITCHING)
        self._remote.input.post(self._keyboard.switcher, phase, message.get("n", 1))

    def _on_launcher(self, _message: dict[str, Any]) -> None:
        try:
            self._remote.open_opendex("--launcher")
        except Problem as problem:   # nobody waits for an answer
            log.info("no launcher: %s", problem.code)

    def _on_key(self, message: dict[str, Any]) -> None:
        self._keyboard.key(message["key"], message["mods"])

    def _on_text(self, message: dict[str, Any]) -> None:
        self._keyboard.text(message["del"], message["ins"])

    def _on_volume(self, message: dict[str, Any]) -> None:
        if message["n"] > self._volumes:
            self._volumes = message["n"]
            self._remote.sources.set_volume(message["src"], message["level"], message["final"])

    async def _on_seek(self, message: dict[str, Any]) -> None:
        await self._remote.sources.seek(message["src"], message["to"])

    async def _on_media(self, message: dict[str, Any]) -> None:
        sources, source = self._remote.sources, message["src"]
        if message["act"] == "jump":
            await sources.jump(source, message["by"])
        elif message["act"] == "route":
            await sources.route(source, message["to"])
        elif message["act"] in ("prev", "next"):
            await sources.skip(source, 1 if message["act"] == "next" else -1)
        elif not sources.takes_keys(source):
            await sources.toggle(source)
        elif self._open():
            self._keyboard.key("space", ())
        else:
            raise Problem("pc_locked")

    async def _on_arrows(self, message: dict[str, Any]) -> None:
        """As if someone at the PC pressed them, so only for the window in front."""
        steps = message["n"]
        for _ in range(abs(steps)):
            if not self._remote.sources.takes_keys(message["src"]) or not self._open():
                raise Problem("source_gone")
            self._keyboard.key("right" if steps > 0 else "left", ())
            await asyncio.sleep(ARROW_S)

    def _on_prefs(self, message: dict[str, Any]) -> None:
        self._wants_to_feel = message["feel"]
        self._owns_fingers = message.get("own", False)
        self._feel_or_not()

    def _feel_or_not(self) -> None:
        wants = self._wants_to_feel and self._surface == "pad" and not self._closed
        self._remote.feel.want(self.phone.id, self._tell_feel if wants else None)
        if self.phone.android_id:
            self._remote.pad.own(self.phone.android_id, self._owns_fingers and not self._closed)

    def _tell_feel(self, kind: str) -> None:
        if self._open():
            self._channel.tell("feel", kind=kind)

    def _on_surface(self, message: dict[str, Any]) -> None:
        self._surface = message["name"]
        self._feel_or_not()
        if self._surface == "pad":
            self._later(self._remote.devret.light_up(self.phone.android_id))
        if self._following is not None:
            self._following.cancel()
        self._following = None
        if self._surface in ("pc", "view"):
            self._remote.live.warm()
        else:
            self._remote.live.cool()
        if self._surface == "pc":
            self._following = self._begin(
                self._windows.follow(lambda: self._refusal("win.list") is None))

    def _on_win_list(self, message: dict[str, Any]) -> None:
        """Asked again, it begins again: the user has pulled the list down."""
        if self._showing is not None:
            self._showing.cancel()
        self._showing = self._begin(self._windows.show(message["w"] if message["thumbs"] else 0))

    async def _on_view_open(self, message: dict[str, Any]) -> dict[str, Any]:
        window = None
        if message["kind"] == "window":
            window = await self._remote.windows.find(message["id"])
        context = self._windows.context(window) if window else "other"
        ask = Ask(message["kind"], window, context, (message["w"], message["h"]),
                  message["mobile"], message["codecs"])
        return {"view": await self._remote.live.open(self.phone.id, ask, self._channel)}

    async def _on_strip(self, act: str) -> None:
        try:
            window = await self._remote.live.front(self.phone.id)
            if window is None:
                return
            strip = self._remote.ground.habits.strip
            if act in strip:
                self._keyboard.key(*strip[act])
            elif self._windows.context(window) == "opendex":
                await self._remote.devret.press(
                    self.phone.android_id, self._windows.app(window.id), APP_STRIP[act])
        except Problem as problem:             # nobody waits for an answer; the picture shows it
            log.info("no %s: %s", act, problem.code)

    def _on_view_key(self, message: dict[str, Any]) -> None:
        view = self._remote.live.view(self.phone.id, message["view"])
        if view is not None:
            view.key()

    async def _on_win_close(self, message: dict[str, Any]) -> None:
        await self._remote.windows.close(message["id"])

    def _on_devret_list(self, _message: dict[str, Any]) -> None:
        self._devret = None                    # an answer comes also when nothing has changed
        self._later(self._tell_devret())

    def devret_changed(self) -> None:
        if self._surface == "devret" and self._refusal("devret.list") is None:
            self._later(self._tell_devret())

    async def _tell_devret(self) -> None:
        async with self._listing:              # an older list must not come after a newer one
            devret = await self._remote.devret.look(self.phone.android_id)
            if devret is None or devret == self._devret:
                return
            self._devret = devret
            self._channel.tell("devret", **devret)
            await self._send_icons([item["package"] for item in devret["items"]])

    async def _send_icons(self, packages: list[str]) -> None:
        for package in packages:
            slot = slot_of(package)
            if slot not in self._icons:
                self._icons.add(slot)          # an app without an icon is asked only once
                icon = await self._remote.devret.icon(package)
                if icon is not None:
                    self._channel.picture(slot, icon)

    async def _on_devret_move(self, message: dict[str, Any]) -> None:
        number = self._windows.app(message["id"])
        await self._remote.devret.move(self.phone.android_id, number, message["to"])

    async def _on_go(self, _message: dict[str, Any]) -> None:
        await self._remote.take_along(self.phone)

    async def _on_power(self, message: dict[str, Any]) -> None:
        if message["act"] == "cancel":
            self._remote.power.cancel()
        else:
            self._remote.power.request(message["act"])

    async def _offered(self, message: dict[str, Any]) -> None:
        try:
            offset = await self._remote.files.offer(self.phone.id, message)
        except Problem as problem:
            self.tell_file(message["file"], problem.code)
            return
        if offset is None:
            self.tell_file(message["file"], "done")
        else:
            self._channel.tell("file.accept", file=message["file"], offset=offset)

    async def _on_show(self, message: dict[str, Any]) -> None:
        await self._remote.files.show(message["file"])

    async def _start_opendex(self, _message: dict[str, Any]) -> None:
        self._remote.open_opendex()

    async def _repair_opendex(self, _message: dict[str, Any]) -> None:
        await self._remote.backend.repair()

    async def _ask_update(self, _message: dict[str, Any]) -> None:
        await self._remote.backend.ask_update(self.phone.id)

    # --- what the phone may do, and what it is told about the PC ---

    def _refusal(self, name: str) -> str | None:
        """Why this message counts for nothing at this moment."""
        if name in FORBIDDEN and not self.phone.control:
            return "permission_off"
        if name in GATED and self._state["lock"] != "open":
            return "pc_locked"
        return None

    def _open(self) -> bool:
        return self._refusal("press") is None

    def _collect(self) -> dict[str, Any]:
        """Every field of the protocol's `state`."""
        app = "update" if self.app < self._remote.bundled else "ok"
        if self.proto != protocol.PROTO:
            app = "app_old" if self.proto < protocol.PROTO else "pc_old"
        control = "on" if self.phone.control else "off"
        return {**self._remote.state(), **self._remote.devret.about(self.phone.android_id), "control": control, "app": app}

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
                if state["control"] != "on":
                    self._later(self._remote.live.forbid(self.phone.id))
                if not self._open():
                    self._let_go()
                    self._keyboard.drop()
            self._tell_sources()
            pause = min(LOOK_S, lost_at - now) if self._holding else LOOK_S
            await asyncio.sleep(max(pause, 0.001))

    def tell_power(self, act: str, left: int) -> None:
        if not self._closed:
            self._channel.tell("power.count", act=act, left=left)

    def tell_tunnel(self, adb_port: int, addrs: list[str]) -> None:
        self._channel.tell("tunnel", port=adb_port, addrs=addrs)

    def tell_file(self, number: str, end: str) -> None:
        """`end` is `done` or the name of what went wrong."""
        if end == "done":
            self._channel.tell("file.state", file=number, state="done")
            return
        self._channel.tell("file.state", file=number, state="failed", code=end)
        if end not in SENT_AGAIN:
            self._remote.files.give_up(number)

    def ask_for_files(self, number: str, accept: str, multiple: bool) -> None:
        if not self._closed:
            self._channel.tell("pick", pick=number, accept=accept, multiple=multiple)

    def _tell_sources(self) -> None:
        """Names of programs are for a phone that may control this PC."""
        sources = NOTHING
        if self._state["control"] == "on":
            messages = self._remote.sources.messages
            is_ours = self._remote.devret.works_with(self.phone.android_id)
            sources = messages.whole if is_ours else messages.pc
        if sources is not self._sources:
            self._sources = sources
            self._channel.tell("sources", **stamped(sources, int(time.time() * 1_000)))
            # An app that only plays has no window, so its icon has not come with the lists of those.
            apps = [item["id"].removeprefix(PHONE_APP) for item in sources["items"]
                    if item["id"].startswith(PHONE_APP)]
            if any(slot_of(app) not in self._icons for app in apps):
                self._later(self._send_icons(apps))

    def _let_go(self) -> None:
        self._holding.clear()
        if self._routed is not None and self._routed[1]:
            self._way_seq = LET_GO             # what is still to come of this gesture counts for nothing
            self._remote.pad.tell("end")
        self._remote.feel.hold(self.phone.id, False)
        self._remote.input.post(self._pointer.release_all)
        self._remote.input.post(self._screen.cancel)
        self._remote.input.post(self._keyboard.release)
