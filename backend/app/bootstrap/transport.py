"""AppContext, the transport part: USB <-> Wi-Fi switching and the password-less 5555 port."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import time

from ..device.adb import is_through_app, is_wireless
from ..device.companion import NotNow
from ..device.remote_client import RemoteError
from ..events import spawn_background
from ..schemas import (
    DeviceState,
)
from ..storage import settings_db
from .common import _transport_of

log = logging.getLogger("app.main")  # one logger for the whole composition root (logging_config keys on this name)


class TransportSwitchError(RuntimeError):
    """The USB -> Wi-Fi switch could not prove a wireless link; the session stays on USB.

    `code` is the machine-readable reason the UI translates (the message is only a Turkish fallback):
    `no_device` (nothing bound), `unverified` (no candidate address became THIS phone), `failed` (anything else)."""

    def __init__(self, message: str = "", code: str = "failed") -> None:
        super().__init__(message)
        self.code = code


# Android's own address as a Wi-Fi hotspot (tethering default) — tried last when the phone reports no Wi-Fi IP.
HOTSPOT_DEFAULT_IP = "192.168.43.1"
PLAIN_PORT = 5555
# A phone that was added by QR code (`connect_added`).
ANSWER_S = 12.0           # for adbd to say anything at all
DIAL_AGAIN_S = 4.0
ALLOW_S = 60.0            # for the user to answer the phone's question
CABLE_WAIT_S = 15 * 60.0


class TransportMixin:
    async def switch_transport(self, new_serial: str) -> None:
        """Seamlessly switches active session from USB to Wi-Fi without dropping windows or flashing pairing UI. If the
        switch fails the session goes back to the previous link when that is still usable, else it ends cleanly (the
        bootstrap binds whatever is available) — never a session left half-moved."""
        async with self._session_lock:
            if self.serial == new_serial:
                return
            old_serial, old_android_id = self.serial, self.android_id
            if old_serial is None:
                await self._bind_locked(new_serial)
                return
            if await self._is_other_phone(new_serial, old_android_id):
                # Another phone, not another link of this one: its windows cannot move there. End this session (its
                # windows close — the UI asked the user first) and bring the other phone up from scratch.
                log.info("[SWITCH] %s başka bir telefon — oturum kapatılıp yeniden kuruluyor", new_serial)
                await self._unbind_locked(disconnect_adb=False, restart_bootstrap=False, reason="device_switch")
                await self._bind_locked(new_serial)
                return
            try:
                await self._switch_locked(old_serial, new_serial)
            except Exception as exc:
                await self._recover_failed_switch(old_serial, old_android_id, new_serial, exc)
                raise

    async def _is_other_phone(self, serial: str, android_id: str | None) -> bool:
        """Is `serial` a link of a DIFFERENT phone than `android_id`? False when either side cannot be told (the switch then
        runs as a transport switch and fails cleanly if the link is unusable)."""
        if not android_id:
            return False
        other = self.device_manager.android_id_of(serial)
        if other is None:
            with contextlib.suppress(Exception):
                other = await self.device_manager.get_android_id(serial)
        return other is not None and other != android_id

    async def connect_device(self, serial: str) -> None:
        """The user picked this link (Device Center, the connect dialog): it becomes the session — bound when there is none,
        moved to when it is another link of the same phone, a clean change of session when it is another phone. Once it is
        up, a pause the user's earlier disconnect put on automatic connecting ends. (Not before: the bootstrap would race
        this choice for another phone. A choice that fails leaves the pause as it was.)"""
        self._bind_retry_after = 0.0
        if self.serial != serial:
            await self.switch_transport(serial)
        self.auto_connect_paused = False

    async def _switch_locked(self, old_serial: str | None, new_serial: str) -> None:
        # Same rationale as bind_device: a pairing listener from a still-open
        # QR/pairing screen is now pointless once we're switching to a
        # concrete serial, and would otherwise idle out with an
        # alarming-looking (but harmless) traceback.
        self.end_pairing_listener()

        log.info("Seamlessly switching transport from %s to %s", old_serial, new_serial)
        self.serial = new_serial
        await self.startup.reset("binding")
        await self.startup.update(transport=_transport_of(new_serial), model=self.device_manager.cached_model(new_serial))
        self.android_id = await self.device_manager.get_android_id(new_serial)
        self.device_manager.remember_identity(new_serial, self.android_id)

        # Stop background services on old serial (preserve notification cache for dedup)
        await self._stop_services(clear_notifications=False)

        # The daemon over the new link BEFORE anything else: the process on the phone survived the switch, only the
        # forward and the socket are new — healthy in moments. Its greeting re-establishes per-app audio captures (the
        # phone keeps them for a few seconds after the old link dropped), and the migration's own commands use it.
        await self._bring_up_daemon(new_serial)
        await self.startup.update(services="starting")
        profile = await self.window_manager.bind_device(new_serial, self.android_id)
        await self._optional("ses yönlendirme", self.app_audio.on_device_bound(new_serial, profile.android_api))
        if old_serial:
            await self.window_manager.migrate_transport(old_serial, new_serial)

        await self._optional("termal izleme", self.thermal_monitor.start(new_serial, self._on_thermal))
        await self._optional("yük izleme", self.load_monitor.start(new_serial))
        await self.supervisor.start(new_serial, self.android_id)
        await self._optional("bildirimler", self._call_sync(self.notifications.start, new_serial))
        spawn_background(self._remember_device(new_serial))

        # Emit device_connected with new transport — NEVER emit device_lost!
        await self.event_bus.emit(
            "device_connected",
            android_id=self.android_id,
            transport=_transport_of(new_serial),
        )
        await self.startup.update(device="bound", services="ready")
        log.info("Seamless handover to %s complete! encoder_limit=%d", new_serial, profile.encoder_limit)

    async def _recover_failed_switch(
        self, old_serial: str | None, old_android_id: str | None, new_serial: str, exc: Exception,
    ) -> None:
        log.warning(
            "[SWITCH] %s → %s geçişi başarısız (%s: %s) — önceki bağlantıya dönülüyor", old_serial, new_serial,
            type(exc).__name__, exc,
        )
        self._bind_failures += 1
        await self._announce_bind_failure(new_serial, exc)
        await self._stop_services(clear_notifications=False)
        usable = bool(old_serial and old_android_id) and any(
            d.serial == old_serial and d.state == DeviceState.DEVICE for d in self.device_manager.current()
        )
        if usable:
            try:
                await self._resume_session(old_serial, old_android_id)
                log.info("[SWITCH] oturum %s üzerinde sürüyor", old_serial)
                return
            except Exception as err:  # noqa: BLE001
                log.warning("[SWITCH] önceki bağlantıya dönülemedi: %s: %s", type(err).__name__, err)
        # Nothing to go back to: end the session cleanly — windows closed, UI told, the bootstrap binds what is there.
        log.warning("[SWITCH] oturum sonlandırılıyor; açılış döngüsü kullanılabilir telefona yeniden bağlanacak")
        await self._unbind_locked(disconnect_adb=False, pause_bootstrap_s=1.0, reason="switch_failed")

    async def _resume_session(self, serial: str, android_id: str) -> None:
        """Services back on a link the session already had (its windows are still there)."""
        self.serial, self.android_id = serial, android_id
        await self.startup.reset("binding")
        await self.startup.update(transport=_transport_of(serial), model=self.device_manager.cached_model(serial))
        await self._bring_up_daemon(serial)
        profile = await self.window_manager.bind_device(serial, android_id)
        await self._start_services(serial, profile)
        await self.startup.update(device="bound", services="ready")

    async def switch_to_tcpip(self, port: int = 5555) -> str:
        """`_switch_to_tcpip`, one switch at a time: the end of one said "no longer switching" while the other was still on its way."""
        async with self._switching:
            return await self._switch_to_tcpip(port)

    async def _switch_to_tcpip(self, port: int) -> str:
        """USB -> Wi-Fi with `adb tcpip`, windows included. Returns the verified wireless serial; raises
        TransportSwitchError (still on USB, windows restored) when no wireless link could be proven.

        1. The phone's Wi-Fi IPs are read over the still-stable USB link (right after `adb tcpip` adbd restarts and
           every shell answers "error: closed" for ~1 s — reading then is the reported race).
        2. adbd already listening on `port` (an earlier switch) → just connect; no restart, windows migrate live.
        3. Otherwise the restart would kill every USB-started scrcpy server and with it the apps on their displays:
           the device supervisor is stopped (the restart is not an unplug) and every window parked on the phone
           first (WindowManager.quiesce_for_transport_switch); then `adb tcpip`, wait for adbd, connect.
        4. Success = `ip:port` listed as `device` AND the same ANDROID_ID — only then does the session move
           (switch_transport rebuilds the windows over Wi-Fi). Candidates: the phone's own IPs, then the PC's gateway
           and the Android hotspot default (the PC on the phone's hotspot)."""
        usb = self.serial
        if usb is None:
            raise TransportSwitchError("Bağlı cihaz yok.", code="no_device")
        if ":" in usb:
            return usb  # already wireless
        ips = await self.device_manager.get_device_wifi_ips(usb, attempts=3)
        self.transport_switching = True
        quiesced = False
        try:
            if await self._adb_tcp_port(usb) == port:
                wireless = await self._connect_wireless(ips, port)
                if wireless:
                    await self.switch_transport(wireless)
                    return wireless
            await self.supervisor.stop()
            await self.window_manager.quiesce_for_transport_switch()
            quiesced = True
            await self.adb.tcpip(port, serial=usb)
            await self._wait_for_device(usb, timeout_s=8.0)  # adbd back on USB (cable still in)
            ips = ips or await self.device_manager.get_device_wifi_ips(usb, attempts=4)
            wireless = await self._connect_wireless(ips, port)
            if not wireless:
                raise TransportSwitchError(
                    "Kablosuz bağlantı doğrulanamadı — USB kablosunu ÇIKARMAYIN. Telefon ile bilgisayarın aynı ağda "
                    "olduğundan ve güvenlik duvarının 5555 portunu engellemediğinden emin olun.",
                    code="unverified",
                )
            await self.switch_transport(wireless)
            return wireless
        except BaseException:
            if quiesced and self.serial == usb:
                # Still on USB: bring the parked windows back here and resume supervision.
                with contextlib.suppress(Exception):
                    await self._wait_for_device(usb, timeout_s=5.0)
                    await self.window_manager.rebuild_after_transport_switch()
                with contextlib.suppress(Exception):
                    await self.supervisor.start(usb, self.android_id)
            raise
        finally:
            self.transport_switching = False

    async def switch_to_app(self) -> str:
        async with self._switching:
            return await self._switch_to_app()

    async def _switch_to_app(self) -> str:
        """The session, windows included, onto the encrypted line of OpenDeX's phone app: from the cable or from another wireless
        link. adb runs inside that line and ends at the phone's own adbd, so adbd has to listen: on its encrypted port where
        Android's wireless debugging is on, otherwise on 5555, which then carries nothing over the network itself. Opening 5555 needs the
        cable once per start of the phone. Raises TransportSwitchError; the session is then where it was."""
        before, android_id = self.serial, self.android_id
        if before is None or android_id is None:
            raise TransportSwitchError("Bağlı cihaz yok.", code="no_device")
        if is_through_app(before):
            return before
        if not self.companion.can_tunnel(android_id):
            raise TransportSwitchError("Telefon uygulaması eşleşmiş değil.", code="app_missing")
        self.transport_switching = True
        quiesced = False
        try:
            listed = self.device_manager.current()
            over = before if any(d.serial == before and d.state == DeviceState.DEVICE for d in listed) else None
            # Over a link that is down nothing can be asked or opened: only an app on the phone's screen still helps.
            port = await self._adb_listens_on(before) if over else PLAIN_PORT
            if port is None:
                if is_wireless(before):
                    raise TransportSwitchError("Kabloyu bir kez takın.", code="needs_cable")
                await self.supervisor.stop()
                await self.window_manager.quiesce_for_transport_switch()
                quiesced = True
                port = PLAIN_PORT
                await self.adb.tcpip(port, serial=before)
                await self._wait_for_device(before, timeout_s=8.0)
            serial = await self._connect_through_app(android_id, port, over)
            await self.switch_transport(serial)
            if is_wireless(before):
                with contextlib.suppress(Exception):
                    await self.adb.disconnect(before)      # nothing goes over the open network any more
            return serial
        except BaseException:
            if self.serial == before:
                await self.companion.close_tunnel(android_id)
            if quiesced and self.serial == before:
                with contextlib.suppress(Exception):
                    await self._wait_for_device(before, timeout_s=5.0)
                    await self.window_manager.rebuild_after_transport_switch()
                with contextlib.suppress(Exception):
                    await self.supervisor.start(before, android_id)
            raise
        finally:
            self.transport_switching = False

    async def connect_through_app(self, android_id: str, *, by_itself: bool = False) -> str:
        """A phone that no adb connection reaches, but whose app is open: adbd still listens since the last session, or it does not.
        ``by_itself``: nobody asked for it (wireless/auto_connect.py), so a "disconnect" pressed meanwhile counts."""
        async with self._app_line:                 # the user presses "reconnect" while it is already on its way
            return await self._by_app(android_id, by_itself)

    async def _by_app(self, android_id: str, by_itself: bool) -> str:
        if self.serial is not None and self.android_id == android_id:
            return await self.switch_to_app()
        try:
            serial = await self._connect_through_app(android_id, PLAIN_PORT, None)
            if by_itself and self.auto_connect_paused:
                await self.adb.disconnect(serial)
                raise TransportSwitchError("Bağlantı bu arada kesildi.", code="cancelled")
            await self.connect_device(serial)
        except BaseException:
            if self.android_id != android_id:
                await self.companion.close_tunnel(android_id)
            raise
        return serial

    async def _connect_through_app(self, android_id: str, port: int, over: str | None) -> str:
        try:
            serial = await self.companion.open_tunnel(android_id, port, over)
        except (NotNow, RemoteError) as exc:
            raise TransportSwitchError("Telefon uygulamasına ulaşılamadı.", code=exc.code) from exc
        local = int(serial.rpartition(":")[2])
        for attempt in range(3):
            with contextlib.suppress(Exception):
                if any(d.serial == serial and d.state != DeviceState.DEVICE for d in await self.device_manager.list_devices()):
                    # Left over from an earlier line (this program or the control process was restarted): adb would only say
                    # "already connected" and never greet the phone again.
                    await self.adb.disconnect(serial)
            with contextlib.suppress(Exception):
                await self.adb.connect("127.0.0.1", local, timeout_s=5.0)
                if await self._wait_for_device(serial, timeout_s=4.0):
                    if await self.device_manager.get_android_id(serial) == android_id:
                        return serial
                    break
            await asyncio.sleep(0.4 * (attempt + 1))
        with contextlib.suppress(Exception):
            await self.adb.disconnect(serial)
        if android_id not in self.companion.apps_here():
            # The line itself went away meanwhile: that says nothing about adbd, and the app comes back by itself.
            raise TransportSwitchError("Telefon uygulamasının hattı kesildi.", code="app_silent")
        raise TransportSwitchError("Telefon adb'ye yanıt vermedi; kabloyu bir kez takın.", code="needs_cable")

    async def connect_added(self, phone: str) -> str:
        """A phone that was added by QR code a moment ago: its windows come here through its app, without a further step where that is
        possible. ``needs_cable``: adbd listens to nobody since the phone's last start. Then the cable is waited for, and with it the
        session goes on by itself inside the encrypted line (`goes_on_in_the_app`)."""
        async with self._app_line:
            self._added = None
            try:
                return await self._connect_added(phone)
            except TransportSwitchError as exc:
                if exc.code == "needs_cable":
                    self._added = phone, time.monotonic() + CABLE_WAIT_S
                    self.auto_connect_paused = False      # adding a phone is a wish to connect it
                raise

    async def _connect_added(self, phone: str) -> str:
        companion = self.companion
        if self.serial is not None and not companion.android_id_of(phone):
            await companion.recognize(self.android_id)
        known = companion.android_id_of(phone)
        if known:
            return await self._by_app(known, by_itself=False)
        if self.serial is not None:
            raise TransportSwitchError("Başka bir telefon bağlı.", code="other_phone")
        try:
            serial = await companion.open_tunnel_of(phone, PLAIN_PORT)
        except (NotNow, RemoteError) as exc:
            raise TransportSwitchError("Telefon uygulamasına ulaşılamadı.", code=exc.code) from exc
        try:
            await companion.name(phone, await self._who_is_behind(serial))
            await self.connect_device(serial)
        except BaseException:
            if self.serial != serial:
                with contextlib.suppress(Exception):
                    await self.adb.disconnect(serial)
                await companion.close_tunnel_of(phone)
            raise
        return serial

    async def _who_is_behind(self, serial: str) -> str:
        """ANDROID_ID of the phone at the end of a new line. One that has never seen this PC asks its user first."""
        local, asks = int(serial.rpartition(":")[2]), False
        began, dialled = time.monotonic(), -DIAL_AGAIN_S
        while (now := time.monotonic()) - began < (ALLOW_S if asks else ANSWER_S):
            state = next((d.state for d in await self.device_manager.list_devices() if d.serial == serial), None)
            if state == DeviceState.DEVICE:
                return await self.device_manager.get_android_id(serial)
            if state == DeviceState.UNAUTHORIZED:
                asks = True
            elif now - dialled >= DIAL_AGAIN_S:      # a greeting takes its time
                dialled = now
                with contextlib.suppress(Exception):
                    if state is not None:
                        await self.adb.disconnect(serial)
                    await self.adb.connect("127.0.0.1", local, timeout_s=3.0)
            await asyncio.sleep(0.4)
        if asks:
            raise TransportSwitchError("Telefonda izin verilmedi.", code="allow_on_phone")
        raise TransportSwitchError("Telefon adb'ye yanıt vermedi; kabloyu bir kez takın.", code="needs_cable")

    async def goes_on_in_the_app(self) -> None:
        """The cable that an added phone was waiting for is there, and the phone has been recognized by it."""
        added = self._added
        if added is None or self.serial is None or is_wireless(self.serial):
            return
        phone, until = added
        if time.monotonic() < until and self.companion.android_id_of(phone) != self.android_id:
            return
        self._added = None
        if time.monotonic() < until:
            async with self._app_line:
                await self.switch_to_app()

    async def _redial_app(self, serial: str) -> None:
        """The encrypted line was gone for a moment. The app comes back by itself; adb is told to, and a control process that has been
        restarted meanwhile hears again that the line is wanted. adb keeps a line on which nobody ever answered as "offline" and says
        "already connected" to every new wish, so such a one is hung up first."""
        android_id = self.android_id
        if android_id is None or not is_through_app(serial):
            return
        try:
            if self._is_silent(serial):
                log.info("[ADB App] %s is offline and stays so: dialled anew", serial)
                await self.adb.disconnect(serial)
            if await self.companion.renew_tunnel(android_id):
                await self.adb.connect("127.0.0.1", int(serial.rpartition(":")[2]), timeout_s=3.0)
        except Exception as exc:  # noqa: BLE001: the supervisor asks again
            log.debug("[ADB App] %s not back yet: %s", serial, exc)

    def _is_silent(self, serial: str) -> bool:
        """Listed as offline for longer than a greeting takes. Asked every moment or two while the line is down."""
        now, seen = time.monotonic(), self._app_silent
        if not any(d.serial == serial and d.state == DeviceState.OFFLINE for d in self.device_manager.current()):
            self._app_silent = None
            return False
        since = seen[0] if seen is not None and now - seen[1] < DIAL_AGAIN_S else now
        self._app_silent = since, now
        if now - since < DIAL_AGAIN_S:
            return False
        self._app_silent = None
        return True

    async def _adb_listens_on(self, serial: str) -> int | None:
        for name in ("service.adb.tls.port", "service.adb.tcp.port"):
            with contextlib.suppress(Exception):
                port = int((await self.adb.shell(f"getprop {name}", serial=serial, timeout_s=2.0)).strip())
                if port > 0:
                    return port
        return None

    async def _adb_tcp_port(self, serial: str) -> int | None:
        with contextlib.suppress(Exception):
            return int((await self.adb.shell("getprop service.adb.tcp.port", serial=serial, timeout_s=2.0)).strip())
        return None

    async def _opendex_tcp_port(self, serial: str) -> int | None:
        """The password-less port `adb tcpip` left open, as seen through `serial`; None when there is none, or when the link is
        on another port (Android's own wireless debugging: pairing code, TLS — never touched)."""
        port = await self._adb_tcp_port(serial)
        if not port or port <= 0:
            return None
        if ":" in serial and not is_through_app(serial) and serial.rpartition(":")[2] != str(port):
            return None
        return port

    async def tcpip_exit_question(self) -> int | None:
        """The port the user must be asked about before leaving, or None when there is nothing to ask."""
        if self.serial is None:
            return None
        if (await settings_db.get_project_settings()).adb_tcpip_on_exit != "ask":
            return None
        return await self._opendex_tcp_port(self.serial)

    async def close_tcpip(self, serial: str, *, reason: str) -> bool:
        """Closes the password-less port `adb tcpip` opened on the phone (`adb usb`: adbd stops listening on TCP and restarts in USB
        mode) once nobody needs it any more — it asks for no password, so it is not left open for the next stranger on the network.
        The user's answer decides, then the setting (`adb_tcpip_on_exit`; "ask" with nobody to ask closes). Only a plain-TCP port.
        Best effort — never raises. True when the restart was sent.

        Over a Wi-Fi link the restart ends that link (an error answer is the normal outcome); over USB the session's own
        scrcpy servers die with adbd, so callers use it only where no window is left (a session that ended, the backend's exit,
        the start of a new bind)."""
        try:
            choice = self.tcpip_exit_choice
            if choice is None:
                choice = (await settings_db.get_project_settings()).adb_tcpip_on_exit != "keep"
            if not choice:
                return False
            port = await self._opendex_tcp_port(serial)
            if port is None:
                return False
            try:
                await self.adb.usb(serial=serial)
            except Exception as exc:                             # noqa: BLE001 — the transport dies with the restart
                log.debug("[ADB Wireless] adb usb (%s) cevabı: %s", serial, exc)
            log.info("🔒 [ADB Wireless] %s: şifresiz %d kapısı kapatıldı (%s)", serial, port, reason)
            return True
        except Exception as exc:                                 # noqa: BLE001
            log.debug("[ADB Wireless] %s: 5555 kapatılamadı (%s): %s", serial, reason, exc)
            return False

    async def _close_stale_tcpip_on_bind(self, serial: str) -> None:
        """A USB bind finds the port still open (a session that ended without closing it: a crash, a kill, a switch back to the
        cable): closed now, before any window exists to be disturbed by adbd's restart. A new session starts here, so the answer
        given for the previous one is used up."""
        if is_wireless(serial):
            self.tcpip_exit_choice = None
            return
        closed = await self.close_tcpip(serial, reason="bind")
        self.tcpip_exit_choice = None
        if closed:
            await self._wait_for_device(serial, timeout_s=8.0)

    async def _wait_for_device(self, serial: str, timeout_s: float) -> bool:
        """True once `adb devices` lists `serial` as `device` (polled every 250 ms)."""
        deadline = time.monotonic() + timeout_s
        while True:
            with contextlib.suppress(Exception):
                devices = await self.device_manager.list_devices()
                if any(d.serial == serial and d.state == DeviceState.DEVICE for d in devices):
                    return True
            if time.monotonic() >= deadline:
                return False
            await asyncio.sleep(0.25)

    async def _connect_wireless(self, ips: list[str], port: int) -> str | None:
        """First candidate that becomes a `device` over TCP and is THIS phone (same ANDROID_ID) — a gateway/hotspot
        guess may well be another device. adbd needs a moment to listen after a restart: each gets 3 attempts."""
        from ..device.network_utils import get_windows_gateway_ip

        fallbacks = [await get_windows_gateway_ip(timeout_s=2.0), HOTSPOT_DEFAULT_IP]
        for ip in dict.fromkeys([*ips, *(f for f in fallbacks if f)]):
            serial = f"{ip}:{port}"
            for attempt in range(3):
                try:
                    await self.adb.connect(ip, port, timeout_s=5.0)
                except Exception as exc:
                    log.info("[ADB Wireless] %s bağlanamadı (%d/3): %s", serial, attempt + 1, exc)
                    await asyncio.sleep(0.6)
                    continue
                if await self._wait_for_device(serial, timeout_s=4.0):
                    same = await self.device_manager.get_android_id(serial) == self.android_id
                    if same:
                        log.info("[ADB Wireless] %s doğrulandı (device, aynı ANDROID_ID)", serial)
                        return serial
                    log.warning("[ADB Wireless] %s başka bir cihaz — atlanıyor", serial)
                with contextlib.suppress(Exception):
                    await self.adb.disconnect(serial)
                break
        return None

    async def connect_and_activate(self, ip: str, port: int):
        """Connects to ip:port and makes it the active session: bind_device if
        no session was active, switch_transport (clean handover, no leaked
        background services — see Cihaz Geçiş Planı §2.5/§8.4) otherwise.
        Shared by the manual-IP pairing endpoint and the Known Devices
        'reconnect' endpoint so this policy lives in exactly one place."""
        device = await self.pairing.connect_manual(ip, port)
        if self.serial != device.serial:
            if self.serial:
                await self.switch_transport(device.serial)
            else:
                await self.bind_device(device.serial)
        self.auto_connect_paused = False  # connecting to an address is the user's own choice (see connect_device)
        return device
