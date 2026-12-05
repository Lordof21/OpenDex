"""Is the network this PC is on a place where the `adb tcpip 5555` mode is a bad idea?

`adb tcpip` opens the phone's debugging port for EVERY host on the network: no pairing code, no password. The phone's
"Allow USB debugging?" prompt is the only gate left, and one careless tap on it hands the phone over. On the user's own
hotspot with nobody else on it that is fine; in a café, a school or an office it is not. This module looks at the network
the way a careful person would — who hosts it, who else is on it, does Windows or the radio call it public — and gives
the interface a verdict (``safe`` / ``caution`` / ``danger``) plus the REASONS as codes (the UI words them: the backend
never sends copy, see docs/CEVIRI_MEMORY.md).

What it touches: `route print` (subnets + gateway), one 1-byte UDP datagram to each host of the local /24 (so the OS
resolves them and `arp -a` lists who answers — no port scan, nothing is read from them), `arp -a`, `netsh wlan show
interfaces` and `Get-NetConnectionProfile`. Nothing about the other devices is kept: only a COUNT leaves this module,
plus a hashed fingerprint of the network for the "this is my own network, stop asking" memory.
"""
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import ipaddress
import logging
import re
import socket
import sys
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Literal, Sequence

from pydantic import BaseModel, Field

log = logging.getLogger(__name__)

Level = Literal["safe", "caution", "danger"]
Host = Literal["phone", "pc", "router", "unknown"]

# The address Windows gives itself when it hosts a Mobile Hotspot / Internet Connection Sharing network.
PC_HOTSPOT_IP = "192.168.137.1"
# Other devices on the network at which it counts as crowded (a home has a handful, a café or a school dozens).
CROWDED_AT = 12
# Seconds the UDP "pokes" are given to make the OS resolve its neighbours before `arp -a` is read.
SETTLE_S = 0.7

# Reason codes the UI turns into sentences.
OWN_HOTSPOT = "own_hotspot"
NOBODY_ELSE = "nobody_else"
OTHERS_PRESENT = "others_present"
SHARED_ROUTER = "shared_router"
PUBLIC_PROFILE = "public_profile"
OPEN_WIFI = "open_wifi"
CROWDED = "crowded"
UNMEASURED = "unmeasured"


class NetworkAssessment(BaseModel):
    level: Level
    host: Host = "unknown"
    ssid: str | None = None
    # Other devices seen on the network (not this PC, the phone or the router). None: could not be measured.
    others: int | None = None
    reasons: list[str] = Field(default_factory=list)
    # Android 11+ has the pairing-code mode; None: the phone's version is not known.
    pairing_supported: bool | None = None
    # A hash of the network's identity; the UI's "this is my own network" memory is keyed by it. None: not known.
    fingerprint: str | None = None


@dataclass(frozen=True)
class Iface:
    ip: str
    network: ipaddress.IPv4Network
    gateway: str | None
    metric: int


# ---------------------------------------------------------------- parsing (pure)

_ROW = re.compile(r"^\s*(\d+\.\d+\.\d+\.\d+)\s+(\d+\.\d+\.\d+\.\d+)\s+(\S+)\s+(\d+\.\d+\.\d+\.\d+)\s+(\d+)\s*$", re.M)
_ARP_SECTION = re.compile(r"(\d+\.\d+\.\d+\.\d+)\s+---")
_ARP_ROW = re.compile(r"^\s*(\d+\.\d+\.\d+\.\d+)\s+([0-9a-fA-F]{2}(?:-[0-9a-fA-F]{2}){5})\s+\S+", re.M)
_IPV4 = re.compile(r"^\d+\.\d+\.\d+\.\d+$")


