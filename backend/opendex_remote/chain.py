"""One picture on its way out: capture → scale → encode, without leaving the graphics card
wherever the card and FFmpeg allow it.

It runs in a process of its own (`opendex-remote --chain`), started by capture.py. FFmpeg's sources
wait inside C while the screen is still and cannot be called back, so the only sure way to end a
picture is to end the process. It also keeps a broken graphics driver away from the pointer.

Standard input takes one JSON message a line, standard output gives HEAD and a body.
"""
from __future__ import annotations

import ctypes
import gc
import json
import os
import struct
import sys
import threading
import time
from collections.abc import Callable, Iterator
from ctypes import wintypes
from fractions import Fraction
from typing import TYPE_CHECKING, Any, BinaryIO, NamedTuple, cast

from .protocol import Rect

if TYPE_CHECKING:
    from av.video.codeccontext import VideoCodecContext
    from av.video.frame import VideoFrame


FPS = 60
IN_FLIGHT = 2               # frames the phone's line has not taken yet
OWED_S = 0.05               # an encoder that keeps the last frame of a still screen gets it again
MICROS = Fraction(1, 1_000_000)

OPENED, FRAME, FAILED = 1, 2, 3
HEAD = struct.Struct("<BI")
FRAME_HEAD = struct.Struct("<QB4i")

NVIDIA, AMD = 0x10DE, 0x1002
_OF_VENDOR = {NVIDIA: "nvenc", AMD: "amf"}
_OPTIONS = {
    "nvenc": {"preset": "p2", "tune": "ull", "rc": "cbr", "delay": "0", "zerolatency": "1",
              "forced-idr": "1"},
    "amf": {"usage": "ultralowlatency", "quality": "speed", "rc": "cbr", "forced_idr": "1"},
    "mf": {"hw_encoding": "1", "rate_control": "cbr", "scenario": "display_remoting"},
}
_PARAMETER_SETS = {"h264": frozenset((7, 8)), "hevc": frozenset((32, 33, 34))}


class Output(NamedTuple):
    number: int         # on its card
    monitor: int        # the HMONITOR
    rect: Rect
    turned: bool        # the card hands the picture over as it was before the turn


class Card(NamedTuple):
    number: int
    vendor: int
    outputs: list[Output]


class Way(NamedTuple):
    """One way to get the picture out: from where, on which card, with which encoder."""

    source: str             # the first filter, written out
    card: int
    codec: str
    family: str             # of _OPTIONS
    place: Rect | None = None   # what it shows of the screen, by way of the PC's memory


class Shot(NamedTuple):
    frame: VideoFrame
    rect: Rect              # where on the PC's screens this was
    taken_us: int


class Unavailable(Exception):
    def __init__(self, code: str, why: str) -> None:
        super().__init__(why)
        self.code = code


# --- what to try, in order -----------------------------------------------------------------------

def ways(job: dict[str, Any], cards: list[Card], window_on: int) -> list[Way]:
    """The best way first. `window_on` is the monitor that shows the window (0 without one)."""
    owner, output = next(
        ((card, output) for card in cards for output in card.outputs
         if (output.monitor == window_on if window_on else output.rect == tuple(job["monitor"]))),
        (None, None))
    if owner is None or output is None:
        return []
    # Windows' own capture hands the picture to any card, the other one only to the screen's.
    anywhere = _window(job["window"]) if window_on else _monitor(output.monitor, job)
    here = anywhere if window_on or output.turned else _screen(output.number, job)
    found = [
        (here, owner.number, family) for family in (_OF_VENDOR.get(owner.vendor), "mf") if family
    ] + [
        # A laptop's screen hangs on the small card, while the big one has the encoder that works.
        (anywhere, card.number, _OF_VENDOR[card.vendor])
        for card in cards if card is not owner and card.vendor in _OF_VENDOR
    ]
    found.sort(key=lambda way: way[2] != job["family"])          # the one that worked last time
    straight = [Way(source, card, codec, family)
                for codec in job["codecs"] for source, card, family in found]
    return straight + _through_memory(job, cards, owner, output)


def _through_memory(
    job: dict[str, Any], cards: list[Card], owner: Card, output: Output,
) -> list[Way]:
    """For an FFmpeg without `gfxcapture`, and for a driver that refuses to scale on the card. It
    costs the processor a little, and of a window it shows the place where that is."""
    place = _overlap(tuple(job["rect"]), output.rect)
    if output.turned or place is None:
        return []
    families = [_OF_VENDOR[card.vendor] for card in cards if card.vendor in _OF_VENDOR]
    families.sort(key=lambda family: family != job["family"])
    source = _screen(output.number, {**job, "rect": place})
    return [Way(source, owner.number, codec, family, place)
            for codec in job["codecs"] for family in families]


