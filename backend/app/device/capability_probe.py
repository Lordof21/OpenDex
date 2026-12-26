"""Encoder capability discovery — query, don't guess.

Order of trust:
  1. ``media_codecs.xml`` ``concurrent-instances`` value — the number OEMs are
     CTS-obliged to publish (AOSP sample for H.264: 13).
  2. Real open-until-failure verification (CTS approach). Opening N MediaCodec
     instances requires an on-device execution context; wired through the scrcpy
     session as a follow-up measurement task (plan: "Açık Teknik Risk" §) —
     until then the XML value is used with the documented caveat that it is an
     upper-bound estimate.
  3. ``FALLBACK_ENCODER_LIMIT`` from config when nothing can be read.

Results are cached per ANDROID_ID in SQLite so the probe runs once per device.
"""
from __future__ import annotations

import logging
import re
import secrets

from ..config import Settings
from ..schemas import DeviceProfile
from ..storage import settings_db
from ..windows import display_limits
from ..windows.scrcpy_launcher import device_copy
from . import android_shell
from .adb import Adb, AdbError
from .device_manager import DeviceManager

log = logging.getLogger(__name__)

_MEDIA_CODECS_PATHS = (
    "/vendor/etc/media_codecs_c2.xml",
    "/vendor/etc/media_codecs.xml",
    "/vendor/etc/media_codecs_performance.xml",
    "/vendor/etc/media_codecs_system_default.xml",
    "/odm/etc/media_codecs.xml",
    "/system/etc/media_codecs.xml",
    "/etc/media_codecs.xml",
)


def parse_concurrent_instances(xml_text: str, mime: str = "video/avc") -> int | None:
    """Extracts ``<Limit name="concurrent-instances" max="N"/>`` for the codec
    block whose ``type`` matches *mime* (encoder blocks preferred)."""
    best: int | None = None
    for block in re.finditer(r"<MediaCodec\b[^>]*>(?:(?!</MediaCodec>).)*</MediaCodec>", xml_text, re.S):
        text = block.group(0)
        if f'type="{mime}"' not in text:
            continue
        m = re.search(r'concurrent-instances"\s+max="(\d+)"', text)
        if not m:
            continue
        value = int(m.group(1))
        if best is None or value > best:
            best = value
    return best


# scrcpy's list, one per line:  --video-codec=h265 --video-encoder=c2.mtk.hevc.encoder   (hw) [vendor] (alias for …)
# Android 9 and older name no kind: Google's own encoders are the software ones there.
_ENCODER_LINE = re.compile(r"--video-codec=(\S+)\s+--video-encoder=(\S+)(?:\s+\((hw|sw|hybrid)\))?")
_KIND_ORDER = {"hw": 0, "hybrid": 1, "sw": 2}


def parse_video_encoders(listing: str) -> dict[str, str]:
    """codec → the best kind of encoder the phone has for it."""
    best: dict[str, str] = {}
    for codec, name, kind in _ENCODER_LINE.findall(listing):
        kind = kind or ("sw" if name.lower().startswith(("omx.google.", "c2.android.")) else "hw")
        if codec not in best or _KIND_ORDER[kind] < _KIND_ORDER[best[codec]]:
            best[codec] = kind
    return best


