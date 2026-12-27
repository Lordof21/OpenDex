"""AppContext, the session part: bind, unbind, the bootstrap loop, the phone daemon, remembered devices."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import time

from ..device import last_phone, tools_jar
from ..device.adb import is_through_app, is_wireless
from ..device.device_daemon_client import HEALTH_CHECK_ATTEMPTS, HEALTH_CHECK_INTERVAL_S
from ..events import spawn_background
from ..schemas import (
    DeviceInfo,
    DeviceState,
    KnownDevice,
)
from ..storage import settings_db
from ..windows import codec_choice, codec_report
from .common import _transport_of

APP_COMES_S = 4.0     # the control process is asked at the start; an app that is on the screen is there by then

log = logging.getLogger("app.main")  # one logger for the whole composition root (logging_config keys on this name)


def _preference(device: DeviceInfo) -> int:
    """Of several links of the phone the encrypted one first, then any wireless one, then the cable."""
    return 0 if is_through_app(device.serial) else 1 if is_wireless(device.serial) else 2


class SessionMixin:
    # -------------------------------------------------------------- bootstrap

    async def ensure_device(self) -> str | None:
        """Returns self.serial if bound. If not bound, immediately discovers and binds an attached ready device."""
        if self.serial:
            return self.serial
        if self._auto_connect_paused:
            return None  # the user disconnected: only their own choice binds a phone
        if self.adb_setup.state != "ok":
            return None  # no adb on this computer yet: the boot screen is offering to install one
        if time.monotonic() < self._bind_retry_after:
            return None  # the last bind failed a moment ago: the bootstrap loop retries on its own schedule
        try:
            devices = await self.device_manager.list_devices()
            ready = [d for d in devices if d.state == DeviceState.DEVICE]
            if ready:
                chosen = min(ready, key=_preference)
                await self.bind_device(chosen.serial)
                return self.serial
        except Exception as exc:
            log.debug("ensure_device failed: %s", exc)
        return None

    async def bind_device(self, serial: str) -> None:
        """Brings a session up on `serial` — all or nothing. Any step that fails undoes the ones before it (nothing keeps
        running against a half-built session, `serial` is empty again) and the error propagates: the bootstrap loop
        retries with a growing pause, a caller from the API tells the user. The services that only add to a session
        (thermal, load, notifications, audio) may fail without ending it."""
        async with self._session_lock:
            if self.serial == serial and self.startup.current.device == "bound":
                return  # a second caller for the phone the first one just bound
            await self._bind_locked(serial)

    async def _bind_locked(self, serial: str) -> None:
        # A device may bind through USB/bootstrap polling while a QR-pairing
        # listener from an earlier-loaded pairing screen is still running —
        # that listener is now pointless (this method is the only thing it
        # was waiting to trigger) and would otherwise sit idle for its full
        # timeout before printing a harmless-but-alarming-looking traceback.
        self.end_pairing_listener()

        self.serial = serial
        try:
            await self.startup.reset("binding")
            await self.startup.update(transport=_transport_of(serial), model=self.device_manager.cached_model(serial))
            self.android_id = await self.device_manager.get_android_id(serial)
            self.device_manager.remember_identity(serial, self.android_id)
            await self._close_stale_tcpip_on_bind(serial)
            # The daemon FIRST, and proven healthy before anything asks the phone anything: everything below (the profile
            # probe, thermal, load, notifications, the supervisor, audio) then goes through its one socket instead of a
            # burst of `adb shell` processes that the daemon's own snapshots repeat a moment later.
            await self._bring_up_daemon(serial)
            await self.startup.update(services="starting")
            profile = await self.window_manager.bind_device(serial, self.android_id)
            self.phone_awake.request_sync()  # also hands back a value a crashed earlier session left behind
            self.freeform_caption.request_sync()  # same for the HyperOS caption flag
            self.three_fingers.request_sync()  # and for its shortcuts with three fingers
            self.multi_audio_focus.request_sync(refresh=True)  # same for the several-apps flag; and a fresh read for the Sound card
            # Before device_connected: the frontend reads the profile (phone_scale metrics) right after that event.
            await self._optional("telefon ölçüleri", self.capability_probe.refresh_phone_metrics(serial, profile))
            await self._start_services(serial, profile)
            spawn_background(self._remember_device(serial))
            await self.event_bus.emit(
                "device_connected",
                android_id=self.android_id,
                transport=_transport_of(serial),
            )
            await self.startup.update(device="bound", services="ready")
        except BaseException as exc:
            await self._abort_bind(serial, exc)
            raise
        self._bind_failures = 0
        self._bind_retry_after = 0.0
        log.info(
            "device bound: serial=%s android_id=%s encoder_limit=%d daemon=%s",
            serial, self.android_id, profile.encoder_limit, self.startup.current.daemon,
        )

    async def _start_services(self, serial: str, profile) -> None:
        """What runs while a phone is bound. The supervisor (it heals a dropped link) is essential and raises; the rest is
        added value — a monitor that cannot start is logged and the session carries on without it."""
        await self._optional("termal izleme", self.thermal_monitor.start(serial, self._on_thermal))
        await self._optional("yük izleme", self.load_monitor.start(serial))
        await self.supervisor.start(serial, self.android_id)
        await self._optional("bildirimler", self._call_sync(self.notifications.start, serial))
        # Audio: per-app routing on Android 13+ once the daemon confirms it; otherwise the legacy session stream
        # (phone audio -> laptop, even with no window open). The router starts whichever applies.
        await self._optional("ses yönlendirme", self.app_audio.on_device_bound(serial, profile.android_api))

    @staticmethod
    async def _call_sync(fn, *args) -> None:
        fn(*args)

    @staticmethod
    async def _optional(name: str, awaitable) -> None:
        try:
            await awaitable
        except Exception as exc:  # noqa: BLE001 — the session does not depend on it
            log.warning("[BIND] %s başlatılamadı — oturum onsuz sürüyor: %s: %s", name, type(exc).__name__, exc)

    @staticmethod
    async def _step(name: str, awaitable, timeout: float = 5.0):
        """One teardown step, isolated: a step that fails or hangs is logged and the ones after it still run. Every way a
        session ends goes through this. Returns the step's result (None when it did not finish)."""
        try:
            return await asyncio.wait_for(awaitable, timeout=timeout)
        except TimeoutError:
            log.warning("Teardown step '%s' timed out (%.1fs); continuing", name, timeout)
        except Exception as exc:  # noqa: BLE001
            log.warning("Teardown step '%s' failed: %s: %s; continuing", name, type(exc).__name__, exc)
        return None

    async def _stop_monitors(self, *, clear_notifications: bool = True, timeout: float = 5.0) -> None:
        """The services that watch a bound phone."""
        await self._step("thermal_monitor.stop", self.thermal_monitor.stop(), timeout)
        await self._step("load_monitor.stop", self.load_monitor.stop(), timeout)
        await self._step("supervisor.stop", self.supervisor.stop(), timeout)
        await self._step("notifications.stop", self.notifications.stop(clear_cache=clear_notifications), timeout)

    async def _stop_services(self, *, clear_notifications: bool = True) -> None:
        """Stops everything _start_services / the daemon client started."""
        await self._step("daemon_client.stop", self.daemon_client.stop())
        await self._stop_monitors(clear_notifications=clear_notifications)

    async def _abort_bind(self, serial: str, exc: BaseException) -> None:
        """A bind that failed (or was cancelled) leaves no session behind."""
        if isinstance(exc, Exception):
            log.warning("[BIND] %s bağlanamadı (%s: %s) — oturum temizleniyor", serial, type(exc).__name__, exc)
        await self._stop_services()
        await self._step("phone_awake.release", self.phone_awake.release(serial))
        await self._step("freeform_caption.release", self.freeform_caption.release(serial))
        await self._step("three_fingers.release", self.three_fingers.release())
        await self._step("multi_audio_focus.release", self.multi_audio_focus.release(serial))
        await self._step("app_audio.on_device_unbound", self.app_audio.on_device_unbound())
        await self._step("session_audio.stop_session_audio", self.session_audio.stop_session_audio())
        self.serial = None
        self.android_id = None
        try:
            await self.startup.reset("waiting")
        except Exception:  # noqa: BLE001
            log.debug("[BIND] başlangıç durumu sıfırlanamadı", exc_info=True)
        if isinstance(exc, Exception):
            self._bind_failures += 1
            # 2 s, 4 s, 8 s … capped at 30 s: the same pause the bootstrap loop uses, so API callers do not out-run it.
            self._bind_retry_after = time.monotonic() + min(2.0 * (2 ** (self._bind_failures - 1)), 30.0)
            await self._announce_bind_failure(serial, exc)
            self._ensure_bootstrap()  # whoever called, something must keep trying

    async def _announce_bind_failure(self, serial: str, exc: Exception) -> None:
        """Tells the UI once, then again every 5th consecutive failure (not on every retry)."""
        if self._bind_failures == 1 or self._bind_failures % 5 == 0:
            await self.event_bus.emit(
                "device_bind_failed", serial=serial, reason=f"{type(exc).__name__}: {exc}"[:200], attempt=self._bind_failures,
            )

    def _ensure_bootstrap(self) -> None:
        """The bootstrap loop is what retries a bind; it ends after a successful one, so a bind started by something else
        (a pairing listener, an API call) that fails needs it running again. (A bind the loop itself started continues
        in the loop — its task is not done.)"""
        task = self.bootstrap_task
        if task is not None and not task.done():
            return
        self.bootstrap_task = asyncio.create_task(self.device_bootstrap(), name="device-bootstrap")

    async def _remember_device(self, serial: str) -> None:
        """Upserts this device into known_devices for one-click reconnect
        (Cihaz Geçiş Planı §3.3/§3.4) unless the user turned remembering off.
        Never overwrites wireless_debugging_paired — only the QR/pairing-code
        success handlers (mark_wireless_debugging_paired) may set that, since
        a plain USB or 5555 reconnect proves nothing about TLS pairing."""
        try:
            project_settings = await settings_db.get_project_settings()
            if not project_settings.remember_devices or not self.android_id:
                return
            existing = await settings_db.get_known_device(self.android_id)
            model = await self.device_manager.get_device_model(serial)
            wireless = is_wireless(serial)
            ip: str | None = None
            port: int | None = None
            if wireless and not is_through_app(serial):      # that address is this PC's own
                ip, _, port_str = serial.partition(":")
                with contextlib.suppress(ValueError):
                    port = int(port_str)

            paired = bool(existing and existing.wireless_debugging_paired)
            known_port = port or (existing.last_known_port if existing else None)
            if is_through_app(serial):
                # From now on this phone comes through its app's encrypted line: the way without a password is forgotten, so that nothing
                # goes back to it by mistake. The address alone stays; the app is called there.
                if known_port == last_phone.PLAIN_PORT:
                    known_port = None
                await self._hang_up_plain(self.android_id)
            if wireless and self._last_wireless_pairing:
                paired_ip, paired_at = self._last_wireless_pairing
                if paired_ip == ip and (time.time() - paired_at) < 180:
                    paired = True

            known = KnownDevice(
                android_id=self.android_id,
                model=model or (existing.model if existing else None),
                alias=existing.alias if existing else None,
                last_seen_at=time.time(),
                last_transport="wireless" if wireless else "usb",
                last_known_ip=ip or (existing.last_known_ip if existing else None),
                last_known_port=known_port,
                wireless_debugging_paired=paired,
            )
            await settings_db.upsert_known_device(known)
            own_serial = serial if not wireless else (await self.adb.shell("getprop ro.serialno", serial=serial)).strip()
            await self.note_last_phone(own_serial or None)
        except Exception as exc:
            log.debug("[KnownDevices] remember_device failed for %s: %s", serial, exc)

    async def _hang_up_plain(self, android_id: str) -> None:
        for device in self.device_manager.current():
            if (device.android_id == android_id and device.serial != self.serial and not is_through_app(device.serial)
                    and device.serial.endswith(f":{last_phone.PLAIN_PORT}")):
                log.info("[KnownDevices] %s is left: the session runs inside the app's line", device.serial)
                with contextlib.suppress(Exception):
                    await self.adb.disconnect(device.serial)

    async def note_last_phone(self, serial: str | None = None) -> None:
        """Keeps the shell's note of the phone to wait for in step with the remembered phones and the settings."""
        wireless = (await settings_db.get_project_settings()).auto_connect_wireless
        known = await settings_db.get_known_devices()
        await asyncio.to_thread(last_phone.write, settings_db.folder(), known, serial=serial, wireless=wireless)

    async def _return_over_the_plain_port(self) -> None:
        """OpenDeX was started because the last phone turned up. Its password-less port is tried once, and dropped again unless it is
        that very phone; with the phone's app the session then goes on inside the app's encrypted line. An app that is here itself
        comes first. That and the other wireless way back are wireless/auto_connect.py, and a cable needs neither."""
        phone = last_phone.latest(await settings_db.get_known_devices())
        if phone is None or last_phone.wireless_way(phone) != "plain":
            return
        if not (await settings_db.get_project_settings()).auto_connect_wireless:
            return
        has_app = self.companion.can_tunnel(phone.android_id)
        if has_app and await self.companion.app_comes(phone.android_id, APP_COMES_S):
            return
        assert phone.last_known_ip and phone.last_known_port     # wireless_way
        try:
            device = await self.pairing.connect_manual(phone.last_known_ip, phone.last_known_port)
            if await self.device_manager.get_android_id(device.serial) != phone.android_id:
                log.warning("[LastPhone] another device answers at the last phone's address: dropped")
                await self.adb.disconnect(device.serial)
                return
            await self.bind_device(device.serial)
        except Exception as exc:  # noqa: BLE001: then OpenDeX waits as at any other start
            log.info("[LastPhone] not back over Wi-Fi: %s", exc)
            return
        if has_app:
            spawn_background(self._into_the_app(), "into-the-app")

    async def _into_the_app(self) -> None:
        try:
            await self.switch_to_app()
        except Exception as exc:  # noqa: BLE001: the session goes on where it is
            log.info("[LastPhone] stays on the plain port: %s", exc)

    async def _ensure_tools_jar_and_daemon(self, serial: str) -> None:
        """Deploys opendex-tools.jar and (re)starts the daemon client.

        The push + forced restart only needs to happen ONCE per physical device
        (keyed by android_id) per backend process lifetime — the jar
        lives on the device's own storage, so a USB<->Wi-Fi transport switch of
        the SAME device never needs a re-push, and force-killing an already
        healthy daemon on every such switch defeated switch_transport's
        "seamless" handover. DeviceDaemonClient._ensure_daemon_spawned already
        owns the "is it alive / spawn if not" decision on every connect — this
        method's own pkill exists only to guarantee a stale JVM (already
        holding old bytecode in memory) doesn't keep serving after a fresh jar
        is deployed to a device we haven't seen yet this run.
        """
        if self.android_id and self.android_id not in self._daemon_deployed_android_ids:
            try:
                # The push itself is skipped when the device copy is already current (tools_jar compares md5).
                if await tools_jar.ensure_tools_jar(self.adb, serial):
                    with contextlib.suppress(Exception):
                        # Daemon lifecycle: through adb itself — the daemon would be killing its own shell.
                        await self.adb.shell_direct("pkill -f OpenDexDaemon", serial=serial, timeout_s=2.0)
                self._daemon_deployed_android_ids.add(self.android_id)
            except Exception as exc:  # noqa: BLE001 — no jar on the phone: the health check fails, adb carries on
                log.warning("[OpenDexDaemon] opendex-tools.jar telefona yüklenemedi: %s", exc)
        # Start daemon client connection
        with contextlib.suppress(Exception):
            await self.daemon_client.start(serial)

    async def _stabilize_usb(self, serial: str) -> bool:
        """Screen lock/unlock must not restart adbd (see device/usb_stability.py). True when the phone's setting changed."""
        if not (await settings_db.get_project_settings()).usb_stability_guard:
            return False
        return await self.usb_stability.ensure(serial)

    async def _bring_up_daemon(self, serial: str) -> None:
        """Jar + daemon, then its health check (HEALTH_CHECK_ATTEMPTS tries × HEALTH_CHECK_INTERVAL_S, like a Docker
        healthcheck on a database). Healthy: everything that starts after this talks to the phone through the daemon.
        Unhealthy: the session still comes up — through adb — and the daemon client keeps reconnecting in the background;
        every subsystem moves over once it greets us (device_daemon_connected)."""
        await self.startup.update(daemon="checking", daemon_attempt=0, daemon_attempts=HEALTH_CHECK_ATTEMPTS)
        # Before the daemon exists: a phone-side fix that restarts adbd then kills nothing.
        await self._optional("USB kararlılığı", self._stabilize_usb(serial))
        await self._ensure_tools_jar_and_daemon(serial)
        rtt = await self.daemon_client.health_check(
            serial, on_attempt=lambda attempt: self.startup.update(daemon_attempt=attempt),
        )
        if rtt is None:
            log.warning(
                "[OpenDexDaemon] Sağlık kontrolü başarısız (%d deneme × %.0f sn) — oturum ADB ile açılıyor; daemon arka "
                "planda yeniden bağlanmayı sürdürüyor.", HEALTH_CHECK_ATTEMPTS, HEALTH_CHECK_INTERVAL_S,
            )
            await self.startup.update(daemon="unavailable")
        else:
            log.info("[OpenDexDaemon] Sağlıklı (deneme %d, %.1f ms).", self.startup.current.daemon_attempt, rtt)
            await self.startup.update(daemon="healthy", daemon_rtt_ms=rtt)
        spawn_background(self._companion_ready(serial), "companion-ready")   # nobody waits for the phone app

    async def _companion_ready(self, serial: str) -> None:
        await self.companion.on_ready(serial)
        try:
            await self.goes_on_in_the_app()
        except Exception as exc:  # noqa: BLE001: the session goes on over the cable
            log.info("[ADB App] the added phone stays on the cable: %s", exc)

    async def unbind_device(self, disconnect_adb: bool = True, pause_bootstrap_s: float = 4.0) -> None:
        """The user's "disconnect": the session ends AND stays ended — automatic connecting pauses until the user picks a
        phone (otherwise the cable still in, or the Wi-Fi link, brought it straight back). `disconnect_adb` releases the
        session's own Wi-Fi link (`adb disconnect ip:port`); a USB link is left alone (there is nothing to release, and a
        bare `adb disconnect` would drop every OTHER wireless link adb holds)."""
        async with self._session_lock:
            if self.serial is None:
                return
            self.auto_connect_paused = True
            await self._unbind_locked(disconnect_adb=disconnect_adb, pause_bootstrap_s=pause_bootstrap_s)

    async def _unbind_locked(
        self, *, disconnect_adb: bool = True, pause_bootstrap_s: float = 4.0, reason: str = "user_disconnect",
        restart_bootstrap: bool = True,
    ) -> None:
        serial = self.serial
        if serial is None:
            return
        log.info("unbinding device: %s (disconnect_adb=%s, reason=%s)", serial, disconnect_adb, reason)
        # Handed back while the daemon still runs (it is how the flag is set); on a dead link the next bind restores it.
        await self._step("typer.release", self.typer.release(), 1.5)
        await self._step("multi_audio_focus.release", self.multi_audio_focus.release(serial), 3.5)
        await self._step("freeform_caption.release", self.freeform_caption.release(serial))
        await self._step("three_fingers.release", self.three_fingers.release())
        await self._step("companion.end_session", self.companion.end_session(), 2.0)
        android_id = self.android_id
        self.serial = None
        self.android_id = None
        tools_jar.forget(serial)
        # The windows first: each app is put behind the phone's own by the daemon, without showing there (parking.py).
        await self._step("window_manager.close_all", self.window_manager.close_all(), self.window_manager.close_all_patience(12.0))
        await self._step("daemon_client.stop", self.daemon_client.stop(kill_remote=True))
        await self._step("companion.on_unbound", self.companion.on_unbound())
        codec_choice.set_encoders(None)
        codec_report.phone("none")
        await self._step("phone_awake.release", self.phone_awake.release(serial))
        await self._step("app_audio.on_device_unbound", self.app_audio.on_device_unbound())
        await self._step("session_audio.stop_session_audio", self.session_audio.stop_session_audio())
        await self._stop_monitors()
        # Nothing runs on the phone any more: the password-less port this session may have used is closed (see close_tcpip).
        self.tcpip_closed_on_unbind = bool(await self._step("close_tcpip", self.close_tcpip(serial, reason=reason), 10.0))
        if disconnect_adb and is_wireless(serial):
            await self._step("adb.disconnect", self.adb.disconnect(serial))
        if is_through_app(serial) and android_id is not None:
            await self._step("companion.close_tunnel", self.companion.close_tunnel(android_id))
        if self.thermal_monitor.forget_phone():
            await self.event_bus.emit("thermal_throttle", level="none")
        await self.event_bus.emit("device_lost", reason=reason)
        await self.startup.reset("waiting")
        if self.bootstrap_task and not self.bootstrap_task.done():
            self.bootstrap_task.cancel()
        if not restart_bootstrap:
            return

        async def _delayed_bootstrap():
            if pause_bootstrap_s > 0:
                await asyncio.sleep(pause_bootstrap_s)
            await self.device_bootstrap()

        self.bootstrap_task = asyncio.create_task(
            _delayed_bootstrap(), name="device-bootstrap"
        )

    def _why_no_phone(self, devices: list[DeviceInfo]) -> str:
        """A plugged-in phone that cannot be used yet is not "no phone": the user has something to do on it."""
        plugged = [] if self._auto_connect_paused else [d for d in devices if not is_wireless(d.serial)]
        for state in (DeviceState.UNAUTHORIZED, DeviceState.OFFLINE):
            if any(d.state == state for d in plugged):
                return state.value
        return "waiting"

    async def _listed(self) -> list[DeviceInfo]:
        try:
            return await self.device_manager.list_devices()
        except Exception as exc:  # noqa: BLE001: the loop asks again
            log.debug("bootstrap poll failed: %s", exc)
            return []

    async def device_bootstrap(self) -> None:
        """Waits for the first usable device, then binds. Keeps polling quietly if none is attached — the UI meanwhile
        offers QR pairing. A bind that fails (bind_device undid it) is retried with a growing pause: 4 s, 8 s, 15 s."""
        # Nothing below works without adb. Look for one (instant when it is there); when the computer has none, wait for the
        # boot screen's install / pick / "look again" instead of polling a missing executable.
        if self.adb_setup.state != "ok":
            await self.adb_setup.inspect()
        await self.adb_setup.wait_until_found()
        failures = 0
        if self.settings.RETURNING and not any(d.state == DeviceState.DEVICE for d in await self._listed()):
            await self._return_over_the_plain_port()
        while self.serial is None:
            self._device_list_changed.clear()  # before looking: a change from here on wakes the wait below
            devices = await self._listed()
            ready = [] if self._auto_connect_paused else [d for d in devices if d.state == DeviceState.DEVICE]
            if ready:
                chosen = min(ready, key=_preference)
                try:
                    await self.bind_device(chosen.serial)
                    return
                except Exception:  # noqa: BLE001 — bind_device already logged why and undid its work
                    failures += 1
            if self.serial is None and not failures:
                await self.startup.update(device=self._why_no_phone(devices))  # nothing to bind: the UI says why
            pause = self.settings.DEVICE_POLL_INTERVAL_S * (2 ** min(failures, 3)) if failures else self.settings.DEVICE_POLL_INTERVAL_S
            # Woken the moment adb's list changes (a phone plugged in / paired); the interval is only the fallback for
            # an adb without device tracking, where this loop's own list_devices is what notices it.
            with contextlib.suppress(asyncio.TimeoutError):
                await asyncio.wait_for(self._device_list_changed.wait(), min(pause, 15.0))