def _overlap(one: Rect, other: Rect) -> Rect | None:
    left, top = max(one[0], other[0]), max(one[1], other[1])
    right, bottom = min(one[2], other[2]), min(one[3], other[3])
    return (left, top, right, bottom) if left < right and top < bottom else None


def _window(handle: int) -> str:
    return (f"gfxcapture=hwnd={handle}:capture_cursor=0:capture_border=1:display_border=0"
            f":max_framerate={FPS}")


def _monitor(handle: int, job: dict[str, Any]) -> str:
    monitor, part = job["monitor"], job["rect"]
    left, top = part[0] - monitor[0], part[1] - monitor[1]
    right, bottom = monitor[2] - part[2], monitor[3] - part[3]
    return (f"gfxcapture=hmonitor={handle}:capture_cursor=0:display_border=0:max_framerate={FPS}"
            f":crop_left={left}:crop_top={top}:crop_right={right}:crop_bottom={bottom}")


def _screen(index: int, job: dict[str, Any]) -> str:
    monitor, part = job["monitor"], job["rect"]
    return (f"ddagrab=output_idx={index}:draw_mouse=0:framerate={FPS}:dup_frames=0"
            f":video_size={part[2] - part[0]}x{part[3] - part[1]}"
            f":offset_x={part[0] - monitor[0]}:offset_y={part[1] - monitor[1]}")


def fitted(rect: Rect, most: tuple[int, int]) -> tuple[int, int]:
    """The size of the picture: never larger than the source, and even, as encoders want it."""
    width, height = rect[2] - rect[0], rect[3] - rect[1]
    if width <= 0 or height <= 0:
        raise ValueError("the source has no size")
    scale = min(1.0, most[0] / width, most[1] / height)
    return max(2, int(width * scale) & ~1), max(2, int(height * scale) & ~1)


def header_of(data: bytes, codec: str) -> bytes:
    """The parameter sets in front of the first picture: a decoder is set up with them."""
    wanted = _PARAMETER_SETS[codec]
    sets = []
    for unit in _units(data):
        kind = unit[0] & 0x1F if codec == "h264" else unit[0] >> 1 & 0x3F
        if kind in wanted:
            sets.append(b"\0\0\0\1" + unit)
    return b"".join(sets)


def _units(data: bytes) -> Iterator[bytes]:
    at = data.find(b"\0\0\1")
    while at >= 0:
        after = data.find(b"\0\0\1", at + 3)
        unit = data[at + 3:after if after >= 0 else len(data)]
        # A unit never ends with a zero: that one is the next one's longer start code.
        if unit := unit.rstrip(b"\0"):
            yield unit
        at = after


# --- the picture ---------------------------------------------------------------------------------

class Encoder:
    """An encoder that works, and what has gone into it and not come out yet. Where the frames come
    from is for `pull` to know."""

    def __init__(
        self, way: Way, codec: VideoCodecContext, size: tuple[int, int], rate: int,
    ) -> None:
        self._way = way
        self._size = size
        self._codec = codec
        codec.time_base = MICROS
        self.set_rate(rate)
        self._shot: Shot | None = None
        self._shot_us = self._sent_us = self._out_us = 0
        self._inside: dict[int, Rect] = {}

    def pull(self) -> Shot:
        """The next frame of the screen, whenever that is."""
        raise NotImplementedError

    @property
    def owes(self) -> bool:
        """Is the newest shot still inside the encoder?"""
        return self._out_us < self._shot_us

    def about(self, header: bytes) -> dict[str, Any]:
        return {"codec": self._way.codec, "family": self._way.family,
                "w": self._size[0], "h": self._size[1], "header": header.hex(),
                "is_place": self._way.place is not None}

    def set_rate(self, bits: int) -> None:
        """Only NVIDIA's encoder and x264 take a new rate while they run; with the others the frames
        that `Chain` leaves out are what makes room."""
        self._codec.bit_rate = self._codec.max_bit_rate = bits
        self._codec.rc_buffer_size = bits // 10     # no key frame holds the line for longer

    def encode(self, shot: Shot, key: bool) -> list[tuple[int, bool, Rect, bytes]]:
        """Time, is it a key frame, where it was, and the picture. Usually one, but an encoder may
        keep a frame until the next one comes."""
        from av.video.frame import PictureType

        is_new = shot is not self._shot
        self._sent_us = max(self._sent_us + 1, shot.taken_us if is_new else now_us())
        if is_new:
            self._shot, self._shot_us = shot, self._sent_us
        self._inside[self._sent_us] = shot.rect
        frame = shot.frame
        frame.pts, frame.time_base = self._sent_us, MICROS
        frame.pict_type = PictureType.I if key else PictureType.NONE
        done = []
        for packet in self._codec.encode(frame):
            self._out_us = packet.pts or self._sent_us
            rect = self._inside.pop(self._out_us, shot.rect)
            done.append((self._out_us, packet.is_keyframe, rect, bytes(packet)))
        return done

    @property
    def extradata(self) -> bytes:
        return self._codec.extradata or b""


