"""DeviceDaemonClient, sound: media controls, volumes, per-app routing, the device clock."""
from __future__ import annotations

import asyncio
import time
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    pass

from ...events import spawn_background
from ...schemas.identifiers import MEDIA_ACTIONS
from .constants import (
    _AUDIO_ROUTES, _CLOCK_BURST, _CLOCK_BURST_GAP_S, _CLOCK_REFRESH_AFTER_NS, _PACKAGE_RE, _PING_TIMEOUT_S, log,
)


class AudioMixin:
    async def refresh_media(self, package: str | None = None) -> dict[str, Any] | None:
        """Canlı bir medya anlık görüntüsü ister (`media_get`, tam kapak). Yanıt, itilen olaylarla AYNI hattan
        (`_dispatch_event` → `_ingest_media_update`) geçer: önbellek güncellenir ve tüm istemcilere yayılır — DeX'te bir
        eylemden sonra yapılan doğrulama çekişi telefondaki gerçek durumu her yere taşır. Alınamazsa None."""
        body = f"media_get {package}" if package else "media_get"
        resp = await self._send_rpc_full(body, "media_get", timeout=2.5)
        return resp if resp and resp.get("type") == "media_update" else None

    async def send_media_action(self, action: str, package: str | None = None) -> bool:
        """Sends a media playback command (play, pause, next, prev, toggle) over the daemon socket."""
        action_emoji = {"play": "▶", "pause": "⏸", "next": "⏭", "prev": "⏮", "toggle": "⏯"}.get(action, "🎵")
        if action not in MEDIA_ACTIONS or (package and not _PACKAGE_RE.fullmatch(package)):
            log.warning("🎵 [MediaAction:BAD_REQUEST] action=%r pkg=%r not sent", action, package)
            return False
        log.debug("🎵 [MediaAction:DISPATCH] %s action='%s' pkg='%s'", action_emoji, action, package)
        try:
            res = await self._send_rpc(f"media_action {action} {package or ''}", action, timeout=4.5)
            if res:
                log.debug("🎵 [MediaAction:OK] %s '%s' başarılı (pkg=%s)", action_emoji, action, package)
            else:
                log.warning("🎵 [MediaAction:FAIL] %s '%s' daemon'dan False döndü (pkg=%s)", action_emoji, action, package)
            return res
        except Exception as exc:
            log.warning("🎵 [MediaAction:ERROR] '%s' gönderilirken hata: %s", action, exc)
            return False

    async def send_media_seek(self, target_ms: int, package: str | None = None) -> bool:
        """Sends a millisecond seek command over the daemon socket."""
        if package and not _PACKAGE_RE.fullmatch(package):
            log.warning("⏩ [MediaSeek:BAD_REQUEST] pkg=%r not sent", package)
            return False
        log.debug("⏩ [MediaSeek:DISPATCH] target=%dms pkg='%s'", target_ms, package)
        try:
            res = await self._send_rpc(f"media_seek {int(target_ms)} {package or ''}", "seek", timeout=4.5)
            if res:
                log.debug("⏩ [MediaSeek:OK] %dms seek başarılı (pkg=%s)", target_ms, package)
            else:
                log.warning("⏩ [MediaSeek:FAIL] %dms seek daemon'dan False döndü (pkg=%s)", target_ms, package)
            return res
        except Exception as exc:
            log.warning("⏩ [MediaSeek:ERROR] seek(%dms) hata: %s", target_ms, exc)
            return False

    async def get_volumes(self) -> dict[str, Any]:
        """Fetches the current volume levels across all audio streams."""
        return await self._fetch_cached("volumes_get", "v_get", "last_volumes_state")

    async def set_volume(self, stream_id: int, value: int) -> bool:
        """Sets the volume index for a given audio stream."""
        return await self._command(f"volume_set {stream_id} {value}", "v_set")

    # ------------------------------------------------------------------ per-app audio

    @property
    def supports_app_audio(self) -> bool:
        """The connected jar knows `audio_route` (a stale jar never answers it — no 4 s timeout per call)."""
        return self.is_connected and "audio_route" in self.daemon_capabilities

    @property
    def supports_audio_playout(self) -> bool:
        """The connected jar can play the phone copy of a "both" route itself, on the common timeline (PhoneRender)."""
        return self.is_connected and "audio_playout" in self.daemon_capabilities

    async def audio_route(self, package: str, route: str, target_ms: int | None = None) -> dict[str, Any]:
        """route ∈ {pc, both, phone}. The daemon's audio_result: {ok, route, stream_id?, uid?, sync?, target_ms?, error?}.
        `target_ms` (only for "both", only for a jar with ``audio_playout``): the daemon plays the phone copy itself,
        presenting each chunk that many ms after its capture; the answer's `sync` says whether it could."""
        if not _PACKAGE_RE.fullmatch(package or "") or route not in _AUDIO_ROUTES:
            return {"ok": False, "error": "bad_request"}
        if no := self._unavailable("audio_route"):
            return no
        line = f"audio_route {package} {route}"
        if route == "both" and target_ms is not None and "audio_playout" in self.daemon_capabilities:
            line += f" {max(0, int(target_ms))}"
        # Starting a capture registers a policy + AudioRecord; stopping one waits for its reader (≤0.5 s).
        res = await self._send_rpc_full(line, "audio_route", timeout=4.0)
        return res or {"ok": False, "error": "timeout"}

    async def audio_target(self, package: str, target_ms: int) -> dict[str, Any]:
        """Retunes the phone copy of a capture that is syncing, without touching the capture (`error: not_syncing` when
        it is not)."""
        if not _PACKAGE_RE.fullmatch(package or ""):
            return {"ok": False, "error": "bad_request"}
        if no := self._unavailable("audio_playout"):
            return no
        res = await self._send_rpc_full(f"audio_target {package} {max(0, int(target_ms))}", "audio_target", timeout=3.0)
        return res or {"ok": False, "error": "timeout"}

    @property
    def supports_audio_probe(self) -> bool:
        """The connected jar can play the calibration's test tones on the phone (AudioRouter.probe)."""
        return self.is_connected and "audio_probe" in self.daemon_capabilities

    async def audio_probe(self, phone_target_ms: int, count: int, spacing_ms: int, lead_ms: int) -> dict[str, Any]:
        """Test tones on the phone, each presented `phone_target_ms` after a device-clock PTS the answer lists
        (`pts_us`) — the "İkisi" calibration. The daemon primes a track first, so the answer takes up to ~0.8 s."""
        if no := self._unavailable("audio_probe"):
            return no
        line = f"audio_probe {max(0, int(phone_target_ms))} {int(count)} {int(spacing_ms)} {int(lead_ms)}"
        res = await self._send_rpc_full(line, "audio_probe", timeout=5.0)
        return res or {"ok": False, "error": "timeout"}

    async def clock_us(self) -> int | None:
        """The device's monotonic clock in µs — the clock of the audio PTS — read with a ping. The page pairs it with its
        own clock (a few probes, the quickest round trip wins) to present the same captured moment as the phone. None when
        the daemon cannot say (not connected, or a jar from before `clock_us`)."""
        if not self.supports("ping"):
            return None
        resp = await self._send_rpc_full("ping", "clock", timeout=_PING_TIMEOUT_S, quiet=True)
        value = resp.get("clock_us") if resp and resp.get("type") == "pong" else None
        return int(value) if isinstance(value, (int, float)) else None

    async def _clock_sample(self) -> bool:
        """One timed ping into the clock model (perf_counter_ns: the clock the page shares, fine-grained on Windows)."""
        sent = time.perf_counter_ns()
        resp = await self._send_rpc_full("ping", "clock", timeout=_PING_TIMEOUT_S, quiet=True)
        received = time.perf_counter_ns()
        value = resp.get("clock_us") if resp and resp.get("type") == "pong" else None
        return self._clock_model.add(sent, received, value if isinstance(value, (int, float)) else None)

    async def _refresh_clock(self, count: int = _CLOCK_BURST) -> None:
        for i in range(count):
            if i:
                await asyncio.sleep(_CLOCK_BURST_GAP_S)
            try:
                if not await self._clock_sample():
                    return                                   # not connected / a jar without clock_us: asking again is no use
            except Exception:  # noqa: BLE001 — a failed refresh only means the next answer is less fresh
                return

    def _clock_refresh_task(self) -> asyncio.Task:
        if self._clock_refresh is None or self._clock_refresh.done():
            self._clock_refresh = spawn_background(self._refresh_clock(), name="daemon-clock-refresh")
        return self._clock_refresh

    async def clock_estimate(self) -> tuple[int, float] | None:
        """(the device clock in µs NOW, how far off it can be in ms) — the backend's half of the "İkisi" clock
        (device_clock.py). Answers at once from the model and refreshes it in the background when its newest ping is more
        than a second old; only a model that knows nothing yet waits for its first burst. None: the daemon cannot say."""
        if not self.supports("ping"):
            return None
        now = time.perf_counter_ns()
        if self._clock_model.estimate(now) is None:
            await asyncio.shield(self._clock_refresh_task())
        else:
            age = self._clock_model.newest_age_ns(now)
            if age is None or age > _CLOCK_REFRESH_AFTER_NS:
                self._clock_refresh_task()
        return self._clock_model.estimate(time.perf_counter_ns())

    @property
    def supports_multi_audio_focus(self) -> bool:
        """The connected jar can read and set the phone's "multi audio focus" (several apps playing at once)."""
        return self.is_connected and "audio_multi_focus" in self.daemon_capabilities

    async def multi_audio_focus(self, enabled: bool | None = None) -> dict[str, Any]:
        """The audio service's multi-focus flag. ``enabled=None`` reads it: {ok, enabled?, error?}. A bool sets it and reads it
        back: {ok, requested, applied, enabled?, error?} — ``applied`` is whether the read-back equals the request, so a call
        that returned quietly but changed nothing is not a success (measured on HyperOS: the Settings key does exactly that)."""
        if no := self._unavailable("audio_multi_focus"):
            return no
        line = "audio_multi_focus get" if enabled is None else f"audio_multi_focus set {'true' if enabled else 'false'}"
        # The read pulls the audio service's dump (~150 KB, ≤ 4 s inside the daemon); the set also reads back.
        res = await self._send_rpc_full(line, "audio_multi_focus", timeout=8.0)
        return res or {"ok": False, "error": "timeout"}

    async def audio_list(self) -> dict[str, Any]:
        """{ok, supported (API 33+), sdk, streams: [{package, uid, stream_id, route, state}]}."""
        if not self.supports_app_audio:
            return {"ok": False, "supported": False, "streams": []}
        return await self._send_rpc_full("audio_list", "audio_list") or {"ok": False, "supported": False, "streams": []}
