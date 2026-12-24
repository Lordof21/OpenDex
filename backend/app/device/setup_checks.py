""""Why doesn't it work?": a handful of read-only questions, each answered ok / warn / fail. The interface words them; the
same answers fill the bug report the user reads before sending. Nothing here changes the phone, and nothing that identifies
it (serial, address, name) is returned."""
from __future__ import annotations

import contextlib
import platform
import re

from ..version import APP_VERSION

MIN_API = 30                                      # Android 11: the virtual displays OpenDeX draws apps into


def _check(check_id: str, state: str, value: str | None = None) -> dict:
    return {"id": check_id, "state": state, "value": value}


async def _prop(adb, serial: str, name: str) -> str:
    with contextlib.suppress(Exception):
        return (await adb.shell(f"getprop {name}", serial=serial, timeout_s=3.0)).strip()
    return ""


async def _input_allowed(adb, serial: str) -> str:
    """Key 0 is "unknown": it presses nothing, but a phone that refuses injection (Xiaomi without "USB debugging
    (Security settings)") says so for it too."""
    try:
        output = await adb.shell("input keyevent 0 2>&1", serial=serial, timeout_s=5.0)
    except Exception as exc:  # noqa: BLE001
        output = str(exc)
        if "INJECT_EVENTS" not in output:
            return "warn"
    return "fail" if re.search(r"INJECT_EVENTS|SecurityException", output) else "ok"


async def run(ctx) -> dict:
    adb = ctx.adb_setup.snapshot()
    checks = [_check("adb", "ok" if adb["state"] == "ok" else "fail", adb.get("version"))]
    serial = ctx.serial
    if serial is None:
        states = []
        with contextlib.suppress(Exception):
            states = [str(getattr(d.state, "value", d.state)) for d in await ctx.device_manager.list_devices()]
        waiting = next((s for s in states if s in ("no permissions", "unauthorized", "offline")), None)
        checks.append(_check("phone", "fail", waiting or "none"))
        link, phone = None, None
    else:
        link = "Wi-Fi" if ":" in serial or "._adb" in serial else "USB"
        checks.append(_check("phone", "ok", link))
        release = await _prop(adb=ctx.adb, serial=serial, name="ro.build.version.release")
        brand = await _prop(ctx.adb, serial, "ro.product.manufacturer")
        model = await _prop(ctx.adb, serial, "ro.product.model")
        skin = "HyperOS" if await _prop(ctx.adb, serial, "ro.mi.os.version.name") else ""
        phone = " ".join(p for p in (brand, model) if p) + (f", Android {release}" if release else "") + (f", {skin}" if skin else "")
        profile = ctx.window_manager.profile
        if profile is not None:
            checks.append(_check("android", "ok" if profile.android_api >= MIN_API else "fail", release or str(profile.android_api)))
            checks.append(_check("encoder", "ok" if profile.encoder_limit >= 2 else "warn", str(profile.encoder_limit)))
        checks.append(_check("daemon", "ok" if ctx.daemon_client.is_connected else "warn"))
        checks.append(_check("input", await _input_allowed(ctx.adb, serial)))
        port = await ctx._adb_tcp_port(serial)
        checks.append(_check("open_port", "warn" if port and port > 0 else "ok", str(port) if port and port > 0 else None))
    report = {
        "version": APP_VERSION,
        "system": f"{platform.system()} {platform.release()} ({platform.version()})",
        "phone": phone or "",
        "link": link or "",
    }
    return {"checks": checks, "report": report}
