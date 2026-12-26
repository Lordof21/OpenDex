"""Calls the paired phones that are not connected. That does two things.

It opens the way: Windows' firewall drops whoever calls unasked, and lets in what looks like an
answer. No rule and no administrator is needed, and only that one address and port gets through.

And it wakes the app, which waits in the background without asking for anything itself. There are
two calls. `wanted`: OpenDeX is running without its phone, or this PC has just started; the app comes.
The other only says that this PC is here: an app on the phone's screen comes, and one in the background
only if it has not been here since it joined the network. So who closes OpenDeX beside the phone is
not disturbed by it again.
"""
from __future__ import annotations

import asyncio
import contextlib
import ctypes
import ipaddress
import logging
import socket
import struct
import sys
import time
from typing import TYPE_CHECKING, NamedTuple

import psutil  # type: ignore[import-untyped]

from . import posix, protocol

if TYPE_CHECKING:
    from .app import Remote
    from .line_iroh import IrohLine
    from .store import Phone

log = logging.getLogger(__name__)

KNOCK_S = 2.0               # a phone tries a line for 3 seconds
QUICK_S = 60.0              # so long at that pace, after something has changed
WANTED_EVERY_S = 10.0
HERE_EVERY_S = 15.0
ANSWERED_EVERY_S = 60.0     # the phone is there and does not want to come: its radio may sleep


def in_reach(addresses: tuple[str, ...]) -> tuple[str, ...]:
    """Those in a network that this PC is in as well: mobile data has an address too."""
    nets = []
    for cards in psutil.net_if_addrs().values():
        for card in cards:
            if card.family == socket.AF_INET and card.netmask:
                nets.append(ipaddress.IPv4Interface(f"{card.address}/{card.netmask}").network)
    found = []
    for text in addresses:
        try:
            address = ipaddress.IPv4Address(text)
        except ValueError:
            continue
        if not address.is_loopback and any(address in net for net in nets):
            found.append(text)
    return tuple(found)


def gateway() -> tuple[str, ...]:
    """Whoever leads this PC to the internet: a phone, when the PC is on its hotspot."""
    if sys.platform != "win32":
        return posix.gateway()
    row = (ctypes.c_uint32 * 14)()                  # MIB_IPFORWARDROW; the fourth is the next hop
    target = struct.unpack("=I", socket.inet_aton("192.0.2.1"))[0]
    if ctypes.WinDLL("iphlpapi").GetBestRoute(target, 0, ctypes.byref(row)) != 0:
        return ()
    return (socket.inet_ntoa(struct.pack("=I", row[3])),)


class Call(NamedTuple):
    key: str                    # of the pace: the phone's number, or empty for whoever reads the QR code
    endpoint: str
    places: tuple[str, ...]
    wanted: bool
    pace: float


class Knocker:
    """While a QR code is shown, whoever reads it is not known yet: then every place is tried."""

    def __init__(self, remote: Remote, line: IrohLine) -> None:
        self._remote = remote
        self._line = line
        self._near: dict[str, tuple[str, ...]] = {}     # by ANDROID_ID; what adb sees now
        self._wanted: dict[str, tuple[str, ...]] = {}   # by ANDROID_ID; whom OpenDeX waits for, and where it was
        self._quick: dict[str, float] = {}              # by the phone's number, until when
        self._started = float("-inf")
        self._due: dict[str, float] = {}
        self._answered: set[str] = set()
        self._news = asyncio.Event()
        self._task: asyncio.Task[None] | None = None

    # --- what changes ---

    def tell(self, android_id: str, addresses: tuple[str, ...]) -> None:
        """Where adb sees this phone. It is remembered for the time when nobody sees it."""
        if addresses:
            self._near[android_id] = addresses
        else:
            self._near.pop(android_id, None)
        self.begin()

    def want(self, android_id: str, on: bool, addresses: tuple[str, ...] = ()) -> None:
        if not on:
            self._wanted.pop(android_id, None)
            return
        is_new = android_id not in self._wanted
        self._wanted[android_id] = addresses
        if is_new:
            for phone in self._remote.store.all():
                if phone.android_id == android_id:
                    self.hurry(phone)
        self.begin()

    def hurry(self, phone: Phone) -> None:
        """It has just gone, or is wanted from now on."""
        self._quick[phone.id] = time.monotonic() + QUICK_S
        self._due.pop(phone.id, None)
        self._answered.discard(phone.id)
        self.begin()

    def start(self) -> None:
        """This PC has just started, woken up or joined a network: each phone is called to it once."""
        self._started = time.monotonic()
        self._due.clear()
        self._answered.clear()
        self.begin()

    def begin(self) -> None:
        """Also when a QR code has been opened. It ends by itself when there is nobody to call."""
        self._news.set()
        if self._task is None and self._calls():
            self._task = asyncio.create_task(self._run(), name="knock")

    def stop(self) -> None:
        self._near.clear()
        self._wanted.clear()
        if self._task is not None:
            self._task.cancel()
            self._task = None

    # --- whom, where and how often ---

    def _calls(self) -> list[Call]:
        now = time.monotonic()
        if self._remote.asleep:
            return []
        anywhere = tuple(dict.fromkeys(place for known in self._near.values() for place in known))
        calls = [
            self._call(phone, anywhere, now) for phone in self._remote.store.all()
            if phone.endpoint and (not self._remote.is_connected(phone) or self._remote.tunnel.misses(phone))
        ]
        if self._remote.qr.is_open:
            # The name on the door does not matter to the firewall; ours is a valid one.
            calls.append(Call("", self._line.stranger, anywhere, False, KNOCK_S))
        return calls

    def _call(self, phone: Phone, anywhere: tuple[str, ...], now: float) -> Call:
        has_begun = now - self._started < QUICK_S
        wanted = not self._remote.tunnel.is_here(phone) and (
            has_begun or phone.android_id in self._wanted or self._remote.tunnel.misses(phone))
        # One that came by QR code has never told which of adb's phones it is.
        near = self._near.get(phone.android_id, ()) if phone.android_id else anywhere
        places = tuple(dict.fromkeys(near + phone.places + self._wanted.get(phone.android_id, ())))
        if has_begun or now < self._quick.get(phone.id, 0.0):
            pace = KNOCK_S
        elif wanted:
            pace = WANTED_EVERY_S
        else:
            pace = ANSWERED_EVERY_S if phone.id in self._answered else HERE_EVERY_S
        return Call(phone.id, phone.endpoint, places, wanted, pace)

    async def _run(self) -> None:
        try:
            while calls := self._calls():
                self._news.clear()
                now = time.monotonic()
                due = [call for call in calls if self._due.get(call.key, 0.0) <= now]
                for call in due:
                    self._due[call.key] = now + call.pace
                if due:
                    leading = await asyncio.to_thread(gateway)     # a phone's hotspot has another address every time
                    async with asyncio.TaskGroup() as group:
                        for call in due:
                            group.create_task(self._knock(call, leading))
                left = min(self._due.get(call.key, 0.0) for call in calls) - time.monotonic()
                with contextlib.suppress(TimeoutError):
                    async with asyncio.timeout(max(0.0, left)):
                        await self._news.wait()
        finally:
            if self._task is asyncio.current_task():
                self._task = None

    async def _knock(self, call: Call, leading: tuple[str, ...]) -> None:
        addresses = await asyncio.to_thread(in_reach, tuple(dict.fromkeys(call.places + leading)))
        if addresses and await self._line.knock(call.endpoint, [
            f"{address}:{port}" for address in addresses for port in protocol.PHONE_UDP_PORTS
        ], KNOCK_S, call.wanted):
            self._answered.add(call.key)