class CapabilityProbe:
    def __init__(self, adb: Adb, devices: DeviceManager, settings: Settings) -> None:
        self._adb = adb
        self._devices = devices
        self._settings = settings

    async def probe_encoder_limit(self, serial: str, codec_mime: str = "video/avc") -> int:
        for path in _MEDIA_CODECS_PATHS:
            try:
                xml_text = await self._adb.shell(f"cat {path}", serial=serial)
            except AdbError:
                continue
            limit = parse_concurrent_instances(xml_text, codec_mime)
            if limit:
                log.info("encoder limit from %s: %d", path, limit)
                return limit
            if codec_mime == "video/avc":
                hevc_limit = parse_concurrent_instances(xml_text, "video/hevc")
                if hevc_limit:
                    log.info("encoder limit from %s (hevc fallback): %d", path, hevc_limit)
                    return hevc_limit
        log.warning(
            "concurrent-instances not published by OEM; falling back to %d",
            self._settings.FALLBACK_ENCODER_LIMIT,
        )
        return self._settings.FALLBACK_ENCODER_LIMIT

    async def probe_video_encoders(self, serial: str, profile: DeviceProfile) -> dict[str, str] | None:
        """Asks the phone once which codecs it encodes, and how, and keeps the answer in ``profile``. None: it did not say."""
        if profile.video_encoders is not None:
            return profile.video_encoders
        try:
            server = device_copy(self._settings.SCRCPY_DEVICE_SERVER_PATH, f"list{secrets.randbits(31):08x}")   # it deletes its file at once
            await self._adb.push(str(self._settings.SCRCPY_SERVER_PATH), server, serial=serial)
            listing = await self._adb.shell(
                f"CLASSPATH={server} app_process / com.genymobile.scrcpy.Server {self._settings.SCRCPY_CLIENT_VERSION} "
                "list_encoders=true log_level=info 2>&1", serial=serial, timeout_s=15.0,
            )
        except Exception as exc:  # noqa: BLE001 — a missing answer changes nothing
            log.info("video encoders not listed: %s", exc)
            return None
        encoders = parse_video_encoders(listing)
        if not encoders:
            return None
        profile.video_encoders = encoders
        await settings_db.save_device_profile(profile.android_id, profile)
        log.info("video encoders of the phone: %s", ", ".join(f"{c}={k}" for c, k in encoders.items()))
        return encoders

    async def probe_and_cache(self, serial: str, android_id: str) -> DeviceProfile:
        """Runs once when a device first connects; persists under ANDROID_ID."""
        encoder_limit = await self.probe_encoder_limit(serial)
        api = await self._devices.get_android_version(serial)
        profile = DeviceProfile(
            android_id=android_id, encoder_limit=encoder_limit, android_api=api
        )
        await settings_db.save_device_profile(android_id, profile)
        return profile

    async def refresh_phone_metrics(self, serial: str, profile: DeviceProfile) -> DeviceProfile:
        """Re-reads the phone panel's size/density on every connect (the user may have changed the display size /
        smallest width while OpenDeX was away). While connected the daemon pushes such a change by itself
        (main.py → apply_phone_display). The profile is updated IN PLACE: it is the one WindowManager and
        GET /api/device/profile hand out."""
        display = await android_shell.read_phone_display(self._adb, serial)
        if display is None:
            log.info("phone metrics unreadable on %s; phone_scale stays unavailable", serial)
            return profile
        await self.apply_phone_display(profile, display)
        return profile

    async def apply_phone_display(self, profile: DeviceProfile, display: android_shell.PhoneDisplay) -> bool:
        """Writes the phone panel into ``profile`` (in place) and persists it. True when anything changed."""
        short, long_ = sorted((display.width, display.height))
        display_limits.note_phone_screen(short, long_)  # a display of the phone's own size is always allowed
        metrics = (short, long_, display.density)
        if (profile.phone_width, profile.phone_height, profile.phone_density) == metrics:
            return False
        profile.phone_width, profile.phone_height, profile.phone_density = metrics
        await settings_db.save_device_profile(profile.android_id, profile)
        log.info(
            "phone metrics: %dx%d @ %d dpi (smallest width %d dp, %s)", *metrics, display.smallest_width_dp, display.source,
        )
        return True

    async def get_cached_profile(self, android_id: str) -> DeviceProfile | None:
        return await settings_db.get_device_profile(android_id)

    async def get_or_probe(self, serial: str, android_id: str) -> DeviceProfile:
        cached = await self.get_cached_profile(android_id)
        if cached is not None and cached.flex_display_supported is False:
            # One resize that was not confirmed in time wrote this, and a slow link does that as well as an incapable phone. It is
            # asked again on every connection: an incapable one says so at its first resize.
            cached.flex_display_supported = None
        if cached is not None and (cached.encoder_limit >= 8 or cached.encoder_limit_verified):
            return cached                        # a MEASURED limit stands, however low (encoder_stress_test.py)
        if cached is None:
            return await self.probe_and_cache(serial, android_id)
        # Only a low estimate is asked again; what else is known about this phone stays.
        cached.encoder_limit = await self.probe_encoder_limit(serial)
        cached.android_api = await self._devices.get_android_version(serial)
        await settings_db.save_device_profile(android_id, cached)
        return cached

