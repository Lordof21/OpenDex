"""DeviceDaemonClient, the phone itself: toggles, battery, notifications, thermal, load, Bluetooth, Wi-Fi."""
from __future__ import annotations

import base64
import json
from typing import TYPE_CHECKING, Any
from collections.abc import Iterable

if TYPE_CHECKING:
    pass

from .constants import (
    _B64_ARG_RE, _B64_LONG_RE,
    _BT_ADDRESS_RE, _BT_VERBS, _COMPANION_METHOD_RE, _DUMP_ARG_RE, _DUMP_SERVICES, _EVENT_TAG_RE, _MARKER_RE,
    _PACKAGE_RE, _PROC_PROBE_TIMEOUT_S,
)
from .wire import _flag, _payload


class DeviceMixin:
    async def get_hardware_states(self) -> dict[str, Any]:
        """Fetches live toggle states (wifi, bluetooth, mobile_data, torch, mute, etc.)."""
        return await self._fetch_cached("states_get", "st_get", "last_hardware_states")

    async def set_hardware_state(self, key: str, value: bool) -> bool:
        """Toggles a hardware state (wifi, bluetooth, torch, mute, mobile_data, etc.)."""
        return await self._command(f"state_set {key} {_flag(value)}", "st_set")

    async def get_battery_info(self) -> dict[str, Any]:
        """Fetches real-time battery level, charging status, voltage, and temperature."""
        return await self._fetch_cached("battery_get", "bat_get", "last_battery_state")

    async def battery_health(self) -> dict[str, Any] | None:
        """The Battery page's facts (health, capacity, cycles, the charger's class and limits, the live current, protection
        flags) — each present only when the phone reports it. None: no answer / a daemon jar that does not know the command."""
        if not self.supports("battery_health"):
            return None
        return (await self._shared_read("battery_health", "bat_health", timeout=4.0, quiet=True))[0]

    async def set_display_power(self, on: bool) -> bool:
        """Toggles physical display power while leaving virtual displays running."""
        return await self._command(f"display_power {_flag(on)}", "disp_pwr")

    async def proc_probe(self, packages: list[str]) -> str | None:
        """The CPU counters and per-process stat lines `proc_cpu.parse_probe` reads, read from /proc inside the daemon
        (same text as `proc_cpu.probe_script`'s shell loop produces). None when the daemon cannot answer."""
        if not self.supports("proc_probe"):
            return None
        names = ",".join(dict.fromkeys(p for p in packages if _PACKAGE_RE.fullmatch(p)))
        body = f"proc_probe {base64.b64encode(names.encode('ascii')).decode('ascii')}".rstrip()
        resp = await self._send_rpc_full(body, "proc_probe", timeout=_PROC_PROBE_TIMEOUT_S, quiet=True)
        if resp and resp.get("ok") and isinstance(resp.get("out"), str):
            return resp["out"]
        return None

    async def phone_display(self) -> dict[str, Any] | None:
        """The phone panel (display 0) as its apps see it — ``{density, physical_density, w, h, physical_w,
        physical_h}`` — read over Binder (``display_get``, PhoneDisplay.java): the density the user's "Smallest width"
        / "Display size" choice gives, not a parsed `wm density` text. Always a fresh read (a sub-millisecond Binder call
        on the phone): it decides the density an app lands on, so it must never be a remembered value. None when the
        daemon cannot answer (not connected, an older jar, no reply) — the caller then reads it through the shell."""
        return await self._read("display_get", "display_get 0", timeout=2.0)

    async def notifications_list(self) -> dict[str, Any] | None:
        """notifications_update {ok, items} — also refreshes the cache every pushed snapshot writes."""
        resp = await self._read("notifications_list", "notifications_list", timeout=4.0)
        if resp is not None:
            self.last_notifications = resp
        return resp

    async def notif_invoke(self, *args: str | int) -> dict[str, Any] | None:
        """NotificationInvoker.run(args) inside the daemon (clear / clear_all) — no JVM per call."""
        parts = [str(a) for a in args]
        while parts and parts[-1] == "":
            parts.pop()  # a trailing empty argument (clear without a package) means the same as a missing one
        if not parts or not all(_B64_ARG_RE.fullmatch(p) or _PACKAGE_RE.fullmatch(p) or p.lstrip("-").isdigit()
                                or p in ("clear", "clear_all") for p in parts):
            return None
        return await self._read("notif_invoke", "notif_invoke " + " ".join(parts), timeout=5.0)

    async def notif_launch(self, key_b64: str, display_id: int) -> dict[str, Any]:
        """`notif_invoke launch`: the daemon's answer AS IT IS — `{"ok": False, "error": …}` included. (`_read` turns every not-ok answer
        into None, which here hid WHY a notification could not be opened behind a bare "no answer".) Always a dict:
        `{"ok": False, "error": "no_answer" | "daemon_not_supported" | "bad_arguments"}` when the daemon did not answer at all."""
        if not self.supports("notif_invoke"):
            return {"ok": False, "error": "daemon_not_supported"}
        if not _B64_ARG_RE.fullmatch(key_b64) or not isinstance(display_id, int) or isinstance(display_id, bool) or display_id < 0:
            return {"ok": False, "error": "bad_arguments"}
        resp = await self._send_rpc_full(f"notif_invoke launch {key_b64} {display_id}", "notif_invoke", timeout=6.0)
        return _payload(resp) if isinstance(resp, dict) else {"ok": False, "error": "no_answer"}

    async def notif_press(self, key_b64: str, index: int) -> dict[str, Any]:
        """`notif_invoke press`: one of the notification's own buttons. Like `notif_launch`, the daemon's answer as it is."""
        if not self.supports("notif_invoke"):
            return {"ok": False, "error": "daemon_not_supported"}
        if not _B64_ARG_RE.fullmatch(key_b64) or not isinstance(index, int) or isinstance(index, bool) or index < 0:
            return {"ok": False, "error": "bad_arguments"}
        resp = await self._send_rpc_full(f"notif_invoke press {key_b64} {index}", "notif_invoke", timeout=6.0)
        return _payload(resp) if isinstance(resp, dict) else {"ok": False, "error": "no_answer"}

    async def notif_call(self, key_b64: str, action: str) -> dict[str, Any]:
        """`notif_invoke call`: answers or declines the ringing call behind this notification. Like `notif_launch`, the daemon's
        answer as it is, so a refusal keeps its reason."""
        if not self.supports("notif_invoke"):
            return {"ok": False, "error": "daemon_not_supported"}
        if not _B64_ARG_RE.fullmatch(key_b64) or action not in ("answer", "decline"):
            return {"ok": False, "error": "bad_arguments"}
        resp = await self._send_rpc_full(f"notif_invoke call {key_b64} {action}", "notif_invoke", timeout=6.0)
        return _payload(resp) if isinstance(resp, dict) else {"ok": False, "error": "no_answer"}

    # OpenDeX's own phone app. None of these goes through the shared read: the version is asked again right after an
    # installation, and an answer that is two seconds old would still name the old one.

    async def companion_state(self) -> dict[str, Any] | None:
        """How the phone app is installed and what an installation needs to know (space, lock screen, Android version). None:
        no answer, or a daemon jar that does not know the app."""
        if not self.supports("companion_state"):
            return None
        resp = await self._send_rpc_full("companion_state", "companion_state", timeout=4.0)
        return _payload(resp) if resp and resp.get("ok") else None

    async def companion_call(self, method: str, data: dict[str, Any]) -> dict[str, Any]:
        """One call through the phone app's door: {ok, code?, data?}. Quiet, because ``data`` may hold a key or the user's words.
        ``timeout`` of a ``reply`` means that nobody knows whether it was sent."""
        if not self.supports("companion_call"):
            return {"ok": False, "code": "daemon_not_supported"}
        packed = base64.b64encode(json.dumps(data, ensure_ascii=False).encode()).decode()
        if not _COMPANION_METHOD_RE.fullmatch(method) or not _B64_LONG_RE.fullmatch(packed):
            return {"ok": False, "code": "bad_args"}
        # Longer than the daemon waits for the app: the innermost clock runs out first and says what happened.
        resp = await self._send_rpc_full(
            f"companion_call {method} {packed}", "companion_call", timeout=7.0 if method == "reply" else 4.0, quiet=True)
        return _payload(resp) if isinstance(resp, dict) else {"ok": False, "code": "timeout"}

    async def companion_ime(self, on: bool) -> dict[str, Any]:
        """Makes the app's keyboard the phone's current one, or gives the user's own back: {ok, code?, current}."""
        if not self.supports("companion_ime"):
            return {"ok": False, "code": "daemon_not_supported"}
        resp = await self._send_rpc_full(f"companion_ime {'on' if on else 'off'}", "companion_ime", timeout=4.0)
        return _payload(resp) if isinstance(resp, dict) else {"ok": False, "code": "timeout"}

    async def companion_awake(self, on: bool) -> bool:
        """The daemon keeps the phone from freezing the app, for as long as this connection goes through it (AppAwake.java)."""
        if not self.supports("companion_awake"):
            return False
        resp = await self._send_rpc_full(f"companion_awake {'on' if on else 'off'}", "companion_awake", timeout=4.0)
        return bool(resp and resp.get("ok"))

    async def thermal_state(self) -> dict[str, Any] | None:
        """thermal_update {status, temps} — PowerManager status + the thermal HAL's current temperatures."""
        return await self._read("thermal_get", "thermal_get")

    async def event_log(self, since: float, tags: Iterable[str]) -> list[str] | None:
        """`events` buffer lines newer than `since` (device epoch), `logcat -v epoch` format; None → caller forks
        logcat instead."""
        names = [t for t in tags if _EVENT_TAG_RE.fullmatch(t)]
        if not names:
            return None
        resp = await self._read("event_log", f"event_log {since:.6f} {','.join(names)}", timeout=3.0)
        lines = resp.get("lines") if resp else None
        return [ln for ln in lines if isinstance(ln, str)] if isinstance(lines, list) else None

    async def load_sample(self, pids: Iterable[int]) -> dict[str, Any] | None:
        pid_list = ",".join(str(int(p)) for p in pids) or "-"
        return await self._read("load_sample", f"load_sample {pid_list}", timeout=3.0)

    async def proc_scan(self, markers: Iterable[str]) -> list[dict[str, Any]] | None:
        wanted = [m for m in markers if _MARKER_RE.fullmatch(m)]
        resp = await self._read("proc_scan", f"proc_scan {','.join(wanted)}", timeout=4.0) if wanted else None
        procs = resp.get("procs") if resp else None
        return procs if isinstance(procs, list) else None

    async def power_state(self) -> dict[str, Any] | None:
        """{interactive, wakefulness, display_state} of the built-in display (what `dumpsys power` was read for)."""
        return await self._read("power_get", "power_get", timeout=2.0)

    async def keep_awake(self) -> bool:
        """The phone's screen timeout starts again now (a sleeping phone stays asleep). False: this jar cannot, or no answer."""
        return bool(await self._read("keep_awake", "keep_awake", timeout=2.0))

    async def dump(self, service: str, *args: str) -> str | None:
        """A service's dump read inside the daemon (no `dumpsys` fork); allow-listed services only."""
        if service not in _DUMP_SERVICES or not all(_DUMP_ARG_RE.fullmatch(a) for a in args):
            return None
        resp = await self._read("dump", " ".join(("dump", service, *args)), timeout=6.0)
        text = resp.get("text") if resp else None
        return text if isinstance(text, str) else None

    async def bt_list(self) -> dict[str, Any]:
        """{ok, enabled, name, devices: [{address, name, kind, connected, battery}], error?}."""
        if no := self._unavailable("bt_list", devices=[]):
            return no
        return await self._send_rpc_full("bt_list", "bt_list", timeout=4.0) or {
            "ok": False, "error": "timeout", "devices": []
        }

    async def bt_action(self, verb: str, address: str) -> dict[str, Any]:
        """verb ∈ connect/disconnect/forget; address validated here — it goes onto the daemon's LINE protocol."""
        address = (address or "").upper()
        if verb not in _BT_VERBS or not _BT_ADDRESS_RE.fullmatch(address):
            return {"ok": False, "error": "bad_request"}
        if no := self._unavailable(f"bt_{verb}"):
            return no
        # connect() may take several seconds (profile negotiation with the headset).
        return await self._send_rpc_full(f"bt_{verb} {address}", f"bt_{verb}", timeout=10.0) or {
            "ok": False, "error": "timeout"
        }

    async def wifi_connect_saved(self, network_id: int) -> dict[str, Any]:
        """Joins a saved Wi-Fi network by id without its passphrase (WifiManager.connect(netId) as the shell)."""
        if isinstance(network_id, bool) or not isinstance(network_id, int) or network_id < 0:
            return {"ok": False, "error": "bad_request"}
        if no := self._unavailable("wifi_connect_saved"):
            return no
        # The daemon waits ≤ 4 s for the framework's ActionListener answer.
        return await self._send_rpc_full(f"wifi_connect_saved {network_id}", "wifi_connect_saved", timeout=6.0) or {
            "ok": False, "error": "timeout"
        }

    async def wifi_disconnect(self, network_id: int | None = None) -> dict[str, Any]:
        """Leaves the current Wi-Fi network. With the saved network's id the daemon DISABLES it (it stays off until it is
        joined again — `sticky: true` in the answer); without it only the link is dropped, and the phone's auto-join
        re-joins the same network within seconds. A daemon jar from before this protocol ignores the id and answers
        without `sticky` — the caller treats that as "not sticky"."""
        if no := self._unavailable("wifi_disconnect"):
            return no
        body = "wifi_disconnect" if network_id is None or network_id < 0 else f"wifi_disconnect {int(network_id)}"
        return await self._send_rpc_full(body, "wifi_disconnect", timeout=4.0) or {"ok": False, "error": "timeout"}
