"""Puts the parts of the remote control process together and keeps the list of connected phones."""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any

from . import __version__, protocol
from .announce import Neighbourhood
from .app_names import AppNames
from .arrival import Arrivals
from .backend_client import Backend, start_opendex
from .devret import Devret
from .feel import Feel
from .files import Files
from .knock import Knocker
from .line_iroh import IrohLine
from .line_tcp import Channel, TcpLine
from .live import Live
from .mobile_view import MobileView
from .pad_line import PadLine
from .phone_media import PhoneMedia
from .pointer import InputThread
from .power import Power
from .protocol import Problem
from .qr import QrPairing
from .session import Session
from .system import Ground
from .tray import Shown
from .tunnel import Tunnel
from .windows import Windows

if TYPE_CHECKING:
    from .desk import Desk
    from .feel import Sense
    from .files import Explorer
    from .mobile_view import Places
    from .power import Switch
    from .sources import Sources
    from .store import Phone, Store
    from .tray import Tray
    from .win_input import WinInput
    from .windows import Shell

log = logging.getLogger(__name__)

MOST_PHONES = 2
STOP_S = 2
LEAVE_S = 1.0                                  # for a window that has to go back to its place
FAREWELL_S = 0.2
HOST_FAREWELL_S = 0.8                          # OpenDeX has to reach the phone over adb first
BACKEND_BACK_S = 15.0                          # a restart of the backend is no end
NEWS_S = 2.0                                   # ten pictures are one notice, not ten


def bundled_version() -> int:
    """The version code of the phone app that OpenDeX would install, 0 without one. Its folder
    `vendor` lies beside ours when installed, and one level higher in the sources."""
    here = Path(__file__)
    for place in (here.parents[2], here.parents[1]):
        try:
            about = json.loads((place / "vendor" / "opendex-mobile.json").read_text("utf-8"))
            return int(about["version_code"])
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return 0


