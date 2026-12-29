"""A PC without Windows and a phone without Android, for the tests of the remote control process."""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import struct
from collections.abc import AsyncIterator, Callable, Sequence
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, Mock

import httpx
import iroh
import pytest

from opendex_remote import announce, knock, protocol, qr
from opendex_remote.announce import Network
from opendex_remote.app import Remote
from opendex_remote.app_names import AppNames
from opendex_remote.backend_client import Backend
from opendex_remote.capture import Frame, Opened, Source, Wish
from opendex_remote.cursor import PointerNow
from opendex_remote.desk import Caret
from opendex_remote.devret import Devret
from opendex_remote.line_iroh import IrohReader, IrohWriter
from opendex_remote.live import Live
from opendex_remote.mobile_view import DOWN, Around, Before
from opendex_remote.phone_media import PhoneMedia, PhoneSound
from opendex_remote.protocol import Problem, Rect
from opendex_remote.sources import Message, Messages
from opendex_remote.store import Phone, Store, new_phone
from opendex_remote.win_input import Contact, Monitor
from opendex_remote.windows import Glance, Window

HERE = Network(("127.0.0.1",), ("02:11:22:33:44:55",), "127.255.255.255", True)
LATIN = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
ONE_MONITOR = (Monitor(0, 0, 1920, 1080, 1.0),)


def stay_here(monkeypatch: pytest.MonkeyPatch) -> None:
    """Free ports, because tests run side by side, and nothing is announced in a real network."""
    monkeypatch.setattr(protocol, "TCP_PORTS", (0,))
    monkeypatch.setattr(protocol, "UDP_PORT", 0)
    monkeypatch.setattr(announce, "look", lambda: HERE)
    monkeypatch.setattr(knock, "gateway", lambda: ())
    monkeypatch.setattr(announce, "AsyncZeroconf", Mock(return_value=AsyncMock()))


def tcp_port(remote: Remote) -> int:
    return int(remote._cable._servers[0].sockets[0].getsockname()[1])


class FakeWin:
    """Remembers every event in order and moves a pointer of its own."""

    def __init__(self, monitors: tuple[Monitor, ...] = ONE_MONITOR) -> None:
        self.at = (960, 540)
        self.events: list[tuple[Any, ...]] = []
        self.is_open = True
        self.refused = 0
        self.touches: list[list[tuple[int, ...]]] = []
        self.takes_fingers = True
        self.strokes = {char: (ord(char.upper()), char.isupper()) for char in LATIN}
        self.method = False                    # an input method composes
        self.held = 0                          # how many more looks find Ctrl held at the PC
        self._monitors = monitors

    def allowed(self) -> bool:
        return self.is_open

    def cursor(self) -> tuple[int, int] | None:
        return self.at if self.is_open else None

    def monitors(self) -> list[Monitor]:
        return list(self._monitors)

    def move_to(self, x: int, y: int) -> bool:
        self.at = (x, y)
        self.events.append(("move", x, y))
        return True

    def move_by(self, dx: int, dy: int) -> bool:
        self.events.append(("by", dx, dy))
        return True

    def button(self, name: str, down: bool, at: tuple[int, int] | None) -> bool:
        self.events.append((name, down, at))
        return True

    def wheel(self, vertical: float, horizontal: float) -> bool:
        self.events.append(("wheel", vertical, horizontal))
        return True

    def keys(self, events: Any) -> bool:
        self.events.extend(("key", vk, down) for vk, down in events)
        return True

    def unicode(self, char: str) -> bool:
        self.events.append(("char", char))
        return True

    def stroke(self, char: str) -> tuple[int, bool] | None:
        return self.strokes.get(char)

    def composes(self) -> bool:
        return self.method

    def touch(self, contacts: Sequence[Contact]) -> bool:
        self.touches.append([tuple(contact) for contact in contacts])
        return self.is_open and self.takes_fingers

    def lend_foreground(self) -> None:
        self.events.append(("lend",))

    def modifiers_held(self) -> bool:
        self.held -= 1
        return self.held >= 0

    def release_owed(self) -> None:
        pass

    def raise_priority(self) -> None:
        pass


