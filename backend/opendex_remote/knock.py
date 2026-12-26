"""Opens the way for a phone that comes over the network. Windows' firewall drops whoever calls
unasked, and lets in what looks like an answer: so this PC says something to the phone first.
No rule and no administrator is needed, and only that one address and port gets through."""
from __future__ import annotations

import asyncio
import ctypes
import ipaddress
import logging
import socket
import struct
import sys
from typing import TYPE_CHECKING

import psutil  # type: ignore[import-untyped]

from . import posix, protocol

if TYPE_CHECKING:
    from .app import Remote
    from .line_iroh import IrohLine

log = logging.getLogger(__name__)

KNOCK_S = 2.0               # a phone tries a line for 3 seconds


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


class Knocker:
    """Knows where the phones are as long as OpenDeX sees them, and rests while they are connected.
    While a QR code is shown, whoever reads it is not known yet: then every place is tried."""

    def __init__(self, remote: Remote, line: IrohLine) -> None:
        self._remote = remote
        self._line = line
        self._near: dict[str, tuple[str, ...]] = {}     # by ANDROID_ID
        self._task: asyncio.Task[None] | None = None

    def tell(self, android_id: str, addresses: tuple[str, ...]) -> None:
        if addresses:
            self._near[android_id] = addresses
        elif not self._misses_adb(android_id):  # adb is gone because the tunnel is: keep looking there
            self._near.pop(android_id, None)
        self.begin()

    def _misses_adb(self, android_id: str) -> bool:
        return any(phone.android_id == android_id and self._remote.tunnel.misses(phone)
                   for phone in self._remote.store.all())

    def begin(self) -> None:
        """Also when a QR code has been opened. It ends by itself when there is nowhere to knock."""
        if self._is_needed() and self._task is None:
            self._task = asyncio.create_task(self._run(), name="knock")

    def _is_needed(self) -> bool:
        return bool(self._near) or self._remote.qr.is_open

    def stop(self) -> None:
        self._near.clear()
        if self._task is not None:
            self._task.cancel()
            self._task = None

    def _doors(self) -> list[tuple[str, tuple[str, ...]]]:
        anywhere = tuple(dict.fromkeys(place for known in self._near.values() for place in known))
        doors = []
        for phone in self._remote.store.all():
            # One that came by QR code has never told which of adb's phones it is.
            known = self._near.get(phone.android_id, ()) if phone.android_id else anywhere
            is_wanted = not self._remote.is_connected(phone) or self._remote.tunnel.misses(phone)
            if phone.endpoint and known and is_wanted:
                doors.append((phone.endpoint, known))
        if self._remote.qr.is_open:
            # The name on the door does not matter to the firewall; ours is a valid one.
            doors.append((self._line.stranger, tuple(dict.fromkeys(anywhere + gateway()))))
        return doors

    async def _run(self) -> None:
        while self._is_needed():
            async with asyncio.TaskGroup() as group:
                group.create_task(asyncio.sleep(KNOCK_S))
                for endpoint, known in self._doors():
                    group.create_task(self._knock(endpoint, known))
        self._task = None

    async def _knock(self, endpoint: str, known: tuple[str, ...]) -> None:
        addresses = await asyncio.to_thread(in_reach, known)
        if addresses:
            await self._line.knock(endpoint, [
                f"{address}:{port}" for address in addresses for port in protocol.PHONE_UDP_PORTS
            ], KNOCK_S)