def parse_route_table(text: str) -> list[Iface]:
    """The local interfaces out of `route print -4`: each one's own address, its subnet and (if any) default gateway.
    Numeric columns only, so it reads the same on every Windows language ("On-link" is just a non-address word)."""
    gateways: dict[str, tuple[str, int]] = {}
    networks: dict[str, ipaddress.IPv4Network] = {}
    for dest, mask, gateway, ifc, metric in _ROW.findall(text or ""):
        if ifc.startswith(("127.", "169.254.", "0.")):
            continue
        if dest == "0.0.0.0" and mask == "0.0.0.0":
            if _IPV4.match(gateway) and (ifc not in gateways or int(metric) < gateways[ifc][1]):
                gateways[ifc] = (gateway, int(metric))
            continue
        if _IPV4.match(gateway) or dest == ifc or dest.startswith(("224.", "255.")) or mask in ("255.255.255.255", "240.0.0.0"):
            continue
        with contextlib.suppress(ValueError):
            network = ipaddress.IPv4Network(f"{dest}/{mask}", strict=False)
            if network.prefixlen <= 30 and ipaddress.IPv4Address(ifc) in network:
                networks[ifc] = network
    return [
        Iface(ip=ifc, network=network, gateway=gateways.get(ifc, (None, 0))[0], metric=gateways.get(ifc, (None, 1 << 30))[1])
        for ifc, network in networks.items()
    ]


def pick_interface(ifaces: Sequence[Iface], phone_ips: Sequence[str]) -> Iface | None:
    """The interface the phone is reachable on (its subnet holds one of the phone's addresses); with no phone address known,
    the one carrying the default route."""
    for phone in phone_ips:
        with contextlib.suppress(ValueError):
            address = ipaddress.IPv4Address(phone)
            for iface in ifaces:
                if address in iface.network:
                    return iface
    routed = [i for i in ifaces if i.gateway]
    return min(routed, key=lambda i: i.metric) if routed else None


def host_kind(iface: Iface | None, phone_ips: Sequence[str]) -> Host:
    """Who hosts this network: the phone (the PC joined the phone's hotspot — the gateway IS one of the phone's own
    addresses), this PC (Windows Mobile Hotspot, the phone joined it), or somebody else's router."""
    if iface is None or not phone_ips:
        return "unknown"   # without the phone's own addresses nobody can say whose network this is
    if iface.gateway and iface.gateway in phone_ips:
        return "phone"
    if iface.ip == PC_HOTSPOT_IP and any(_inside(iface.network, p) for p in phone_ips):
        return "pc"
    return "router" if iface.gateway else "unknown"


def _inside(network: ipaddress.IPv4Network, ip: str) -> bool:
    with contextlib.suppress(ValueError):
        return ipaddress.IPv4Address(ip) in network
    return False


def parse_arp(text: str, own_ip: str) -> dict[str, str]:
    """ip -> MAC the neighbour table lists on the interface `own_ip` (arp -a groups its rows by interface)."""
    section: str | None = None
    found: dict[str, str] = {}
    for line in (text or "").splitlines():
        header = _ARP_SECTION.search(line)
        if header:
            section = header.group(1)
            continue
        row = _ARP_ROW.match(line)
        if row and section == own_ip:
            found[row.group(1)] = row.group(2).lower().replace("-", ":")
    return found


def count_others(neighbours: dict[str, str], iface: Iface, phone_ips: Sequence[str]) -> int:
    """Other devices among the neighbours: not this PC, the router, the phone, a broadcast / multicast entry."""
    skip = {iface.ip, *(phone_ips or ())}
    if iface.gateway:
        skip.add(iface.gateway)
    count = 0
    for ip, mac in neighbours.items():
        if ip in skip or not _inside(iface.network, ip) or ip == str(iface.network.broadcast_address):
            continue
        first_octet = int(mac.split(":")[0], 16)
        if first_octet & 1 or mac == "00:00:00:00:00:00":   # multicast / broadcast MAC
            continue
        count += 1
    return count