class Picture(Encoder):
    """The filters and the encoder of one way that works, on Windows."""

    def __init__(self, way: Way, job: dict[str, Any], locate: Callable[[], Rect]) -> None:
        import av.filter
        from av.codec.context import Flags
        from av.codec.hwaccel import HWDevice

        place = way.place
        self._locate = locate if place is None else lambda: place
        self._behind_us: int | None = None
        size = fitted(self._locate(), (job["w"], job["h"]))
        self._graph = av.filter.Graph(HWDevice("d3d11va", str(way.card)))
        name, arguments = way.source.split("=", 1)
        width, height = size
        scaling = [("scale_d3d11", f"width={width}:height={height}:format=nv12")]
        if place is not None:
            scaling = [("hwdownload", ""), ("format", "bgra"),
                       ("scale", f"{width}:{height}:out_color_matrix=bt601:out_range=tv"),
                       ("format", "nv12")]
        self._graph.link_nodes(
            self._graph.add(name, arguments),
            *(self._graph.add(filter_, how or None) for filter_, how in scaling),
            self._graph.add("buffersink"),
        ).configure(auto_buffer=False)

        codec = cast("VideoCodecContext", av.CodecContext.create(f"{way.codec}_{way.family}", "w"))
        codec.width, codec.height = size
        # On the card, the first frame brings it along.
        codec.pix_fmt = "d3d11" if place is None else "nv12"
        codec.framerate = FPS
        codec.max_b_frames = 0
        # A key frame only when somebody asks. Media Foundation has no word for that.
        codec.gop_size = 60 * FPS if way.family == "mf" else -1
        codec.flags |= Flags.low_delay
        # What scale_d3d11 makes out of a desktop: BT.601, 16 to 235, seen as BT.709.
        codec.colorspace, codec.color_range = 6, 1
        codec.color_primaries, codec.color_trc = 1, 1
        codec.options = dict(_OPTIONS[way.family])
        super().__init__(way, codec, size, job["rate"])

    def pull(self) -> Shot:
        frame = self._graph.vpull()
        now = now_us()
        since_start = int((frame.time or 0) * 1_000_000)
        # The source counts from its own start. The frame that waited least tells where that was.
        behind = now - since_start
        self._behind_us = behind if self._behind_us is None else min(self._behind_us, behind)
        return Shot(frame, self._locate(), self._behind_us + since_start)


class Chain:
    """`run` encodes, `_pull` waits for the screen. A frame that comes while the line is still busy
    takes the place of the one that waits, so what is sent is always the newest."""

    def __init__(self, tell: Callable[[int, bytes], None]) -> None:
        self._tell = tell
        self._news = threading.Condition()
        self._shot: Shot | None = None
        self._is_new = False
        self._wants_key = False
        self._in_flight = 0
        self._rate: int | None = None
        self._over: str | None = None

    # --- what the other process says ---

    def hear(self, message: dict[str, Any]) -> None:
        with self._news:
            match message["t"]:
                case "taken":
                    self._in_flight -= 1
                case "key":
                    self._wants_key = True
                case "rate":
                    self._rate = message["bits"]
            self._news.notify()

    # --- the two threads ---

    def run(self, job: dict[str, Any]) -> None:
        try:
            picture = self._open(job)
        except Unavailable as error:
            self._fail(error.code, str(error))
            return
        except _errors() as error:             # the window closed at this moment
            self._fail("view_failed", str(error))
            return
        threading.Thread(target=self._pull, args=(picture,), daemon=True).start()
        try:
            while self._over is None:
                self._encode(picture)
        except _errors() as error:
            self._fail("view_failed", str(error))
            return
        self._fail(self._over, "the source ended")

    def _open(self, job: dict[str, Any]) -> Encoder:
        """The first way that gives a picture: an encoder shows with a frame whether it works."""
        found, make = _surroundings(job)
        code, why = "view_failed", ["no screen shows it"]
        for way in found:
            # Windows hands a screen to a process once: a way that failed has to let go of it.
            picture = shot = None
            gc.collect()
            try:
                picture = make(way)
                shot = picture.pull()
                code = "no_encoder"
                done = picture.encode(shot, key=True)
                while not done:
                    done = picture.encode(shot, key=False)
            except _errors() as error:
                why.append(f"{way.codec}_{way.family} on {way.card}: {error}")
                continue
            header = header_of(done[0][3], way.codec) or picture.extradata
            self._tell(OPENED, json.dumps(picture.about(header)).encode())
            self._send(done)
            self._shot = shot
            return picture
        raise Unavailable(code, "; ".join(why[1:] or why))

    def _encode(self, picture: Encoder) -> None:
        with self._news:
            if self._over:
                return
            may = self._in_flight < IN_FLIGHT
            if not (may and (self._is_new or self._wants_key)):
                owes = may and picture.owes
                if self._news.wait(OWED_S if owes else None) or not owes:
                    return
            shot, key, rate = self._shot, self._wants_key, self._rate
            self._is_new = self._wants_key = False
            self._rate = None
        if rate is not None:
            picture.set_rate(rate)
        if shot is not None:
            self._send(picture.encode(shot, key))

    def _pull(self, picture: Encoder) -> None:
        from av.error import EOFError as Ended

        over = "view_failed"
        try:
            while True:
                shot = picture.pull()
                with self._news:
                    self._shot, self._is_new = shot, True
                    self._news.notify()
        except Ended:
            over = "window_gone"
        except _errors():
            pass
        with self._news:
            self._over = over
            self._news.notify()

    def _send(self, done: list[tuple[int, bool, Rect, bytes]]) -> None:
        for time_us, is_key, rect, data in done:
            with self._news:
                self._in_flight += 1
            self._tell(FRAME, FRAME_HEAD.pack(time_us, is_key, *rect) + data)

    def _fail(self, code: str, why: str) -> None:
        self._tell(FAILED, json.dumps({"code": code, "why": why}).encode())