class FakeChain:
    """Capture and encoder: gives the frames that a test puts in."""

    def __init__(self, chains: FakeChains) -> None:
        self._chains = chains
        self.source: Source | None = None      # what it was opened for
        self.wish: Wish | None = None
        self.said: list[Any] = []
        self.is_open = False
        self._frames: asyncio.Queue[Frame | str] = asyncio.Queue()

    async def open(self, source: Source, wish: Wish, family: str = "") -> Opened:
        self.source, self.wish = source, wish
        if self._chains.refusal is not None:
            raise Problem(self._chains.refusal)
        assert not any(one.is_open for one in self._chains.all), "two encoders"
        self.is_open = True
        self.gives(is_key=True)
        width, height = source.rect[2] - source.rect[0], source.rect[3] - source.rect[1]
        return Opened("h264", width, height, b"header", family or "mf", self._chains.is_place)

    def gives(self, is_key: bool = False, data: bytes = b"picture") -> None:
        assert self.source is not None
        self._frames.put_nowait(Frame(7, is_key, self.source.rect, memoryview(data)))

    def ends(self, code: str) -> None:
        self._frames.put_nowait(code)

    async def frames(self) -> AsyncIterator[Frame]:
        while True:
            frame = await self._frames.get()
            if isinstance(frame, str):
                raise Problem(frame)
            yield frame

    def taken(self) -> None:
        self.said.append("taken")

    def ask_key(self) -> None:
        self.said.append("key")
        self.gives(is_key=True)

    def set_rate(self, bits: int) -> None:
        self.said.append(bits)

    async def close(self) -> None:
        self.is_open = False
        self.ends("view_failed")


class FakeChains:
    def __init__(self) -> None:
        self.all: list[FakeChain] = []
        self.refusal: str | None = None
        self.is_place = False

    async def start(self) -> Any:
        chain = FakeChain(self)
        self.all.append(chain)
        return chain

    @property
    def opened(self) -> list[FakeChain]:
        return [chain for chain in self.all if chain.source is not None]

    @property
    def encoders(self) -> int:
        return sum(chain.is_open for chain in self.all)


class FakeDesk:
    def __init__(self) -> None:
        self.locked_by = "locked"
        self.higher = self.over = self.looks = False
        self.natural = True
        self.has_focus: Caret | None = Caret(False, False)
        self.pointer_now: PointerNow | None = None
        self.clicked_at: list[tuple[int, int] | None] = []
        self.chains = FakeChains()

    def lock(self) -> str:
        return self.locked_by

    def front_is_higher(self) -> bool:
        return self.higher

    def over_opendex(self) -> bool:
        return self.over

    def looks_around(self) -> bool:
        return self.looks

    def scrolls_naturally(self) -> bool:
        return self.natural

    async def caret(self, at: tuple[int, int] | None = None) -> Caret | None:
        self.clicked_at.append(at)
        return self.has_focus

    def pointer(self) -> PointerNow | None:
        return self.pointer_now


class FakeSources:
    def __init__(self) -> None:
        self.messages = Messages()
        self.runs = False
        self.wishes: list[tuple[str, int]] = []
        self.asked: list[tuple[Any, ...]] = []
        self.with_keys: set[str] = set()       # whose window is in front
        self.phone: PhoneSound | None = None

    def show(self, message: Message) -> None:
        self.messages = Messages(message, message)

    def start(self) -> None:
        self.runs = True

    def stop(self) -> None:
        self.runs = False

    def set_volume(self, source: str, level: int, _final: bool) -> None:
        self.wishes.append((source, level))

    def listen_to(self, phone_media: PhoneMedia) -> None:
        self.phone_media = phone_media

    def phone_plays(self, phone: PhoneSound) -> None:
        self.phone = phone

    def takes_keys(self, source: str) -> bool:
        return source in self.with_keys

    async def seek(self, source: str, to: int) -> None:
        self.asked.append(("seek", source, to))

    async def jump(self, source: str, by: int) -> None:
        self.asked.append(("jump", source, by))

    async def route(self, source: str, where: str) -> None:
        self.asked.append(("route", source, where))

    async def toggle(self, source: str) -> None:
        self.asked.append(("toggle", source))

    async def skip(self, source: str, way: int) -> None:
        self.asked.append(("skip", source, way))


