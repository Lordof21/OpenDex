"""Connects a phone the user already paired, by itself, when it shows up on the network.

What it may do is narrow on purpose:

* only TLS wireless debugging (`_adb-tls-connect` adverts). The password-less 5555 port is never opened from here;
* only when there is no guessing: exactly one paired phone is remembered and exactly one phone advertises itself;
* never while the user has disconnected (`auto_connect_paused`), never with the setting off.

It also follows a phone whose session is LOST and that came back under another port (wireless debugging picks a new port
every time it is switched on): the old address never answers again, so the session is moved to the new one with its windows.
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from typing import TYPE_CHECKING, Callable, Iterable

from ..device.adb import is_wireless
from ..events import cancel_and_wait
from ..schemas import DeviceState, KnownDevice
from ..storage import settings_db
from .mdns_discovery import PairingEndpoint

if TYPE_CHECKING:
    from ..bootstrap.context import AppContext

log = logging.getLogger(__name__)

RETRY_AFTER_S = (5.0, 15.0, 30.0, 60.0)
MAX_ATTEMPTS = 5          # after these only a NEW advert is tried
LOOK_EVERY_S = 10.0       # changes wake the loop; this only covers what carries no event (the setting, a forgotten phone)


def sole_paired(known: Iterable[KnownDevice]) -> KnownDevice | None:
    """The one paired phone, or None: with two, an advert cannot be told apart without connecting."""
    paired = [d for d in known if d.wireless_debugging_paired]
    return paired[0] if len(paired) == 1 else None


def sole_endpoint(live: list[PairingEndpoint]) -> PairingEndpoint | None:
    return live[0] if len(live) == 1 else None


class RetryPlan:
    """When an endpoint may be tried: at once the first time, then after growing pauses, then only if it changed."""

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._endpoint: PairingEndpoint | None = None
        self._failures = 0
        self._next_at = 0.0

    def due(self, endpoint: PairingEndpoint) -> bool:
        if endpoint != self._endpoint:
            self._endpoint, self._failures, self._next_at = endpoint, 0, 0.0
        return self._failures < MAX_ATTEMPTS and self._clock() >= self._next_at

    def failed(self) -> None:
        self._next_at = self._clock() + RETRY_AFTER_S[min(self._failures, len(RETRY_AFTER_S) - 1)]
        self._failures += 1

    def reset(self) -> None:
        self._endpoint, self._failures, self._next_at = None, 0, 0.0

    def wait_s(self) -> float:
        if self._endpoint is None or self._failures >= MAX_ATTEMPTS:
            return LOOK_EVERY_S
        return min(LOOK_EVERY_S, max(0.1, self._next_at - self._clock()))


class WirelessAutoConnect:
    def __init__(self, ctx: "AppContext") -> None:
        self._ctx = ctx
        self._plan = RetryPlan()
        self._wake = asyncio.Event()
        self._task: asyncio.Task | None = None
        self.looking_for: str | None = None   # the phone's name while it is being waited for (the UI shows it)

    def start(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._loop(), name="wireless-auto-connect")

    async def stop(self) -> None:
        await cancel_and_wait(self._task)
        self._task = None

    def wake(self) -> None:
        self._wake.set()

    async def _loop(self) -> None:
        while True:
            try:
                await self.tick()
            except Exception:
                log.exception("[Wireless auto] round failed; the loop goes on")
            with contextlib.suppress(asyncio.TimeoutError):
                await asyncio.wait_for(self._wake.wait(), self._plan.wait_s())
            self._wake.clear()

    async def tick(self) -> None:
        phone = await self._wanted()
        self._show(phone)
        if phone is None:
            return
        endpoint = sole_endpoint(self._ctx.mdns.get_live_connect_endpoints())
        if endpoint is None or self._ctx.serial == f"{endpoint.ip}:{endpoint.port}" or not self._plan.due(endpoint):
            return
        log.info("[Wireless auto] paired phone seen at %s:%d, connecting", endpoint.ip, endpoint.port)
        try:
            device = await self._ctx.pairing.connect_manual(endpoint.ip, endpoint.port)
            if self._ctx.auto_connect_paused:   # the user pressed "stop" (or disconnected) while adb was connecting
                await self._ctx.adb.disconnect(device.serial)
                return
            await self._ctx.connect_device(device.serial)
        except Exception as exc:  # noqa: BLE001: tried again after a pause
            self._plan.failed()
            log.info("[Wireless auto] %s:%d did not connect: %s", endpoint.ip, endpoint.port, exc)
        else:
            self._plan.reset()
            self._show(None)

    async def _wanted(self) -> KnownDevice | None:
        """The phone to connect now, or None when there is nothing to do or nothing we may do."""
        ctx = self._ctx
        if ctx.auto_connect_paused or ctx.transport_switching or ctx.adb_setup.state != "ok":
            return None
        phase = ctx.session_phase()
        if phase not in (None, "lost"):
            return None
        if phase is None and any(d.state == DeviceState.DEVICE for d in ctx.device_manager.current()):
            return None   # a phone is already there: the bootstrap loop binds it
        if not (await settings_db.get_project_settings()).auto_connect_wireless:
            return None
        phone = sole_paired(await settings_db.get_known_devices())
        if phase == "lost" and (phone is None or phone.android_id != ctx.android_id or not is_wireless(ctx.serial or "")):
            return None   # a pulled cable is not answered by moving to Wi-Fi: only a lost Wi-Fi link is followed
        return phone

    def _show(self, phone: KnownDevice | None) -> None:
        name = (phone.alias or phone.model or "").replace("_", " ").strip() or None if phone and self._ctx.serial is None else None
        if name != self.looking_for:
            self.looking_for = name
            self._ctx.device_state_changed()