def parse_netsh_wlan(text: str) -> tuple[str | None, str | None, bool | None]:
    """(ssid, bssid, open) of the connected Wi-Fi from `netsh wlan show interfaces`. `open` is True only for a network that says
    it is open (in the languages we know), False when a WPA/WEP/OWE mode is named, None when it cannot be told."""
    ssid = bssid = None
    values: list[str] = []
    for line in (text or "").splitlines():
        key, sep, value = line.partition(":")
        if not sep:
            continue
        key, value = key.strip(), value.strip()
        if key.upper() == "SSID" and ssid is None:
            ssid = value or None
        elif key.upper() == "BSSID" and bssid is None:
            bssid = value.lower() or None
        elif value:
            values.append(value)
    secured = any(re.search(r"\b(WPA\d?|WEP|OWE|802\.1X|Enhanced Open)\b", v, re.I) for v in values)
    opened = any(re.match(r"(open|açık|offen|ouvert|abiert|apert|aberta?|открыт|开放|開放)\b", v, re.I) for v in values)
    return ssid, bssid, False if secured else (True if opened else None)


# ---------------------------------------------------------------- the verdict (pure)


def classify(
    host: Host, others: int | None, *, public_profile: bool = False, open_wifi: bool = False,
    pairing_supported: bool | None = None, ssid: str | None = None, fingerprint: str | None = None,
) -> NetworkAssessment:
    own = host in ("phone", "pc")
    reasons: list[str] = []
    if own:
        reasons.append(OWN_HOTSPOT)
    elif host == "router":
        reasons.append(SHARED_ROUTER)
    if others is None:
        reasons.append(UNMEASURED)
    else:
        reasons.append(NOBODY_ELSE if others == 0 else OTHERS_PRESENT)
        if others >= CROWDED_AT:
            reasons.append(CROWDED)
    if public_profile and not own:
        reasons.append(PUBLIC_PROFILE)
    if open_wifi:
        reasons.append(OPEN_WIFI)

    if own and others == 0 and not open_wifi:
        level: Level = "safe"
    elif not own and any(r in reasons for r in (PUBLIC_PROFILE, OPEN_WIFI, CROWDED)):
        level = "danger"
    else:
        level = "caution"
    return NetworkAssessment(
        level=level, host=host, ssid=ssid, others=others, reasons=reasons,
        pairing_supported=pairing_supported, fingerprint=fingerprint,
    )


def unmeasured(pairing_supported: bool | None = None) -> NetworkAssessment:
    """Nothing could be read (not Windows, a tool failed, time ran out): never "safe" by default — caution, said honestly."""
    return NetworkAssessment(level="caution", reasons=[UNMEASURED], pairing_supported=pairing_supported)


def fingerprint_of(ssid: str | None, iface: Iface | None, gateway_mac: str | None) -> str | None:
    if iface is None:
        return None
    raw = f"{ssid or ''}|{iface.gateway or str(iface.network)}|{gateway_mac or ''}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


# ---------------------------------------------------------------- the probes (the only part that touches the machine)


def _run_tool(args: list[str], timeout_s: float) -> str:
    import subprocess

    flags = 0x08000000 if sys.platform == "win32" else 0   # CREATE_NO_WINDOW: the sidecar has no console to flash
    out = subprocess.run(
        args, capture_output=True, stdin=subprocess.DEVNULL, timeout=timeout_s, creationflags=flags, check=False,
    ).stdout
    for codec in ("oem", "utf-8"):   # console tools answer in the OEM code page; PowerShell is told to use UTF-8
        with contextlib.suppress(LookupError, UnicodeDecodeError):
            return out.decode(codec)
    return out.decode("utf-8", "replace")


async def _exec(*args: str, timeout_s: float) -> str:
    """A fixed Windows tool (never adb) run off the event loop; a timeout raises and the caller degrades to `unmeasured`."""
    return await asyncio.to_thread(_run_tool, list(args), timeout_s)


async def _route_print() -> str:
    return await _exec("route", "print", "-4", timeout_s=4.0)


async def _arp() -> str:
    return await _exec("arp", "-a", timeout_s=4.0)


async def _netsh_wlan() -> str:
    return await _exec("netsh", "wlan", "show", "interfaces", timeout_s=4.0)


_PROFILES_SCRIPT = (
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8;"
    "ConvertTo-Json -Compress -InputObject @(Get-NetConnectionProfile -ErrorAction SilentlyContinue | "
    "ForEach-Object { [pscustomobject]@{ name=[string]$_.Name; category=[int]$_.NetworkCategory } })"
)