class FakeSwitch:
    """The PC that is locked and sent to sleep."""

    def __init__(self) -> None:
        self.done: list[str] = []

    def can_sleep(self) -> bool:
        return True

    def lock(self) -> bool:
        self.done.append("lock")
        return True

    def sleep(self) -> bool:
        self.done.append("sleep")
        return True


class FakeExplorer:
    """Windows' own hands, and a folder for what has come."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.marked: list[str] = []
        self.shown: list[str] = []
        self.copied: list[str] = []
        self.opened: list[str] = []

    def downloads(self) -> Path:
        return self.folder

    def mark(self, file: Path) -> None:
        self.marked.append(file.name)

    def show(self, file: Path) -> None:
        self.shown.append(file.name)

    def copy(self, text: str) -> None:
        self.copied.append(text)

    def open(self, link: str) -> None:
        self.opened.append(link)


class FakeShell:
    """The windows of the PC, the one in front first."""

    def __init__(self, places: FakePlaces) -> None:
        self.places = places
        self.has_popup = False
        self.is_behind = False
        self.windows: list[Window] = []
        self.slides: Window | None = None
        self.black: set[int] = set()           # give no picture
        self.asked: list[tuple[Any, ...]] = []

    def all(self) -> list[Window]:
        self.asked.append(("all",))
        return list(self.windows)

    def glance(self, window: Window) -> Glance | None:
        rect = self.places.at.get(window.handle)
        if rect is None:
            return None
        return Glance(rect, rect == DOWN, self.has_popup, self.is_behind)

    def slide_show(self, window: Window) -> Window | None:
        return self.slides

    def still(self, window: Window | None, width: int) -> bytes | None:
        self.asked.append(("still", window and window.handle, width))
        return None if window and window.handle in self.black else b"still"

    def icon(self, window: Window) -> bytes | None:
        self.asked.append(("icon", window.handle))
        return b"icon"

    def close(self, window: Window) -> None:
        self.asked.append(("close", window.handle))


class FakePlaces:
    """Windows with a place on a monitor of 1920 x 1080 whose taskbar takes 48."""

    def __init__(self) -> None:
        self.at: dict[int, Rect] = {}
        self.least = (0, 0)                    # smaller than that no window gets
        self.moves: list[tuple[Any, ...]] = []
        self.scale = 1.0

    def around(self, _handle: int) -> Around:
        return Around((0, 0, 1920, 1032), self.scale)

    def seen(self, handle: int) -> Rect | None:
        return self.at.get(handle)

    def before(self, window: Window) -> Before:
        place = self.at[window.handle]
        return Before(window.handle, window.pid, 1, (-1, -1), (-1, -1), place, place)

    def bring(self, handle: int) -> None:
        self.moves.append(("bring", handle))

    def put(self, handle: int, to: Rect) -> None:
        wide, high = max(to[2] - to[0], self.least[0]), max(to[3] - to[1], self.least[1])
        self.at[handle] = (to[0], to[1], to[0] + wide, to[1] + high)
        self.moves.append(("put", handle, to))

    def back(self, before: Before, down: bool) -> None:
        self.at[before.handle] = DOWN if down else before.place
        self.moves.append(("back", before.handle))

    def is_there(self, handle: int, _pid: int) -> bool:
        return handle in self.at


class FakeSense:
    """Windows' events, sent by the test."""

    def __init__(self) -> None:
        self.asked: list[str] = []
        self.tell: Callable[[str], None] | None = None

    def start(self, tell: Callable[[str], None]) -> None:
        self.asked.append("start")
        self.tell = tell

    def hold(self, down: bool) -> None:
        self.asked.append("down" if down else "up")

    def stop(self) -> None:
        self.asked.append("stop")
        self.tell = None