class Remote:
    def __init__(
        self, store: Store, win: WinInput, desk: Desk, tray: Tray, sources: Sources, switch: Switch,
        explorer: Explorer, shell: Shell, places: Places, sense: Sense,
        show_phone: Callable[[str, bool], None] = lambda _android_id, _is_here: None,
        ground: Ground | None = None,
    ) -> None:
        self.ground = ground = ground or Ground()
        self.store = store
        self.win = win
        self.desk = desk
        self.windows = Windows(shell)
        self.mobile = MobileView(places)
        self.sources = sources
        self.backend = Backend()
        names = AppNames(self.backend)
        self.devret = Devret(self.backend, names, self._devret_changed)
        sources.listen_to(PhoneMedia(self.backend, names, sources.phone_plays))
        self.input = InputThread(win)
        self.pad = PadLine(self.backend, desk)
        self.live = Live(win, self.input, desk, self.windows, self.mobile, ground=ground)
        self.tray = tray
        self.arrivals = Arrivals(show_phone)   # for the shell while OpenDeX is closed
        self.power = Power(switch, self._tell_power)
        self.feel = Feel(sense)
        self.files = Files(explorer, win.allowed, self._has_arrived)
        self._news: list[tuple[str, str]] = []           # what has arrived, until it is said
        self._saying: asyncio.TimerHandle | None = None
        self._cable = TcpLine(self)
        self._wireless = IrohLine(self)
        self.tunnel = Tunnel(self)
        self.knocker = Knocker(self, self._wireless)
        self._nearby = Neighbourhood(self._network_changed)
        self.qr = QrPairing(self)
        self._sessions: dict[str, Session] = {}
        self._backend_gone: asyncio.TimerHandle | None = None
        self._running: set[asyncio.Task[Any]] = set()
        self.watchers: set[Callable[[], None]] = set()
        # Nothing is left to do: the last phone was unpaired, or Windows wants the process closed.
        self.over = asyncio.Event()
        self.asleep = False                    # this PC goes to sleep, or is switched off
        self.bundled = bundled_version()       # an update of OpenDeX replaces this process too

    async def start(self) -> None:
        """Raises OSError when no port is free."""
        await self._cable.start()
        await self.mobile.recover()
        self.tray.start(self)
        self.input.start()
        await self._nearby.start()
        self.changed()
        if self.store.all():
            await self.open_wireless()
            self.knocker.start()

    async def open_wireless(self) -> None:
        """From the first pairing on: who does not use a phone gets no open port."""
        if await self._wireless.start():
            await self._nearby.announce(self._wireless.id, self._wireless.port)

    def _network_changed(self) -> None:
        self.knocker.start()
        task = asyncio.ensure_future(self._wireless.network_changed())
        self._running.add(task)
        task.add_done_callback(self._running.discard)

    async def stop(self) -> None:
        """A button that a phone holds is released whatever happens; the rest has two seconds."""
        self.asleep = True
        self.changed()
        self.arrivals.stop()
        self._cable.stop()
        self.backend_came()
        self.knocker.stop()
        self.tunnel.stop()
        self.power.stop()
        self.files.stop()
        self.feel.stop()
        for session in self._sessions.values():
            session.close("shutdown")
        with contextlib.suppress(TimeoutError):
            async with asyncio.timeout(LEAVE_S):
                await self.live.stop()
        if self._running:
            await asyncio.wait(self._running, timeout=STOP_S)
        with contextlib.suppress(TimeoutError):          # the next start makes up for it
            async with asyncio.timeout(LEAVE_S):
                await self.mobile.leave()
        self.mobile.stop()
        self.windows.stop()
        await self._cable.drop()
        await self._nearby.stop()
        await self._wireless.stop()
        await self.backend.stop()
        self.input.stop()
        self.tray.stop()

    # --- connections ---

    def is_connected(self, phone: Phone) -> bool:
        return phone.id in self._sessions

    def is_full(self, phone: Phone) -> bool:
        others = self._sessions.keys() - {phone.id}
        return len(others) >= MOST_PHONES

    async def serve(self, channel: Channel, phone: Phone, hello: dict[str, Any]) -> None:
        """A phone that comes twice has lost its first connection before we noticed."""
        if hello["ch"] == "file":
            await self._serve_file(channel, phone, hello["file"])
            return
        if hello["ch"] == "adb":
            await self.tunnel.serve(channel, phone)
            return
        if hello["ch"] == "video":
            await self._serve_video(channel, phone, hello["view"])
            return
        before = self._sessions.get(phone.id)
        if before is not None:
            before.close("replaced")
            self.files.drop(phone.id)          # it was coming over the old line
            await self.live.lose(phone.id)
        self.backend.watch()
        if not self._sessions:
            self.sources.start()
        session = self._sessions[phone.id] = Session(self, channel, phone, hello)
        task = asyncio.current_task()
        assert task is not None
        self._running.add(task)
        log.info("phone %s: connected", phone.model)
        self.changed()
        try:
            await session.run()
        finally:
            self._running.discard(task)
            if self._sessions.get(phone.id) is session:
                del self._sessions[phone.id]
                self.files.drop(phone.id)
                self.changed()
                self.knocker.hurry(phone)      # it may be looking for this PC already
                await self.live.lose(phone.id)
                if not self._sessions:
                    self.sources.stop()
                    await self.backend.rest()

    async def _serve_video(self, channel: Channel, phone: Phone, number: int) -> None:
        """The phone reaches out for the picture that it was told of."""
        task = asyncio.current_task()
        assert task is not None
        self._running.add(task)
        try:
            if phone.id in self._sessions:
                channel.tell("ready")
                await self.live.serve(phone.id, number, channel)
        except Problem as problem:             # nothing is ever said there
            log.info("the channel of a picture: %s", problem.code)
        finally:
            self._running.discard(task)
            channel.close()

    async def _serve_file(self, channel: Channel, phone: Phone, number: str) -> None:
        """Only for a file that this phone has offered and that nobody is sending yet."""
        task = asyncio.current_task()
        assert task is not None
        self._running.add(task)
        try:
            if phone.id not in self._sessions or not self.files.expects(phone.id, number):
                return
            channel.tell("ready")
            end = await self.files.receive(phone.id, channel)
            session = self._sessions.get(phone.id)
            if end is not None and session is not None:
                session.tell_file(number, end)
        finally:
            self._running.discard(task)
            channel.close()

    # --- what OpenDeX's backend may do ---

    def changed(self) -> None:
        """Something in `status` may be different now."""
        self.tray.show([
            Shown(phone.id, phone.name or phone.model, phone.control)
            for phone in self.store.all() if phone.id in self._sessions
        ])
        self.arrivals.look([(phone.android_id, phone.id in self._sessions) for phone in self.store.all()])
        for watcher in tuple(self.watchers):
            watcher()

    def status(self) -> dict[str, Any]:
        """No key in here."""
        phones = []
        for phone in self.store.all():
            session = self._sessions.get(phone.id)
            phones.append({
                "phone": phone.id, "android_id": phone.android_id, "name": phone.name,
                "model": phone.model, "control": phone.control, "connected": session is not None,
                "line": session.line if session else None, "app": session.app if session else None,
                "proto": session.proto if session else None,
                "moved": session is not None and session.has_moved,
                "tunnel": self.tunnel.port_of(phone), "tunnel_here": self.tunnel.is_here(phone),
            })
        return {
            "pc": self.store.pc, "version": __version__, "proto": protocol.PROTO,
            "proto_min": protocol.PROTO_MIN, "phones": phones, "pairing": self.qr.asked(),
            "asleep": self.asleep,
        }

    async def pair(self, phone: Phone) -> None:
        await self.store.add(phone)
        self._close_replaced()
        self.over.clear()
        self.changed()
        self.knocker.begin()

    async def recognize(self, phone: Phone, android_id: str) -> None:
        await self.store.recognize(phone, android_id)
        self._close_replaced()
        self.changed()
        self._devret_changed()                 # "another phone" was this one

    def _close_replaced(self) -> None:
        for old in self._sessions.keys() - {kept.id for kept in self.store.all()}:
            self._sessions[old].close("cut")   # the same phone, with an app that is gone

    async def unpair(self, phone: Phone) -> None:
        await self.store.remove(phone.id)
        self.tunnel.close(phone)
        self.cut(phone, "cut")
        self.changed()
        self.rest()

    def forgotten_by(self, phone: Phone) -> None:
        """The user has removed this PC in the app. Outlives the phone's connection, which ends with it."""
        work = asyncio.create_task(self.unpair(phone))
        self._running.add(work)
        work.add_done_callback(self._running.discard)

    def tell_tunnel(self, session: Session) -> None:
        """To a phone that has come: adb waits for it."""
        port = self.tunnel.missed_port(session.phone)
        if port is not None:
            session.tell_tunnel(port, self.about()["addrs"])

    def backend_came(self) -> None:
        if self._backend_gone is not None:
            self._backend_gone.cancel()
            self._backend_gone = None

    def backend_left(self) -> None:
        """It was closed or has crashed. adb's own server lives on and would keep the phone's line, and with it the phone's
        belief that OpenDeX is connected."""
        self.backend_came()
        self._backend_gone = asyncio.get_running_loop().call_later(BACKEND_BACK_S, self._close_tunnels)

    def _close_tunnels(self) -> None:
        self._backend_gone = None
        self.tunnel.backend_is_gone()

    def rest(self) -> None:
        """Without a phone, and without one that is being paired, there is nothing left to do."""
        if not self.store.all() and not self.qr.is_open and self.qr.asked() is None:
            self.over.set()

    async def set_control(self, phone: Phone, on: bool) -> None:
        await self.store.set_control(phone, on)
        self.changed()

    def cut(self, phone: Phone, reason: str) -> None:
        session = self._sessions.get(phone.id)
        if session is not None:
            session.close(reason)

    async def set_tunnel(
        self, android_id: str, on: bool, adb_port: int, *, number: str | None = None,
    ) -> dict[str, Any] | None:
        """A way for adb through the app. An app that is on the phone's screen hears of it here;
        otherwise the backend tells it over the adb connection that it still has. `number`: a phone that was
        paired by QR code, before adb has said which one it is."""
        phone = self.store.find(number) if number else next(
            (one for one in self.store.all() if android_id and one.android_id == android_id), None)
        if phone is None:
            raise Problem("unknown_phone")
        if not on:
            self.tunnel.close(phone)
            return None
        about = self.about()
        if not about["addrs"]:
            raise Problem("no_network")
        try:
            port = await self.tunnel.open(phone, adb_port)
        except OSError:
            raise Problem("busy") from None
        session = self._sessions.get(phone.id)
        if session is not None and not self.tunnel.is_here(phone):
            session.tell_tunnel(adb_port, about["addrs"])
        return {
            "port": port, "pc": self.store.pc, "addrs": about["addrs"],
            "told": session is not None, "here": self.tunnel.is_here(phone),
        }

    def pick(
        self, android_id: str, accept: str, multiple: bool, end: Callable[[list[Path]], None],
    ) -> tuple[str, bool]:
        """The number of the request, and whether the phone was told: one that is not connected has
        to be opened by whoever can (OpenDeX, over adb)."""
        phones = self.store.all()
        phone = next((phone for phone in phones if phone.android_id == android_id), None)
        if phone is None:
            raise Problem("unknown_phone")
        number = self.files.pick(phone.id, end)
        session = self._sessions.get(phone.id)
        if session is not None:
            session.ask_for_files(number, accept, multiple)
        return number, session is not None

    def open_opendex(self, *arguments: str) -> None:
        """Starts it, or brings the one that runs in front. Raises `opendex_off` where it is not
        installed."""
        self.input.post(self.win.lend_foreground)
        start_opendex(*arguments)

    # --- what this PC tells us (tray.py) ---

    async def choose(self, act: str | None, number: str) -> None:
        """A click in the icon's menu. The phone may be gone by now."""
        phone = self.store.find(number)
        try:
            if act == "open":
                self.open_opendex()
            elif act == "files":
                await self.files.show()
            elif phone and act == "cut":
                self.cut(phone, "cut")
            elif phone and act == "forbid":
                await self.set_control(phone, False)
        except Problem as problem:
            log.warning("%s from the icon's menu: %s", act, problem.code)

    def _has_arrived(self, kind: str, name: str) -> None:
        self._news.append((kind, name))
        if self._saying is not None:
            self._saying.cancel()
        self._saying = asyncio.get_running_loop().call_later(NEWS_S, self._say_news)

    def _say_news(self) -> None:
        names = [name for kind, name in self._news if kind == "file"]
        self._news.clear()
        self.tray.notify(names)

    async def fall_asleep(self) -> None:
        """The phone says so instead of searching for a PC that does not answer."""
        self.asleep = True
        self.changed()
        for session in self._sessions.values():
            session.close("sleep")
        await asyncio.sleep(HOST_FAREWELL_S if self.watchers else FAREWELL_S)

    def wake_up(self) -> None:
        self.asleep = False
        self.changed()
        self._network_changed()

    # --- what the phones are told ---

    async def take_along(self, phone: Phone) -> None:
        """Brings the app in front to the phone and locks this PC. Whoever walks away with the phone
        may be out of reach before it is done, so it goes on without the connection."""
        work = asyncio.create_task(self._take_along(phone))
        self._running.add(work)
        work.add_done_callback(self._running.discard)
        await asyncio.shield(work)

    async def _take_along(self, phone: Phone) -> None:
        await self.devret.go(phone.android_id)   # raises where the app has stayed
        await self.power.lock_now()

    def _devret_changed(self) -> None:
        for session in self._sessions.values():
            session.devret_changed()

    def _tell_power(self, act: str, left: int) -> None:
        """To all of them: any one may call it off."""
        for session in self._sessions.values():
            session.tell_power(act, left)

    def introduction(self, key: bytes) -> dict[str, Any]:
        """What a phone stores when it is paired. The only text that ever holds a key."""
        about = self.about()
        return {
            "pc": self.store.pc, "name": about["pc_name"], "link_key": key.hex(),
            "endpoint": about["endpoint"], "addrs": about["addrs"], **about["wol"],
        }

    def about(self) -> dict[str, Any]:
        network, port = self._nearby.network, self._wireless.port
        return {
            "limits": {
                "json": protocol.JSON_LIMIT, "image": protocol.IMAGE_LIMIT,
                "file": protocol.FILE_LIMIT,
            },
            "pc_name": self.store.name, "pc_version": __version__,
            "wol": {"mac": network.macs, "broadcast": network.broadcast},
            "endpoint": self._wireless.id if port else "",
            "addrs": [f"{address}:{port}" for address in network.addresses] if port else [],
        }

    def state(self) -> dict[str, Any]:
        """The fields of `state` that are the same for every phone."""
        is_open = self.win.allowed()
        return {
            "lock": "open" if is_open else self.desk.lock(),
            "front": "admin" if is_open and self.desk.front_is_higher() else "normal",
            "opendex": self.devret.state, "own_window": self.desk.over_opendex(),
            "scroll_natural": self.desk.scrolls_naturally(),
            "bundled": self.bundled, "can_sleep": self.power.can_sleep,
            "wired": self._nearby.network.wired,
            "os": self.ground.os, "can": list(self.ground.can), "needs": list(self.ground.needs()),
        }
