"""Wireless Debugging pairing.

First-time pairing renders an AOSP/Android Studio-compatible QR payload; the phone
scans it under Settings → Developer options → Wireless debugging → "Pair with QR".
After TLS pairing completes the host key is durably trusted — the same mental model
as the one-time USB RSA prompt. Manual IP entry stays as the safety net for hotspot
setups where mDNS multicast is unreliable.
"""
from __future__ import annotations

import asyncio
import logging
import re
import secrets
import string
from typing import Awaitable, Callable

from pydantic import BaseModel

from ..schemas import DeviceInfo
from ..device.adb import Adb
from ..device.device_manager import DeviceManager
from .mdns_discovery import MdnsDiscovery, PairingEndpoint

log = logging.getLogger(__name__)

_SERVICE_PREFIX = "opendex"
PAIRING_TTL_S = 300.0          # turning on developer options on the phone easily takes two minutes
CONNECT_AFTER_SCAN_S = 45.0    # after the scan: the phone advertises its connect port and answers
ADVERT_WAIT_S = 8.0            # after a pairing code: how long the connect port is looked for before the user is asked for it


class QrPayload(BaseModel):
    service_name: str
    password: str
    text: str  # rendered into a QR code by frontend QrPairing.jsx
    expires_in_s: int = int(PAIRING_TTL_S)


def generate_pairing_qr() -> QrPayload:
    """AOSP format: WIFI:T:ADB;S:<service>;P:<password>;;  (studio uses the same)."""
    suffix = "".join(secrets.choice(string.ascii_lowercase + string.digits) for _ in range(8))
    service = f"{_SERVICE_PREFIX}-{suffix}"
    password = "".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(12))
    return QrPayload(
        service_name=service,
        password=password,
        text=f"WIFI:T:ADB;S:{service};P:{password};;",
    )


def same_phone(pairing_ip: str, pair_answer: str) -> Callable[[PairingEndpoint], bool]:
    """Is a connect advert the phone just paired? By address, or by the id adb answers with ("[guid=adb-…]"), which is also the
    advert's name. Another phone's advert is never taken for it."""
    found = re.search(r"guid=([^\]\s]+)", pair_answer or "")
    guid = found.group(1) if found else None
    return lambda ep: ep.ip == pairing_ip or bool(guid and ep.name.startswith(guid))


async def _no_state(state: str, **detail) -> None:
    """Nobody is watching."""