class FakeTray:
    def __init__(self) -> None:
        self.shown: list[Any] = []
        self.news: list[list[str]] = []
        self.halos = 0

    def start(self, remote: Remote) -> None:
        self.remote = remote

    def show(self, phones: Any) -> None:
        self.shown = list(phones)

    def halo(self) -> None:
        self.halos += 1

    def notify(self, files: Any) -> None:
        self.news.append(list(files))

    def stop(self) -> None:
        self.shown = []


def closed(_request: httpx.Request) -> httpx.Response:
    """OpenDeX's backend while OpenDeX is closed. The real one of this PC stays out of the tests."""
    raise httpx.ConnectError("nobody listens")


@asynccontextmanager
async def no_events(_token: str) -> AsyncIterator[AsyncIterator[str]]:
    raise ConnectionRefusedError
    yield


class Desktop:
    """OpenDeX's backend: it proves that it knows the token, answers and tells what happens."""

    def __init__(self, token: str) -> None:
        self.token = token
        self.asked: list[Any] = []             # (path, body) of what is to be changed
        self.answer = httpx.Response(200, json={})
        self.routes: dict[str, Any] = {}       # what a path answers to a question
        self._events: asyncio.Queue[str | None] = asyncio.Queue()

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/api/auth/challenge":
            text = "opendex-backend:" + request.url.params["nonce"]
            proof = hmac.new(self.token.encode(), text.encode(), hashlib.sha256).hexdigest()
            return httpx.Response(200, json={"proof": proof})
        if request.headers["authorization"] != f"Bearer {self.token}":
            return httpx.Response(401, json={"detail": "…"})
        if request.method == "GET":
            found = self.routes.get(path.removeprefix("/api/v1"))
            if isinstance(found, bytes):
                return httpx.Response(200, content=found)
            return httpx.Response(404 if found is None else 200, json=found)
        self.asked.append((path, json.loads(request.content)))
        return self.answer

    def says(self, name: str, **about: Any) -> None:
        self._events.put_nowait(json.dumps({"type": name, "payload": about}))

    def closes(self) -> None:
        self._events.put_nowait(None)

    @asynccontextmanager
    async def events(self, token: str) -> AsyncIterator[AsyncIterator[str]]:
        assert token == self.token
        yield self._stream()

    async def _stream(self) -> AsyncIterator[str]:
        while (text := await self._events.get()) is not None:
            yield text


def make_remote(
    store: Store, win: FakeWin | None = None, switch: FakeSwitch | None = None,
) -> Remote:
    places = FakePlaces()
    remote = Remote(store, win or FakeWin(), FakeDesk(), FakeTray(), FakeSources(),
                    switch or FakeSwitch(), FakeExplorer(store._path.parent), FakeShell(places),
                    places, FakeSense())
    remote.live = Live(remote.win, remote.input, remote.desk, remote.windows, remote.mobile,
                       remote.desk.chains.start)
    remote.mobile._path = store._path.with_name("view.json")
    use_backend(remote, Backend(httpx.MockTransport(closed), no_events))
    return remote


def use_backend(remote: Remote, backend: Backend) -> None:
    remote.backend = backend
    names = AppNames(backend)
    remote.devret = Devret(backend, names, remote._devret_changed)
    remote.sources.listen_to(PhoneMedia(backend, names, remote.sources.phone_plays))


