"""Wireless pairing, QR generation, and mDNS discovery endpoints."""
from __future__ import annotations

import contextlib
import logging
import time
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.api.deps import ApiProblem, AppContextDep
from app.device.network_assessment import NetworkAssessment, assess_network
from app.device.network_utils import get_windows_gateway_ip
from app.schemas import DeviceInfo, DeviceState, HostName
from app.wireless.qr_pairing import QrPayload, generate_pairing_qr

log = logging.getLogger(__name__)
router = APIRouter()


class ManualPairRequest(BaseModel):
    ip: HostName
    port: int = Field(ge=1, le=65535)


class ManualPairCodeRequest(BaseModel):
    ip: HostName
    port: int = Field(ge=1, le=65535)
    pairing_code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")


@router.post("/pairing/qr", response_model=QrPayload)
async def create_pairing_qr(ctx: AppContextDep):
    """Generates a secure QR payload and spawns an mDNS TLS pairing listener."""
    payload = generate_pairing_qr()
    ctx.pairing_listener_task = ctx.spawn_pairing_listener(payload)
    return payload


@router.post("/pairing/manual", response_model=DeviceInfo)
async def pair_manual(body: ManualPairRequest, ctx: AppContextDep):
    """mDNS güvenlik ağı — hotspot multicast'i güvenilmez olduğunda elle IP:port."""
    try:
        return await ctx.connect_and_activate(body.ip, body.port)
    except Exception as exc:
        log.warning(
            "manual pairing to %s:%d failed: %s "
            "(eşleştirme portu mu girildi? cihaz daha önce QR ile eşleştirildi mi?)",
            body.ip, body.port, exc,
        )
        raise ApiProblem(502, "connect_failed", f"Bağlantı başarısız: {exc}", reason=str(exc)) from exc


@router.get("/pairing/detected-ip")
async def get_detected_ip(ctx: AppContextDep):
    """Detects the phone's IP directly from an attached device or Windows gateway."""
    if ctx.serial:
        try:
            dev_ip = await ctx.device_manager.get_device_wifi_ip(ctx.serial)
            if dev_ip:
                return {"ip": dev_ip}
        except Exception:
            pass
    try:
        devs = await ctx.device_manager.list_devices()
        for d in devs:
            if d.state == DeviceState.DEVICE:
                dev_ip = await ctx.device_manager.get_device_wifi_ip(d.serial)
                if dev_ip:
                    return {"ip": dev_ip}
    except Exception:
        pass
    gw = await get_windows_gateway_ip()
    return {"ip": gw}


@router.get("/pairing/network-assessment", response_model=NetworkAssessment)
async def get_network_assessment(ctx: AppContextDep):
    """Is the network the PC and the phone are on one where the password-less `adb tcpip 5555` mode is a bad idea? The
    interface asks this BEFORE switching to Wi-Fi (devices/wifiSafety). Looks at who hosts the network, how many other devices
    are on it and what Windows / the radio say about it; returns a verdict with reason CODES the UI words. Never fails: what
    cannot be read comes back as an honest `unmeasured` caution."""
    phone_ips: list[str] = []
    if ctx.serial:
        with contextlib.suppress(Exception):
            phone_ips = await ctx.device_manager.get_device_wifi_ips(ctx.serial)
    profile = getattr(ctx.window_manager, "_profile", None)
    return await assess_network(phone_ips, getattr(profile, "android_api", None))


class PairCodeResult(BaseModel):
    ok: bool = True
    # "connected": the session is up · "needs_port": paired, but the phone's connect port could not be seen on the network
    # (mDNS blocked) or did not answer; POST /pairing/manual with the port the phone shows finishes it.
    status: Literal["connected", "needs_port"]


@router.post("/pairing/pair-code", response_model=PairCodeResult)
async def pair_with_code(body: ManualPairCodeRequest, ctx: AppContextDep):
    """mDNS bağımsız eşleştirme — QR akışı `_adb-tls-pairing._tcp` yayınını hiç
    almadığında (güvenlik duvarı/VPN/hotspot multicast engeli) kullanılan yedek. Eşleşince aynı telefonun bağlantı portu
    ağdaki yayınından okunur ve bağlanılır; yayın görülmezse portu kullanıcı yazar (`needs_port`)."""
    try:
        answer = await ctx.pairing.pair_with_code(body.ip, body.port, body.pairing_code)
        # adb pair succeeding IS the TLS wireless-debugging handshake — link it
        # to whatever connects to this ip next (pair_manual, seconds later in
        # the UI flow) so _remember_device can mark wireless_debugging_paired.
        ctx._last_wireless_pairing = (body.ip, time.time())
    except Exception as exc:
        log.warning(
            "manual pair-code eşleştirme %s:%d için başarısız: %s",
            body.ip, body.port, exc,
        )
        raise ApiProblem(502, "pair_failed", f"Eşleştirme başarısız: {exc}", reason=str(exc)) from exc
    endpoint = await ctx.pairing.connect_port_of(body.ip, answer)
    if endpoint is None:
        return PairCodeResult(status="needs_port")
    ctx._last_wireless_pairing = (endpoint.ip, time.time())
    try:
        await ctx.connect_and_activate(endpoint.ip, endpoint.port)
    except Exception as exc:
        log.warning("[Wireless Pairing] eşleşti ama %s:%d bağlanmadı: %s", endpoint.ip, endpoint.port, exc)
        return PairCodeResult(status="needs_port")
    return PairCodeResult(status="connected")
