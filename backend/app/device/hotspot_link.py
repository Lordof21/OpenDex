"""Does this session run over the phone's own hotspot, and on which band?

A 2.4 GHz hotspot is a poor carrier for a video stream (narrow, shared with Bluetooth, crowded): the picture stutters and the
sound drops, and the same phone on 5 GHz is fine. The phone knows the band it is transmitting on (`dumpsys wifi`, the running
SoftApManager's `SoftApInfo`), so the page can suggest 5 GHz only when that is really the problem.
"""
from __future__ import annotations

import re
from typing import Any

# One call: the running hotspot's access points (a manager that has stopped prints `{}`), then the phone's addresses.
_QUERY = "dumpsys wifi | grep -E 'mCurrentSoftApInfoMap \\{.*frequency'; ip -4 -o addr show"

_ACCESS_POINT = re.compile(r"([\w.-]+)=SoftApInfo\{[^}]*?frequency=\s*(\d+)")
_ADDRESS = re.compile(r"^\d+:\s+([\w.-]+)\s+inet\s+(\d+\.\d+\.\d+\.\d+)/", re.MULTILINE)
_WIFI_IFACE = re.compile(r"(?:s?wlan|softap|ap)\d+")

NOT_OVER_HOTSPOT: dict[str, Any] = {"over_hotspot": False, "band": None}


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


def read_link(serial: str, output: str) -> dict[str, Any]:
    """`output` is what `_QUERY` printed on the phone reached as `serial`."""
    points = {name: int(mhz) for name, mhz in _ACCESS_POINT.findall(output)}
    if not points or not is_wireless(serial):
        return dict(NOT_OVER_HOTSPOT)
    addresses = _ADDRESS.findall(output)
    if ":" in serial:
        host = serial.rsplit(":", 1)[0]
        over = any(name in points and ip == host for name, ip in addresses)
    else:
        # Wireless debugging by its mDNS name carries no address: it is the hotspot when the phone has no other Wi-Fi address.
        over = not any(name not in points and _WIFI_IFACE.fullmatch(name) for name, _ in addresses)
    if not over:
        return dict(NOT_OVER_HOTSPOT)
    bands = {band_of(mhz) for mhz in points.values()} - {None}
    # A dual-band hotspot: which of the two the computer joined is not known, so the better one is assumed — no false warning.
    for band in ("6", "5", "2.4"):
        if band in bands:
            return {"over_hotspot": True, "band": band}
    return {"over_hotspot": True, "band": None}


async def hotspot_link(adb: Any, serial: str) -> dict[str, Any]:
    if not is_wireless(serial):
        return dict(NOT_OVER_HOTSPOT)          # USB: nothing to ask the phone
    return read_link(serial, await adb.shell(_QUERY, serial=serial, timeout_s=6.0))


async def open_hotspot_settings(adb: Any, serial: str) -> bool:
    out = await adb.shell("am start -a android.settings.TETHER_SETTINGS", serial=serial, timeout_s=6.0)
    return "Error" not in (out or "")
