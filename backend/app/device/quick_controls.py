"""The phone's quick controls — battery, stream volumes, hardware toggles — read and written in ONE place.

Daemon first; when it cannot answer, one shell command. Both doors come here: REST (`/device/battery|volumes|states`) and
`/ws/events` (`set_volume`, `set_hardware_state`). So a toggle from EITHER door drops the cached shell reading, and a read
right after it shows the phone's new value (the WebSocket toggle used to leave a 3-second-old copy behind).
"""
from __future__ import annotations

import contextlib
import logging
import re
import time
from typing import Any

log = logging.getLogger(__name__)


def _daemon_up(daemon: Any) -> bool:
    return daemon is not None and daemon.is_connected


# ---------------------------------------------------------------- battery


def parse_battery(out: str) -> dict:
    """`dumpsys battery` → the same keys the daemon's `battery_update` carries."""
    info = {"ok": True, "level": 100, "is_charging": False, "charging_type": "NONE", "temperature_c": 0.0, "voltage_mv": 0}
    for line in out.splitlines():
        key, _, value = line.strip().partition(":")
        value = value.strip()
        if key == "level":
            info["level"] = int(value)
        elif key == "status":
            info["is_charging"] = int(value) in (2, 5)          # CHARGING, FULL
        elif key == "temperature":
            info["temperature_c"] = int(value) / 10.0
        elif key == "voltage":
            info["voltage_mv"] = int(value)
        elif value == "true" and key in ("USB powered", "AC powered", "Wireless powered"):
            info["charging_type"] = key.split()[0].upper()
    return info


async def read_battery(adb: Any, serial: str, daemon: Any) -> dict:
    if _daemon_up(daemon):
        return await daemon.get_battery_info()
    try:
        return parse_battery(await adb.shell("dumpsys battery", serial=serial))
    except Exception as exc:
        return {"ok": False, "error": str(exc), "level": 100, "is_charging": False}


# ---------------------------------------------------------------- volumes

# (stream id, name, label, max when the shell cannot say) — the four sliders the panel shows.
_STREAMS = ((3, "MUSIC", "Medya", 30), (2, "RING", "Zil Sesi", 15), (5, "NOTIFICATION", "Bildirim", 15), (4, "ALARM", "Alarm", 15))


async def read_volumes(adb: Any, serial: str, daemon: Any) -> dict:
    if _daemon_up(daemon):
        res = await daemon.get_volumes()
        if res and res.get("ok") and res.get("streams"):
            return res
    try:
        streams = []
        for sid, name, label, default_max in _STREAMS:
            out = await adb.shell(f"cmd audio get-stream-volume {sid}", serial=serial)
            cur = 10
            if "->" in out:
                with contextlib.suppress(Exception):
                    cur = int(out.split("->")[1].strip())
            streams.append({"id": sid, "name": name, "label": label, "current": cur, "max": default_max, "min": 0, "muted": cur == 0})
        return {"ok": True, "type": "volumes_update", "streams": streams}
    except Exception as exc:
        return {"ok": False, "streams": [], "error": str(exc)}


async def set_stream_volume(adb: Any, serial: str, daemon: Any, stream_id: int, value: int) -> bool:
    """True only when the phone has the volume. The daemon looks, and has already tried the shell's way: its no is a no."""
    if _daemon_up(daemon):
        return await daemon.set_volume(stream_id, value)
    return await _succeeds(adb, serial, f"cmd audio set-volume {int(stream_id)} {int(value)}")


async def _succeeds(adb: Any, serial: str, command: str) -> bool:
    with contextlib.suppress(Exception):
        return "opendex-ok" in await adb.shell(f"{command} >/dev/null 2>&1 && echo opendex-ok", serial=serial)
    return False


# ---------------------------------------------------------------- hardware toggles