class PhoneEnd:
    """The phone's end of one connection."""

    def __init__(self, port: int, phone: str, key: bytes, proven_port: int | None = None) -> None:
        self.port = port
        self.phone = phone
        self.key = key
        self.proven_port = proven_port or port    # another one than `port` for a relayed line
        self.reader: asyncio.StreamReader
        self.writer: asyncio.StreamWriter

    async def dial(self) -> PhoneEnd:
        self.reader, self.writer = await asyncio.open_connection("127.0.0.1", self.port)
        return self

    async def connect(self, **changes: Any) -> dict[str, Any] | None:
        """The whole handshake; the PC's `ready` or `refused`, or None when it only hung up."""
        await self.dial()
        ours = protocol.nonce()
        hello = {
            "proto": 1, "proto_min": 1, "app": 1, "phone": self.phone, "ch": "control",
            "nonce": ours, **changes,
        }
        self.tell("hello", **hello)
        challenge = await self.hear()
        if challenge is None or challenge["t"] != "challenge":
            return challenge
        theirs = challenge["nonce"]
        place = (self.proven_port, hello["ch"])
        self.trusts = protocol.verify(challenge["proof"], "pc", self.key, ours, theirs, *place)
        self.tell("auth", proof=protocol.proof("phone", self.key, theirs, ours, *place))
        return await self.hear()

    def tell(self, name: str, /, **fields: Any) -> None:
        self.writer.write(protocol.encode_json({"t": name, **fields}))

    def motion(self, mode: int, gesture: int, seq: int, x: int, y: int, time: int = 0) -> None:
        body = struct.pack(">BBHIIii", mode, 0, gesture, seq, time, x, y)
        self.writer.write(protocol.encode(protocol.MOTION, body))

    def touch(self, view: int, frame: int, *fingers: tuple[int, int, int, int]) -> None:
        """Each finger: number, phase and place."""
        body = struct.pack(">IIBx", view, frame, len(fingers))
        body += b"".join(struct.pack(">BBHH", *finger) for finger in fingers)
        self.writer.write(protocol.encode(protocol.TOUCH, body))

    async def hear(self) -> dict[str, Any] | None:
        """The next JSON message, or None once the PC has hung up."""
        try:
            async with asyncio.timeout(5):
                kind, size = struct.unpack(">BI", await self.reader.readexactly(5))
                body = await self.reader.readexactly(size)
        except (asyncio.IncompleteReadError, ConnectionError):
            return None
        if kind == protocol.CURSOR:
            return {"t": "cursor", "body": struct.unpack(">IHHBB", body)}
        if kind in (protocol.VIDEO_CONFIG, protocol.VIDEO_FRAME):
            return {"t": "video", "kind": kind, "body": body}
        if kind == protocol.IMAGE:
            name = body[1 : 1 + body[0]].decode()
            return {"t": "image", "slot": name, "data": body[2 + body[0] :]}
        assert kind == protocol.JSON
        return protocol.decode_json(body)

    async def hears(self, name: str) -> dict[str, Any]:
        while message := await self.hear():
            if message["t"] == name:
                return message
        raise AssertionError(f"the PC hung up before {name}")

    async def state(self, **fields: Any) -> dict[str, Any]:
        """The first `state` that says so: others may still be on the way."""
        while True:
            state = await self.hears("state")
            if fields.items() <= state.items():
                return state

    async def rest(self) -> list[str]:
        """The names of everything that comes until the PC has nothing more to say to this."""
        self.tell("ping", n=77)
        names = []
        while (message := await self.hear()) and message["t"] != "pong":
            names.append(message["t"])
        return names

    async def beside(self, kind: str, **more: Any) -> PhoneEnd:
        """Another channel of the same phone, ready."""
        other = PhoneEnd(self.port, self.phone, self.key, self.proven_port)
        assert (await other.connect(ch=kind, **more) or {})["t"] == "ready"
        return other

    async def is_dropped(self) -> bool:
        while await self.hear():
            pass
        return True


