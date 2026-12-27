"""Does this session run over the phone's own hotspot, and on which band? Or over the Wi-Fi network the phone is on?

A 2.4 GHz hotspot is a poor carrier for a video stream (narrow, shared with Bluetooth, crowded): the picture stutters and the
sound drops, and the same phone on 5 GHz is fine. The phone knows the band it is transmitting on (`dumpsys wifi`, the running
SoftApManager's `SoftApInfo`), so the page can suggest 5 GHz only when that is really the problem.

Either network is also what the phone's Wi-Fi switch can take away: turning Wi-Fi on may shut the hotspot, turning it off leaves the
network. The interface asks first when that would cut this very connection.
"""
from __future__ import annotations

import ipaddress
import re
import socket
from collections.abc import Callable
from typing import Any

# One call: the running hotspot's access points (a manager that has stopped prints `{}`), then the phone's addresses.
_QUERY = "dumpsys wifi | grep -E 'mCurrentSoftApInfoMap \\{.*frequency'; ip -4 -o addr show"

_ACCESS_POINT = re.compile(r"([\w.-]+)=SoftApInfo\{[^}]*?frequency=\s*(\d+)")
_ADDRESS = re.compile(r"^\d+:\s+([\w.-]+)\s+inet\s+(\d+\.\d+\.\d+\.\d+)/(\d+)", re.MULTILINE)
_WIFI_IFACE = re.compile(r"(?:s?wlan|softap|ap)\d+")

NOT_OVER_HOTSPOT: dict[str, Any] = {"over_hotspot": False, "band": None, "over_wifi": False}
# adb through the phone app's encrypted line ends on this computer: the address says nothing about the network under it.
_APP_LINE = "127.0.0.1:"


def band_of(mhz: int) -> str | None:
    if 2400 <= mhz < 2500:
        return "2.4"
    if 4900 <= mhz < 5925:
        return "5"
    if 5925 <= mhz <= 7125:
        return "6"
    return None


def is_wireless(serial: str) -> bool:
    return ":" in serial or "_adb-tls-connect" in serial


def pc_is_in(ip: str, prefix: int) -> bool:
    """Whether this computer has an address in the phone's network `ip/prefix`: which of its addresses would it send from?"""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect((ip, 9))                 # a datagram socket only picks the route; nothing is sent
            own = probe.getsockname()[0]
        return ipaddress.ip_address(own) in ipaddress.ip_network(f"{ip}/{prefix}", strict=False)
    except (OSError, ValueError):
        return False


def read_link(serial: str, output: str, pc_in: Callable[[str, int], bool] = pc_is_in) -> dict[str, Any]:
    """`output` is what `_QUERY` printed on the phone reached as `serial`."""
    if not is_wireless(serial):
        return dict(NOT_OVER_HOTSPOT)
    points = {name: int(mhz) for name, mhz in _ACCESS_POINT.findall(output)}
    addresses = [(name, ip, int(prefix)) for name, ip, prefix in _ADDRESS.findall(output)]
    own = [(ip, prefix) for name, ip, prefix in addresses if name in points]
    joined = [(ip, prefix) for name, ip, prefix in addresses if name not in points and _WIFI_IFACE.fullmatch(name)]
    if serial.startswith(_APP_LINE):
        over = any(pc_in(ip, prefix) for ip, prefix in own)
        over_wifi = not over and any(pc_in(ip, prefix) for ip, prefix in joined)
    elif ":" in serial:
        host = serial.rsplit(":", 1)[0]
        over = any(ip == host for ip, _ in own)
        over_wifi = any(ip == host for ip, _ in joined)
    else:
        # Wireless debugging by its mDNS name carries no address: it is the hotspot when the phone has no other Wi-Fi address.
        over = bool(points) and not joined
        over_wifi = bool(joined)
    if not over:
        return {**NOT_OVER_HOTSPOT, "over_wifi": over_wifi}
    bands = {band_of(mhz) for mhz in points.values()} - {None}
    # A dual-band hotspot: which of the two the computer joined is not known, so the better one is assumed — no false warning.
    band = next((b for b in ("6", "5", "2.4") if b in bands), None)
    return {"over_hotspot": True, "band": band, "over_wifi": False}


async def hotspot_link(adb: Any, serial: str) -> dict[str, Any]:
    if not is_wireless(serial):
        return dict(NOT_OVER_HOTSPOT)          # USB: nothing to ask the phone
    return read_link(serial, await adb.shell(_QUERY, serial=serial, timeout_s=6.0))


async def open_hotspot_settings(adb: Any, serial: str) -> bool:
    out = await adb.shell("am start -a android.settings.TETHER_SETTINGS", serial=serial, timeout_s=6.0)
    return "Error" not in (out or "")
