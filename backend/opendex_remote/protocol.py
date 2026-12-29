"""The message format shared with the phone app: frames, binary bodies, message fields, key proofs.

docs/PHONE_APP_PROTOCOL.md is the contract; docs/phone_app_vectors.json holds the examples that
this file, the app's Wire.java and its protocol.ts are tested against. Nothing here touches a
socket, Windows or a clock.
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import re
import secrets
import struct
from collections.abc import Callable
from typing import Any, NamedTuple, Protocol, cast

PROTO = 1
PROTO_MIN = 1
TCP_PORTS = (28120, 28121, 28122)
UDP_PORT = 28120
PHONE_UDP_PORTS = (28120, 28121, 28122)
TUNNEL_PORTS = (28130, 28131, 28132)   # on this PC only: where adb finds a phone behind its app
ALPN = "opendex-phone"
WANTED_ALPN = "opendex-phone/wanted"     # with it this PC calls an app that shall come (knock.py)
SERVICE = "_opendex-phone._udp"

JSON_LIMIT = 65_536
GREETING_JSON_LIMIT = 2_048
VIDEO_LIMIT = 4 * 1024 * 1024
IMAGE_LIMIT = 256 * 1024
FILE_LIMIT = 128 * 1024
TUNNEL_LIMIT = 64 * 1024

GREETING_MS = 3_000
REPLY_MS = 5_000
SLOW_REPLY_MS = 12_000
PING_MS = 1_000
SILENCE_MS = 3_000
BEAT_MS = 100
BEAT_LOST_MS = 300
TUNNEL_BEAT_MS = 2_000
TUNNEL_LOST_MS = 7_000
PAIRING_S = 60
VOLUME_PER_S = 20

Rect = tuple[int, int, int, int]      # left, top, right, bottom

JSON, MOTION, TOUCH, CURSOR, BEAT = 0x01, 0x02, 0x03, 0x04, 0x05
VIDEO_CONFIG, VIDEO_FRAME, IMAGE = 0x10, 0x11, 0x12
FILE_CHUNK, FILE_END = 0x20, 0x21
TUNNEL = 0x30

CODES = frozenset((
    "bad_frame", "bad_message",
    "bad_proof", "unknown_phone", "proto_app_old", "proto_pc_old", "busy", "pair_closed",
    "permission_off", "pc_locked", "admin_window",
    "pc_asleep", "pc_off", "other_network", "no_network", "no_answer", "firewall", "cut",
    "updating", "lost", "timeout",
    "opendex_off", "other_phone", "handoff_failed", "no_window", "phone_reconnecting",
    "app_locked", "need_adb",
    "source_gone", "seek_failed", "route_failed",
    "window_gone", "window_minimized", "view_failed", "view_replaced", "no_encoder",
    "no_decoder",
    "no_space", "write_failed", "too_big", "hash_mismatch", "source_lost",
    "gesture_taken",
))


class Problem(Exception):
    """A failure with one of the shared names, never renamed on the way. Only a screen turns it
    into a sentence."""

    def __init__(self, code: str) -> None:
        if code not in CODES:
            raise ValueError(f"unknown problem code: {code}")
        super().__init__(code)
        self.code = code


# --- frames --------------------------------------------------------------------------------------

_HEAD = struct.Struct(">BI")
HEAD_SIZE = _HEAD.size
_SIZES = {
    JSON: (2, JSON_LIMIT),
    MOTION: (20, 20), TOUCH: (16, 80), CURSOR: (10, 10), BEAT: (4, 4),
    VIDEO_CONFIG: (10, 1_024), VIDEO_FRAME: (34, VIDEO_LIMIT), IMAGE: (4, IMAGE_LIMIT),
    FILE_CHUNK: (1, FILE_LIMIT), FILE_END: (32, 32),
    TUNNEL: (1, TUNNEL_LIMIT),
}
_FROM_PHONE = {
    "control": (JSON, MOTION, TOUCH, BEAT),
    "video": (),
    "file": (FILE_CHUNK, FILE_END),
    "adb": (TUNNEL, BEAT),
    "host": (JSON,),
    "pair": (JSON,),
}


class Reader(Protocol):
    """All that is needed of asyncio.StreamReader."""

    async def readexactly(self, size: int, /) -> bytes: ...


async def read_frame(
    reader: Reader, channel: str | None = None
) -> tuple[int, bytes] | None:
    """The next frame, or None once the stream has ended. `channel` stays None until the handshake
    is over: until then only a short JSON message is accepted. The length is judged before a single
    byte of the body is awaited."""
    try:
        kind, size = _HEAD.unpack(await reader.readexactly(_HEAD.size))
        if channel is None:
            expected = kind == JSON and size <= GREETING_JSON_LIMIT
        else:
            expected = kind in _FROM_PHONE[channel]
        if not expected or not _fits(kind, size):
            raise Problem("bad_frame")
        return kind, await reader.readexactly(size)
    except (asyncio.IncompleteReadError, ConnectionError):
        return None


def encode(kind: int, body: bytes) -> bytes:
    if not _fits(kind, len(body)):
        raise Problem("bad_frame")
    return _HEAD.pack(kind, len(body)) + body


def encode_json(message: dict[str, Any]) -> bytes:
    # Windows allows half a surrogate pair in a window title; UTF-8 does not.
    text = json.dumps(message, ensure_ascii=False, separators=(",", ":"))
    return encode(JSON, text.encode("utf-8", "replace"))


def decode_json(body: bytes) -> dict[str, Any]:
    message: Any
    try:
        message = json.loads(body.decode("utf-8"))
    except (ValueError, RecursionError):
        raise Problem("bad_frame") from None
    name = message.get("t") if isinstance(message, dict) else None
    if not isinstance(name, str) or not 1 <= len(name) <= 24:
        raise Problem("bad_frame")
    return cast("dict[str, Any]", message)


def _fits(kind: int, size: int) -> bool:
    least, most = _SIZES.get(kind, (1, 0))
    return least <= size <= most


# --- binary bodies -------------------------------------------------------------------------------

_MOTION = struct.Struct(">BBHIIii")
_TOUCH = struct.Struct(">IIBx")
_FINGER = struct.Struct(">BBHH")
_CURSOR = struct.Struct(">IHHBB")
_BEAT = struct.Struct(">I")
_VIDEO_CONFIG = struct.Struct(">IBxHH")
_VIDEO_FRAME = struct.Struct(">IIQB4i")

_VIDEO_CODECS = {"h264": 1, "hevc": 2}
_IMAGE_FORMATS = {"jpeg": 1, "png": 2}


class Motion(NamedTuple):
    mode: int
    last: bool
    gesture: int
    seq: int
    time: int
    x: int
    y: int

    @classmethod
    def read(cls, body: bytes) -> Motion:
        if len(body) != _MOTION.size:
            raise Problem("bad_frame")
        mode, flags, *rest = _MOTION.unpack(body)
        if mode > 3:
            raise Problem("bad_message")
        return cls(mode, bool(flags & 1), *rest)


class Finger(NamedTuple):
    id: int
    phase: int
    x: int
    y: int


class Touch(NamedTuple):
    view: int
    frame: int
    fingers: tuple[Finger, ...]

    @classmethod
    def read(cls, body: bytes) -> Touch:
        if len(body) < _TOUCH.size:
            raise Problem("bad_frame")
        view, frame, count = _TOUCH.unpack_from(body)
        if not 1 <= count <= 10 or len(body) != _TOUCH.size + count * _FINGER.size:
            raise Problem("bad_frame")
        fingers = tuple(Finger._make(finger) for finger in _FINGER.iter_unpack(body[_TOUCH.size:]))
        if len({f.id for f in fingers}) != count or any(f.id > 9 or f.phase > 3 for f in fingers):
            raise Problem("bad_message")
        return cls(view, frame, fingers)


class Beat(NamedTuple):
    number: int

    @classmethod
    def read(cls, body: bytes) -> Beat:
        if len(body) != _BEAT.size:
            raise Problem("bad_frame")
        return cls(*_BEAT.unpack(body))


def cursor(seq: int, x: int, y: int, shape: int, visible: bool) -> bytes:
    return encode(CURSOR, _CURSOR.pack(seq, x, y, shape, visible))


def video_config(view: int, codec: str, width: int, height: int, header: bytes) -> bytes:
    fixed = _VIDEO_CONFIG.pack(view, _VIDEO_CODECS[codec], width, height)
    return encode(VIDEO_CONFIG, fixed + header)


def video_frame(
    view: int, frame: int, time_us: int, key: bool, rect: Rect,
    data: bytes | memoryview,
) -> bytes:
    """`data` is copied once, here: header and picture leave in one write."""
    size = _VIDEO_FRAME.size + len(data)
    if not _fits(VIDEO_FRAME, size):
        raise Problem("bad_frame")
    fixed = _VIDEO_FRAME.pack(view, frame, time_us, key, *rect)
    return b"".join((_HEAD.pack(VIDEO_FRAME, size), fixed, data))


def image(slot: str, picture_format: str, data: bytes) -> bytes:
    name = slot.encode("ascii")
    if not 1 <= len(name) <= 64:
        raise Problem("bad_frame")
    return encode(IMAGE, bytes([len(name)]) + name + bytes([_IMAGE_FORMATS[picture_format]]) + data)


# --- what the phone may say ----------------------------------------------------------------------

_HALF_PAIR = re.compile("[\ud800-\udfff]")

Fits = Callable[[Any], bool]


class Field(NamedTuple):
    """`when` = (other field, value): only then the field belongs to the message and is required."""

    fits: Fits
    when: tuple[str, str | bool] | None = None
    optional: bool = False


def _number(low: int, high: int) -> Fits:
    # `type` and not `isinstance`: True is an int
    return lambda value: type(value) is int and low <= value <= high


def _text(least: int, most: int) -> Fits:
    def fits(value: Any) -> bool:
        if not isinstance(value, str) or not least <= len(value) <= most:
            return False
        return _HALF_PAIR.search(value) is None

    return fits


def _pattern(expression: str) -> Fits:
    compiled = re.compile(expression)
    return lambda value: isinstance(value, str) and compiled.fullmatch(value) is not None


def _one(*choices: str | int) -> Fits:
    return lambda value: type(value) in (str, int) and value in choices


def _list(item: Fits, least: int, most: int) -> Fits:
    def fits(value: Any) -> bool:
        return isinstance(value, list) and least <= len(value) <= most and all(map(item, value))

    return fits


def _flag(value: Any) -> bool:
    return isinstance(value, bool)


_COUNT = _number(0, 2**31 - 1)
_U16 = _number(0, 2**16 - 1)
_U32 = _number(0, 2**32 - 1)
_I32 = _number(-(2**31), 2**31 - 1)
_SIZE = _number(0, 2**53)
_PIXELS = _number(1, 16_384)
_VERSION = _number(1, 65_535)
_HEX16, _HEX32, _HEX64 = (_pattern(f"[0-9a-f]{{{digits}}}") for digits in (16, 32, 64))
_WINDOW = _pattern("w[0-9a-f]{1,16}")
_LETTERS = tuple("abcdefghijklmnopqrstuvwxyz0123456789")

KEY_NAMES = (
    "enter", "backspace", "delete", "tab", "escape", "space", "up", "down", "left", "right",
    "home", "end", "pageup", "pagedown", "insert", "printscreen", "win", "media_play",
    *(f"f{number}" for number in range(1, 13)),
)

_RID = {"rid": Field(_number(1, 2**31 - 1))}
_SOURCE = {"src": Field(_text(1, 300))}
_VIEW = {"view": Field(_U32)}
_AREA = {"w": Field(_PIXELS), "h": Field(_PIXELS)}
_FILE = {"file": Field(_HEX16)}
_PLACE = {"g": Field(_U16), "s": Field(_U32), "x": Field(_I32), "y": Field(_I32)}

_FIELDS: dict[str, dict[str, Field]] = {
    "hello": {
        "proto": Field(_VERSION),
        "proto_min": Field(_VERSION),
        "app": Field(_COUNT),
        "phone": Field(_HEX16),
        "ch": Field(_one(*_FROM_PHONE)),
        "nonce": Field(_HEX32),
        "view": Field(_U32, ("ch", "video")),
        "file": Field(_HEX16, ("ch", "file")),
        "endpoint": Field(_HEX64, ("ch", "pair")),
        "model": Field(_text(0, 60), ("ch", "pair")),
        "code_proof": Field(_HEX64, ("ch", "pair")),
    },
    "auth": {"proof": Field(_pattern("([0-9a-f]{64})?"))},
    "bye": {"reason": Field(_one("user", "background", "sleep", "shutdown", "replaced", "cut", "unpaired"))},
    "ping": {
        "n": Field(_COUNT),
        "at": Field(_U32, optional=True), "heard": Field(_U32, optional=True),
    },
    "surface": {"name": Field(_one("pad", "pc", "devret", "view", "none"))},
    "press": {"b": Field(_one("left", "right", "middle")), "down": Field(_flag), **_PLACE},
    "end": {**_PLACE, "mode": Field(_number(0, 3))},
    "swipe": {"fingers": Field(_number(3, 4)), "dir": Field(_one("up", "down", "left", "right"))},
    "switcher": {
        "phase": Field(_one("start", "step", "end", "cancel")),
        "n": Field(_one(-1, 1), ("phase", "step")),
    },
    "launcher": {},
    "key": {
        "key": Field(_one(*KEY_NAMES, *_LETTERS)),
        "mods": Field(_list(_one("ctrl", "alt", "shift", "win"), 0, 4)),
    },
    "text": {"n": Field(_COUNT), "del": Field(_number(0, 500)), "ins": Field(_text(0, 1_000))},
    "volume": {
        **_SOURCE, "level": Field(_number(0, 100)), "final": Field(_flag), "n": Field(_COUNT),
    },
    "seek": {**_RID, **_SOURCE, "to": Field(_SIZE)},
    "media": {
        **_RID, **_SOURCE,
        "act": Field(_one("toggle", "jump", "route", "prev", "next")),
        "by": Field(_one(-10_000, 10_000), ("act", "jump")),
        "to": Field(_one("pc", "phone", "both"), ("act", "route")),
    },
    "arrows": {**_RID, **_SOURCE, "n": Field(_number(-12, 12))},
    "win.list": {"thumbs": Field(_flag), "w": Field(_number(120, 480))},
    "win.close": {**_RID, "id": Field(_WINDOW)},
    "view.open": {
        **_RID, **_AREA,
        "kind": Field(_one("window", "screen", "lens")),
        "id": Field(_WINDOW, ("kind", "window")),
        "density": Field(_number(1, 2_000)),
        "mobile": Field(_flag),
        "codecs": Field(_list(_text(1, 16), 1, 8)),
    },
    "view.resize": {**_VIEW, **_AREA},
    "view.set": {**_VIEW, "mobile": Field(_flag), "input": Field(_one("mouse", "touch"))},
    "view.close": _VIEW,
    "view.key": _VIEW,
    "strip": {"act": Field(_one(
        "next", "prev", "tab_next", "tab_prev", "tab_new", "tab_close", "back", "home", "recents",
    ))},
    "devret.list": {},
    "devret.move": {**_RID, "id": Field(_text(1, 100)), "to": Field(_one("phone", "pc"))},
    "go": _RID,
    "power": {**_RID, "act": Field(_one("lock", "sleep", "cancel"))},
    "opendex.start": _RID,
    "opendex.repair": _RID,
    "file.offer": {
        **_FILE,
        "name": Field(_text(1, 200)),
        "size": Field(_SIZE),
        "mime": Field(_text(0, 100)),
        "kind": Field(_one("file", "text", "link")),
        "pick": Field(_HEX16, optional=True),
    },
    "file.cancel": _FILE,
    "file.show": {**_RID, **_FILE},
    "pick.done": {"pick": Field(_HEX16), "files": Field(_list(_HEX16, 0, 100))},
    # `own`: the pad or a live picture is in front, so three fingers are its own and not the phone's shortcut.
    # `own`: a touchpad is in front, so three fingers are its own and not a shortcut of the phone.
    "prefs": {"feel": Field(_flag), "own": Field(_flag, optional=True)},
    "update.ask": _RID,
}

# On the channel `host`: what OpenDeX's backend may ask this process.
_PHONE = {"phone": Field(_HEX16)}
_ASKED: dict[str, dict[str, Field]] = {
    "status": _RID,
    "watch": _RID,
    "pair.begin": {**_RID, "android_id": Field(_text(1, 64)), "name": Field(_text(0, 60))},
    "pair.finish": {
        **_RID, **_PHONE,
        "android_id": Field(_text(1, 64)),
        "endpoint": Field(_pattern("([0-9a-f]{64})?")),
        "model": Field(_text(0, 60)),
        "control": Field(_flag),
    },
    "pair.qr": _RID,
    "pair.qr_answer": {
        **_RID, "accept": Field(_flag),
        "number": Field(_pattern(r"[0-9]{4}"), when=("accept", True)),
    },
    "unpair": {**_RID, **_PHONE},
    "permission": {**_RID, **_PHONE, "on": Field(_flag)},
    "known": {**_RID, **_PHONE, "android_id": Field(_text(1, 64))},
    "cut": {**_RID, **_PHONE, "reason": Field(_one("cut", "replaced"))},
    "near": {
        **_RID, "android_id": Field(_text(1, 64)),
        "addrs": Field(_list(_pattern(r"\d{1,3}(\.\d{1,3}){3}"), 0, 8)),
    },
    "want": {
        **_RID, "android_id": Field(_text(1, 64)), "on": Field(_flag),
        "addrs": Field(_list(_pattern(r"\d{1,3}(\.\d{1,3}){3}"), 0, 8)),
    },
    "tunnel": {
        **_RID, "android_id": Field(_text(1, 64), optional=True),
        "phone": Field(_pattern("[0-9a-f]{16}"), optional=True),    # one that has not been seen over adb yet
        "on": Field(_flag), "port": Field(_U16),
    },
    "pick": {
        **_RID,
        "android_id": Field(_text(1, 64)),
        "accept": Field(_one("image", "any")), "multiple": Field(_flag),
    },
}
HOST = "0" * 16         # `phone` in the backend's hello


def check(message: dict[str, Any], channel: str = "control") -> dict[str, Any] | None:
    """The message with only its known fields, or None for a name this version does not know. A
    field that is missing, of another type or outside its limit raises `bad_message`."""
    fields = (_ASKED if channel == "host" else _FIELDS).get(message["t"])
    if fields is None:
        return None
    clean = {"t": message["t"]}
    for name, field in fields.items():
        if field.when is not None and message.get(field.when[0]) != field.when[1]:
            continue
        if name not in message and field.optional:
            continue
        if not field.fits(message.get(name)):
            raise Problem("bad_message")
        clean[name] = message[name]
    # A letter without a modifier is typing, and typing travels as `text`.
    if clean["t"] == "key" and clean["key"] in _LETTERS and not clean["mods"]:
        raise Problem("bad_message")
    return clean


# --- proofs --------------------------------------------------------------------------------------

def nonce() -> str:
    return secrets.token_hex(16)


def proof(role: str, key: bytes, theirs: str, ours: str, port: int, channel: str) -> str:
    """What the side called `role` (`pc` or `phone`) answers: `theirs` is the other side's nonce,
    `ours` its own. The port defeats a program that relays the bytes from another port."""
    text = f"{role}|{theirs}|{ours}|{port}|{channel}"
    return hmac.new(key, text.encode(), hashlib.sha256).hexdigest()


def verify(
    given: str, role: str, key: bytes, theirs: str, ours: str, port: int, channel: str
) -> bool:
    expected = proof(role, key, theirs, ours, port, channel)
    return hmac.compare_digest(given.encode(), expected.encode())