async def _profiles() -> str:
    return await _exec("powershell", "-NoProfile", "-NonInteractive", "-Command", _PROFILES_SCRIPT, timeout_s=5.0)


def poke_subnet(network: ipaddress.IPv4Network, own_ip: str) -> None:
    """One byte to the UDP discard port of every host of the subnet (a /24 at most), from `own_ip`'s interface: the OS has to
    ARP-resolve each of them, and `arp -a` then lists those that answer. Nothing is read back; nothing is scanned."""
    hosts = list(network.hosts())
    if len(hosts) > 254:
        hosts = list(ipaddress.IPv4Network(f"{own_ip}/24", strict=False).hosts())
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.setblocking(False)
        sock.bind((own_ip, 0))
        for host in hosts:
            with contextlib.suppress(OSError):
                sock.sendto(b"\0", (str(host), 9))
    finally:
        sock.close()


@dataclass
class Probes:
    route: Callable[[], Awaitable[str]] = _route_print
    arp: Callable[[], Awaitable[str]] = _arp
    netsh: Callable[[], Awaitable[str]] = _netsh_wlan
    profiles: Callable[[], Awaitable[str]] = _profiles
    poke: Callable[[ipaddress.IPv4Network, str], Any] = poke_subnet
    sleep: Callable[[float], Awaitable[Any]] = asyncio.sleep


def _profile_category(raw: str, ssid: str | None) -> int | None:
    """Windows' own label (0 Public · 1 Private · 2 Domain) of the profile that belongs to the connected Wi-Fi. Windows names a
    repeated network "<ssid> 2", "<ssid> 3" …"""
    if not ssid:
        return None
    import json

    with contextlib.suppress(ValueError):
        data = json.loads(raw or "[]")
        for item in data if isinstance(data, list) else [data]:
            name = str(item.get("name", ""))
            if name == ssid or re.fullmatch(re.escape(ssid) + r" \d+", name):
                return int(item.get("category"))
    return None


async def assess_network(
    phone_ips: Sequence[str], android_api: int | None = None, *, probes: Probes | None = None, timeout_s: float = 8.0,
) -> NetworkAssessment:
    """The verdict for the network the PC and the phone are on. Never raises: what cannot be read is an honest `unmeasured`."""
    pairing = None if android_api is None else android_api >= 30
    if probes is None and sys.platform != "win32":
        return unmeasured(pairing)
    try:
        return await asyncio.wait_for(_assess(list(phone_ips or ()), pairing, probes or Probes()), timeout=timeout_s)
    except Exception as exc:  # noqa: BLE001 — the interface shows "could not look" instead of an error
        log.warning("[NetworkAssessment] could not assess the network: %s", exc)
        return unmeasured(pairing)


async def _assess(phone_ips: list[str], pairing: bool | None, probes: Probes) -> NetworkAssessment:
    iface = pick_interface(parse_route_table(await probes.route()), phone_ips)
    if iface is None:
        return unmeasured(pairing)
    host = host_kind(iface, phone_ips)

    # Make the neighbours resolvable, and read the Wi-Fi / profile facts while the OS does.
    probes.poke(iface.network, iface.ip)
    netsh, profiles, _ = await asyncio.gather(
        probes.netsh(), probes.profiles(), probes.sleep(SETTLE_S), return_exceptions=True,
    )
    ssid, bssid, open_wifi = parse_netsh_wlan(netsh if isinstance(netsh, str) else "")
    neighbours = parse_arp(await probes.arp(), iface.ip)
    others = count_others(neighbours, iface, phone_ips)

    gateway_mac = neighbours.get(iface.gateway) if iface.gateway else None
    on_this_wifi = bool(ssid) and (bssid is None or gateway_mac is None or bssid == gateway_mac or host == "router")
    category = _profile_category(profiles if isinstance(profiles, str) else "", ssid) if on_this_wifi else None
    return classify(
        host, others,
        public_profile=category == 0, open_wifi=bool(open_wifi) and on_this_wifi,
        pairing_supported=pairing, ssid=ssid if on_this_wifi else None,
        fingerprint=fingerprint_of(ssid if on_this_wifi else None, iface, gateway_mac),
    )
