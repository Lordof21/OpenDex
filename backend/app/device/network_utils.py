"""Host network helpers shared by the wireless pairing/tcpip endpoints."""
from __future__ import annotations

import asyncio
import logging
import re
import sys

log = logging.getLogger(__name__)


async def get_windows_gateway_ip(timeout_s: float = 3.0) -> str | None:
    """Best-effort default-gateway IP for this computer (any system; the name is from when it was Windows only) — used as a
    fallback when the phone can't report its own Wi-Fi IP.

    Returns ``None`` on any failure. Callers must not substitute a hardcoded
    placeholder IP for a ``None`` result: one developer's own LAN IP had
    leaked into this fallback path in two endpoints and would silently
    misdirect wireless-pairing attempts on every other machine.
    """
    if sys.platform != "win32":
        return await _posix_gateway(timeout_s)
    try:
        proc = await asyncio.create_subprocess_shell(
            "powershell -Command \"(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty NextHop -First 1)\"",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout_s)
        gw = stdout.decode().strip()
        return gw or None
    except Exception as exc:
        log.debug("[NetworkUtils] gateway lookup failed: %s", exc)
        return None


async def _posix_gateway(timeout_s: float) -> str | None:
    """`route -n get default` ("gateway: 192.168.1.1") on macOS, `ip -4 route show default` ("default via 192.168.1.1 dev …") on Linux."""
    from .network_assessment import run_system_tool

    command = ("/sbin/route", "-n", "get", "default") if sys.platform == "darwin" else ("ip", "-4", "route", "show", "default")
    try:
        found = re.search(r"(?:gateway:|default via)\s+(\d+\.\d+\.\d+\.\d+)", await run_system_tool(*command, timeout_s=timeout_s))
        return found.group(1) if found else None
    except Exception as exc:  # noqa: BLE001 — a fallback of a fallback
        log.debug("[NetworkUtils] gateway lookup failed: %s", exc)
        return None
