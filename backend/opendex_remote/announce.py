"""Where a phone finds this PC: its addresses in the local networks, the card that wakes it, and the
announcement in the network."""
from __future__ import annotations

import asyncio
import contextlib
import ctypes
import ipaddress
import logging
import socket
import sys
import threading
from collections.abc import Callable, Iterable, Iterator
from typing import NamedTuple

import psutil  # type: ignore[import-untyped]
from zeroconf import ServiceInfo
from zeroconf.asyncio import AsyncZeroconf

from . import posix, protocol

log = logging.getLogger(__name__)

MOST = 8
# Cards that only virtual machines have, by the maker's half of the address: Hyper-V, VirtualBox
# (two), VMware (three). A name could be translated or changed by the user, and a Hyper-V switch on
# the real card carries the real card's address. A VPN has no such address at all.
VIRTUAL = ("00:15:5d", "08:00:27", "0a:00:27", "00:05:69", "00:0c:29", "00:50:56")
ETHERNET = 6                # IF_TYPE_ETHERNET_CSMACD
SETTLE_S = 1.0              # Windows changes one address after the other


class Card(NamedTuple):
    mac: str
    address: ipaddress.IPv4Interface
    wired: bool


class Network(NamedTuple):
    """The card with the way to the internet comes first."""

    addresses: tuple[str, ...] = ()
    macs: tuple[str, ...] = ()              # of cables only: a sleeping PC does not hear its Wi-Fi
    broadcast: str = ""
    wired: bool = False


def describe(cards: Iterable[Card], main: str) -> Network:
    """`main` is the address that Windows would go to the internet with, or empty."""
    real = [card for card in cards if card.mac and not card.mac.startswith(VIRTUAL)]
    real.sort(key=lambda card: str(card.address.ip) != main)
    cables = [card for card in real if card.wired]
    return Network(
        tuple(str(card.address.ip) for card in real)[:MOST],
        tuple(dict.fromkeys(card.mac for card in cables))[:MOST],
        str(cables[0].address.network.broadcast_address) if cables else "",
        bool(real) and real[0].wired,
    )


def look() -> Network:
    stats = psutil.net_if_stats()
    main = _main_address()
    cards = []
    for name, addresses in psutil.net_if_addrs().items():
        if name not in stats or not stats[name].isup:
            continue
        macs = [one.address for one in addresses if one.family == psutil.AF_LINK]
        mac = macs[0].lower().replace("-", ":") if macs else ""
        cards += [
            Card(mac, ipaddress.IPv4Interface(f"{one.address}/{one.netmask}"), _is_wired(name))
            for one in addresses
            if one.family == socket.AF_INET and one.netmask
            and (one.address == main or not posix.is_virtual(name))     # a bridge may be the real way
            and not one.address.startswith(("127.", "169.254."))
        ]
    return describe(cards, main)


def _main_address() -> str:
    """Nothing is sent: connecting a UDP socket only picks the way."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe, contextlib.suppress(OSError):
        probe.connect(("192.0.2.1", 9))
        return str(probe.getsockname()[0])
    return ""


def _is_wired(name: str) -> bool:
    """The card's type stands in the upper 16 bits of its number in Windows."""
    if sys.platform != "win32":
        return posix.is_wired(name)
    luid = ctypes.c_uint64()
    windows = ctypes.WinDLL("iphlpapi")
    windows.ConvertInterfaceAliasToLuid(ctypes.c_wchar_p(name), ctypes.byref(luid))
    return luid.value >> 48 == ETHERNET


def _changes() -> Iterator[None]:
    if sys.platform != "win32":
        yield from posix.address_changes()
        return
    notify = ctypes.WinDLL("iphlpapi").NotifyAddrChange
    while notify(None, None) == 0:
        yield


class Neighbourhood:
    """Keeps `network` current and, once asked, announces the wireless line in it."""

    def __init__(self, changed: Callable[[], None]) -> None:
        self.network = Network()
        self._changed = changed
        self._loop = asyncio.get_running_loop()
        self._settling: asyncio.TimerHandle | None = None
        self._zeroconf: AsyncZeroconf | None = None
        self._line: tuple[str, int] | None = None
        self._announcing = asyncio.Lock()

    async def start(self) -> None:
        self.network = await asyncio.to_thread(look)
        threading.Thread(target=self._listen, name="network", daemon=True).start()

    def _listen(self) -> None:
        """Waits in the system for the next change of an address, for as long as the process lives."""
        with contextlib.suppress(RuntimeError, OSError):    # the loop is closed: the process is ending
            for _ in _changes():
                self._loop.call_soon_threadsafe(self._settle)

    def _settle(self) -> None:
        if self._settling is not None:
            self._settling.cancel()
        self._settling = self._loop.call_later(
            SETTLE_S, lambda: asyncio.ensure_future(self.refresh()))

    async def refresh(self) -> None:
        network = await asyncio.to_thread(look)
        if network == self.network:
            return
        self.network = network
        await self._announce()
        self._changed()

    async def announce(self, endpoint: str, port: int) -> None:
        """The PC's name is not told: a café's network would hear it too."""
        self._line = (endpoint[:16], port)
        await self._announce()

    async def stop(self) -> None:
        self._line = None
        await self._announce()

    async def _announce(self) -> None:
        async with self._announcing:
            if self._zeroconf is not None:
                await self._zeroconf.async_unregister_all_services()
                await self._zeroconf.async_close()
                self._zeroconf = None
            if self._line is None or not self.network.addresses:
                return
            short, port = self._line
            kind = protocol.SERVICE + ".local."
            info = ServiceInfo(
                kind, f"{short}.{kind}", port, properties={"id": short}, server=f"{short}.local.",
                parsed_addresses=list(self.network.addresses),
            )
            try:
                self._zeroconf = AsyncZeroconf(interfaces=list(self.network.addresses))
                await self._zeroconf.async_register_service(info)
            except OSError as error:           # the phone still knows the addresses it was told
                log.warning("not announced: %s", error.errno)