class PairingListener:
    def __init__(self, adb: Adb, mdns: MdnsDiscovery, devices: DeviceManager) -> None:
        self._adb = adb
        self._mdns = mdns
        self._devices = devices

    async def start_pairing_listener(
        self,
        payload: QrPayload,
        on_paired: Callable[[DeviceInfo], Awaitable[None]],
        on_state: Callable[..., Awaitable[None]] = _no_state,
        timeout_s: float = PAIRING_TTL_S,
        connect_timeout_s: float = CONNECT_AFTER_SCAN_S,
    ) -> None:
        """Waits for the phone's ``_adb-tls-pairing._tcp`` advert carrying the QR code's service name, pairs, then connects to
        that phone. `on_state` is told each step (never the password): waiting → scanned → connected, or expired / failed.
        Nothing is connected before the code was scanned: this listener is not a way for a phone to come back by itself."""
        log.info("[Wireless Pairing] listening for QR service '%s' (%.0fs)", payload.service_name, timeout_s)
        scanned: asyncio.Future[PairingEndpoint] = asyncio.get_running_loop().create_future()

        async def _on_pairing_endpoint(ep: PairingEndpoint) -> None:
            if payload.service_name in ep.name and not scanned.done():
                scanned.set_result(ep)

        await on_state("waiting")
        browse = asyncio.create_task(self._mdns.listen_for_pairing(_on_pairing_endpoint), name="mdns-pairing")
        try:
            ep = await asyncio.wait_for(scanned, timeout_s)
        except asyncio.TimeoutError:
            log.warning(
                "[Windows Firewall / mDNS Uyarısı ⚠️] QR eşleştirme zaman aşımına uğradı (%.0fs). "
                "Eğer telefonla QR kodu tarattıysanız ve bağlantı başlamadıysa: Windows Güvenlik Duvarı "
                "veya modeminiz mDNS (UDP 5353) paketlerini engelliyor olabilir. "
                "Çözüm: Telefonda 'Cihazı eşleme koduyla eşle' seçeneğini kullanın (mDNS gerektirmez).",
                timeout_s,
            )
            await on_state("expired")
            return
        finally:
            browse.cancel()

        log.info("[Wireless Pairing] phone scanned the code: %s:%d, pairing", ep.ip, ep.port)
        await on_state("scanned")
        try:
            answer = await self._adb.pair(ep.ip, ep.port, payload.password)
        except Exception as exc:  # noqa: BLE001: told to the user, who can ask for a new code
            log.warning("[Wireless Pairing] pairing with %s:%d failed: %s", ep.ip, ep.port, exc)
            await on_state("failed", reason="pair")
            return
        try:
            device = await self._wait_for_wireless_device(connect_timeout_s, same_phone(ep.ip, answer))
        except asyncio.TimeoutError:
            log.warning("[Wireless Pairing] paired, but %s did not become reachable within %.0fs", ep.ip, connect_timeout_s)
            await on_state("failed", reason="connect")
            return
        log.info("[Wireless Pairing] Device successfully paired and bound: %s", device.serial)
        await on_state("connected")
        await on_paired(device)

    async def _wait_for_wireless_device(self, timeout_s: float, is_it: Callable[[PairingEndpoint], bool]) -> DeviceInfo:
        """After pairing, the phone advertises ``_adb-tls-connect._tcp``; the first
        successful `adb connect` ends the wait."""
        connected: asyncio.Future[DeviceInfo] = asyncio.get_running_loop().create_future()

        async def _on_connect_endpoint(ep: PairingEndpoint) -> None:
            if connected.done() or not is_it(ep):
                return
            try:
                log.info("[Wireless Pairing] Connect advert seen: %s:%d -> running adb connect...", ep.ip, ep.port)
                await self._adb.connect(ep.ip, ep.port)
                device = await self._devices.wait_for_device(
                    serial=f"{ep.ip}:{ep.port}", timeout_s=10
                )
                if not connected.done():
                    connected.set_result(device)
            except Exception as exc:  # keep listening for further adverts
                log.debug("[Wireless Pairing] connect attempt to %s:%d failed: %s", ep.ip, ep.port, exc)

        listen_task = asyncio.create_task(
            self._mdns.listen_for_devices(_on_connect_endpoint), name="mdns-connect"
        )
        try:
            return await asyncio.wait_for(connected, timeout=timeout_s)
        finally:
            listen_task.cancel()

    async def connect_manual(self, ip: str, port: int) -> DeviceInfo:
        """Safety net when mDNS discovery fails."""
        log.info("[Wireless Pairing] Manual connect requested to %s:%d", ip, port)
        await self._adb.connect(ip, port)
        device = await self._devices.wait_for_device(serial=f"{ip}:{port}", timeout_s=15)
        log.info("[Wireless Pairing] Manual connect successful: %s", device.serial)
        return device

    async def pair_with_code(self, ip: str, port: int, pairing_code: str) -> str:
        """mDNS-independent pairing fallback — mirrors Android Studio's own "Pair
        using pairing code" dialog (`adb pair ip:port code`) exactly.

        Use when mDNS discovery of ``_adb-tls-pairing._tcp`` never completes
        (unreliable multicast on some networks/hotspots/VPNs/firewalls), so the QR
        flow silently stalls. This talks to the phone's PAIRING port directly and
        does not depend on any network discovery. After it succeeds, the phone is
        durably trusted; `connect_port_of` finds the CONNECT port (not this one), or the user types it.
        Returns adb's answer, which names the phone.
        """
        log.info("[Wireless Pairing] Pairing with 6-digit code requested for %s:%d", ip, port)
        answer = await self._adb.pair(ip, port, pairing_code)
        log.info("[Wireless Pairing] adb pair completed for %s:%d", ip, port)
        return answer

    async def connect_port_of(self, ip: str, pair_answer: str, timeout_s: float = ADVERT_WAIT_S) -> PairingEndpoint | None:
        """Where the phone just paired can be connected to, from its own advert; None where mDNS does not get through."""
        return await self._mdns.wait_for_endpoint(same_phone(ip, pair_answer), timeout_s)