class WifiEnd(PhoneEnd):
    """The same phone on the wireless line. `secret` is its iroh identity."""

    def __init__(self, pc: str, port: int, phone: str, secret: bytes) -> None:
        super().__init__(port, phone, b"")
        self.id = endpoint_of(secret)
        self._pc = pc
        self._secret = secret
        self.connection: iroh.Connection

    def beside(self) -> WifiEnd:
        """Another channel of the same connection."""
        other = WifiEnd(self._pc, self.port, self.phone, self._secret)
        other.connection = self.connection
        return other

    async def dial(self) -> WifiEnd:
        if not hasattr(self, "connection"):
            self.connection = await self._reach()
        stream = await self.connection.open_bi()
        self.reader = IrohReader(stream.recv())
        self.writer = IrohWriter(stream.send(), self.reader)
        return self

    async def _reach(self) -> iroh.Connection:
        builder = iroh.EndpointBuilder()
        builder.apply_minimal()
        builder.relay_mode(iroh.RelayMode.disabled())
        builder.secret_key(self._secret)
        self.home = await builder.bind()
        pc = iroh.EndpointId.from_bytes(bytes.fromhex(self._pc))
        there = iroh.EndpointAddr(pc, None, [f"127.0.0.1:{self.port}"])
        return await self.home.connect(there, protocol.ALPN.encode())

    async def connect(self, **changes: Any) -> dict[str, Any] | None:
        await self.dial()
        self.tell("hello", **{
            "proto": 1, "proto_min": 1, "app": 1, "phone": self.phone, "ch": "control",
            "nonce": protocol.nonce(), **changes,
        })
        challenge = await self.hear()
        if challenge is None or challenge["t"] != "challenge":
            return challenge
        assert challenge["proof"] == ""
        self.tell("auth", proof="")
        return await self.hear()

    def number(self, url: str) -> str:
        """The four digits that this phone shows for a QR code."""
        return qr.digits(self._code(url), self.id, self._pc)

    @staticmethod
    def _code(url: str) -> bytes:
        text = url.removeprefix("opendex://pair?d=")
        return bytes.fromhex(json.loads(base64.urlsafe_b64decode(text + "=="))["code"])

    async def pair(self, url: str, **changes: Any) -> dict[str, Any] | None:
        """What a phone does with a QR code, and the PC's answer."""
        code = self._code(url)
        return await self.connect(**{
            "ch": "pair", "endpoint": self.id, "model": "Phone X",
            "code_proof": qr.proof(code, self.id, self._pc), **changes,
        })

    def wave(self, kind: int, body: bytes) -> None:
        self.connection.send_datagram(bytes([kind]) + body)


def endpoint_of(secret: bytes) -> str:
    return iroh.SecretKey.from_bytes(secret).public().to_bytes().hex()


class Pc:
    """The whole process on a port of its own."""

    def __init__(self, path: Path) -> None:
        self.win = FakeWin()
        self.store = Store(path / "pairs.json")
        self.start_over()
        self.port = 0

    def start_over(self) -> None:
        self.switch = FakeSwitch()
        self.remote = make_remote(self.store, self.win, self.switch)
        self.desk: Any = self.remote.desk
        self.tray: Any = self.remote.tray
        self.sources: Any = self.remote.sources
        self.explorer: Any = self.remote.files._explorer
        self.shell: Any = self.remote.windows._shell
        self.places: Any = self.remote.mobile._places
        self.sense: Any = self.remote.feel._sense

    async def pair(self, number: str) -> Phone:
        phone = new_phone(number, "phone", "model")
        await self.store.add(phone)
        return phone

    def phone(self, phone: Phone, **changes: Any) -> PhoneEnd:
        return PhoneEnd(self.port, phone.id, changes.pop("key", phone.key), **changes)

    async def wifi(self, number: str = "1" * 16, secret: bytes = b"\1" * 32) -> WifiEnd:
        """A paired phone that comes over the wireless line."""
        phone = new_phone(number, "phone", "model")
        phone.endpoint = endpoint_of(secret)
        await self.store.add(phone)
        return await self.stranger(phone.id, secret)

    async def stranger(self, phone: str, secret: bytes) -> WifiEnd:
        await self.remote.open_wireless()
        about = self.remote.about()
        return WifiEnd(about["endpoint"], int(about["addrs"][0].partition(":")[2]), phone, secret)

    async def until(self, true: Callable[[], bool]) -> None:
        async with asyncio.timeout(5):
            while not true():
                await asyncio.sleep(0.005)