def _errors() -> tuple[type[Exception], ...]:
    """What a filter, a driver or an encoder that is not there answers with."""
    from av.error import FFmpegError

    return FFmpegError, ValueError, OSError


def now_us() -> int:
    """The same clock in every process of the PC."""
    return time.perf_counter_ns() // 1_000


def _surroundings(job: dict[str, Any]) -> tuple[list[Way], Callable[[Way], Encoder]]:
    """The ways to get the picture here, and how one of them is begun."""
    if sys.platform == "win32":
        found, locate = _on_windows(job)
        return found, lambda way: Picture(way, job, locate)
    from . import picture_memory

    if sys.platform == "darwin":
        from .mac.screen import FAMILIES, origin
    else:
        from .linux.screen import FAMILIES, origin
    there = origin(job)
    return (picture_memory.ways(job, FAMILIES) if there else [],
            lambda way: picture_memory.MemoryPicture(way, job, cast("Any", there)))


def _on_windows(job: dict[str, Any]) -> tuple[list[Way], Callable[[], Rect]]:
    from . import com

    com.enter()
    from . import dxgi

    if handle := job["window"]:
        user32 = ctypes.WinDLL("user32")
        user32.MonitorFromWindow.argtypes = (wintypes.HWND, wintypes.DWORD)
        user32.MonitorFromWindow.restype = ctypes.c_void_p
        nearest = 2
        return (ways(job, dxgi.cards(), user32.MonitorFromWindow(handle, nearest)),
                lambda: frame_of(handle))
    rect = cast(Rect, tuple(job["rect"]))
    return ways(job, dxgi.cards(), 0), lambda: rect


def frame_of(window: int) -> Rect:
    """The window as it is seen, without the border around it that Windows keeps invisible."""
    extended_frame_bounds = 9
    rect = wintypes.RECT()
    failed = ctypes.WinDLL("dwmapi").DwmGetWindowAttribute(
        wintypes.HWND(window), extended_frame_bounds, ctypes.byref(rect), ctypes.sizeof(rect))
    if failed:
        raise OSError("the window is gone")
    return rect.left, rect.top, rect.right, rect.bottom


# --- the process ---------------------------------------------------------------------------------

def main() -> None:
    """Lives as long as its standard input does. It never returns: the thread that waits for the
    screen cannot be asked to stop."""
    # Whatever a library prints would end up among the frames.
    out = os.fdopen(os.dup(1), "wb", buffering=0)
    os.dup2(os.open(os.devnull, os.O_WRONLY), 1)
    lock = threading.Lock()

    def tell(kind: int, body: bytes) -> None:
        with lock:
            _write(out, HEAD.pack(kind, len(body)) + body)

    chain = Chain(tell)
    import av  # noqa: F401  long before anybody waits for a picture: this process is started early

    for line in os.fdopen(0, "rb"):
        message = json.loads(line)
        if message["t"] == "open":
            threading.Thread(target=chain.run, args=(message,), daemon=True).start()
        else:
            chain.hear(message)
    os._exit(0)


def _write(out: BinaryIO, data: bytes) -> None:
    """An unbuffered file may take less than it is given."""
    left = memoryview(data)
    while left:
        left = left[out.write(left):]