# The daemon's `states_get` reads the toggles in-process. When it cannot (it answers {ok: false, error}), adb answers — and
# `settings get` is a whole `app_process` start on the phone per key, so the fallback reads every key it needs from ONE
# `settings list global` and remembers the answer for a few seconds (the panel, the event stream's reconnect and a tile click
# can all ask within the same moment).
STATES_SCRIPT = "settings list global | grep -E '^(wifi_on|bluetooth_on|mobile_data|mode_ringer|airplane_mode_on)='; true"
_STATES_FALLBACK_TTL_S = 3.0
_states_fallback: dict[str, tuple[float, dict[str, bool]]] = {}      # serial → (read at, states)
_states_errors_logged: set[str] = set()

# Shell fallback for the toggles that have a command; the daemon flips every one it knows.
_TOGGLE_COMMANDS = {
    "wifi": ("svc wifi enable", "svc wifi disable"),
    "bluetooth": ("svc bluetooth enable", "svc bluetooth disable"),
    "mobile_data": ("svc data enable", "svc data disable"),
    "mute": ("cmd audio set-ringer-mode SILENT", "cmd audio set-ringer-mode NORMAL"),
}


def _remember_daemon_states_failure(res: object) -> None:
    """The daemon's own words for why `states_get` failed, once per distinct message (it used to be thrown away, which made
    a daemon that never answers look like a daemon that is fine)."""
    error = str(res.get("error") or "unknown") if isinstance(res, dict) else "no_reply"
    error = re.sub(r"@[0-9a-f]{4,}", "@…", error)   # object hashes differ on every attempt: one reason is one line, not eight
    if error in _states_errors_logged or len(_states_errors_logged) >= 8:
        return
    _states_errors_logged.add(error)
    log.warning("[Devices] daemon durum okuyamadı (states_get: %s) — yedek yol: telefonda tek kabuk komutu (daemon üzerinden gider, %.0f sn önbellekli)",
                error[:200], _STATES_FALLBACK_TTL_S)


def parse_states(out: str) -> dict[str, bool]:
    values: dict[str, str] = {}
    for line in out.splitlines():
        key, sep, value = line.partition("=")
        if sep:
            values[key.strip()] = value.strip()
    return {
        "wifi": values.get("wifi_on") in ("1", "2"),              # 2: switched on again in airplane mode
        "bluetooth": values.get("bluetooth_on") in ("1", "2"),
        "mobile_data": values.get("mobile_data") == "1",
        "mute": values.get("mode_ringer") == "0",
        "airplane_mode": values.get("airplane_mode_on") == "1",
        "rotation_lock": False,
        "torch": False,
    }


async def read_hardware_states(adb: Any, serial: str, daemon: Any) -> dict:
    """{ok, type: states_update, states, …flat copy} — without the screen (the display-power controller owns that)."""
    if _daemon_up(daemon):
        res = await daemon.get_hardware_states()
        if res and res.get("ok"):
            return res
        _remember_daemon_states_failure(res)
    try:
        key = serial or ""
        cached = _states_fallback.get(key)
        now = time.monotonic()
        if cached is not None and now - cached[0] < _STATES_FALLBACK_TTL_S:
            states = cached[1]
        else:
            states = parse_states(await adb.shell(STATES_SCRIPT, serial=serial))
            _states_fallback[key] = (now, states)
        return {"ok": True, "type": "states_update", "states": dict(states), **states}
    except Exception as exc:
        return {"ok": False, "states": {}, "error": str(exc)}


async def set_hardware_state(adb: Any, serial: str, daemon: Any, key: str, on: bool) -> bool:
    """Daemon first, then the shell command; False when neither could apply `key`. Drops the cached reading before AND after:
    the next read must show the phone's value — also one that started while the toggle was being applied."""
    _states_fallback.pop(serial or "", None)
    try:
        if _daemon_up(daemon) and await daemon.set_hardware_state(key, on):
            return True
        command = _TOGGLE_COMMANDS.get(key)
        if command is None:
            return False
        return await _succeeds(adb, serial, command[0 if on else 1])
    finally:
        _states_fallback.pop(serial or "", None)
