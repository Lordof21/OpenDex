"""Connects a phone the user already paired, by itself, when it shows up on the network.

What it may do is narrow on purpose:

* only encrypted ways: TLS wireless debugging (`_adb-tls-connect` adverts), or the line of OpenDeX's phone app once that app has
  come to this PC. The password-less 5555 port is never opened from here;
* only when there is no guessing: exactly one paired phone is remembered and exactly one phone advertises itself
  (or exactly one paired app is there, which has proven who it is);
* never while the user has disconnected (`auto_connect_paused`), never with the setting off.

It also follows a phone whose session is LOST and that came back under another port (wireless debugging picks a new port
every time it is switched on): the old address never answers again, so the session is moved to the new one with its windows.
A session on a cable that stays away goes on through the phone's app, when that is here: nobody should have to disconnect and connect.
"""
from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from collections.abc import Hashable
from typing import TYPE_CHECKING
from collections.abc import Callable, Iterable

from ..device.adb import is_through_app, is_wireless
from ..device.usb_presence import phone_on_usb
from ..events import cancel_and_wait
from ..schemas import DeviceState, KnownDevice
from ..storage import settings_db
from .mdns_discovery import PairingEndpoint

if TYPE_CHECKING:
    from ..bootstrap.context import AppContext

log = logging.getLogger(__name__)

RETRY_AFTER_S = (5.0, 15.0, 30.0, 60.0)
MAX_ATTEMPTS = 5          # after these only a NEW advert is tried
CABLE_BACK_S = 10.0       # the cable is in, and adb is what has lost the phone: the supervisor restarts adb first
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
        self._endpoint: Hashable | None = None
        self._failures = 0
        self._next_at = 0.0

    def due(self, endpoint: Hashable) -> bool:
        if endpoint != self._endpoint:
            self._endpoint, self._failures, self._next_at = endpoint, 0, 0.0
        return not self.gave_up and self._clock() >= self._next_at

    def failed(self) -> None:
        self._next_at = self._clock() + RETRY_AFTER_S[min(self._failures, len(RETRY_AFTER_S) - 1)]
        self._failures += 1

    @property
    def gave_up(self) -> bool:
        return self._failures >= MAX_ATTEMPTS

    def give_up(self) -> None:
        self._failures = MAX_ATTEMPTS

    def reset(self) -> None:
        self._endpoint, self._failures, self._next_at = None, 0, 0.0

    def wait_s(self) -> float:
        if self._endpoint is None or self.gave_up:
            return LOOK_EVERY_S
        return min(LOOK_EVERY_S, max(0.1, self._next_at - self._clock()))


class WirelessAutoConnect:
    def __init__(self, ctx: AppContext) -> None:
        self._ctx = ctx
        self._plan = RetryPlan()
        self._app_plan = RetryPlan()
        self._in_vain = 0                     # so many times an app came and could not carry adb; MAX_ATTEMPTS: it is not called again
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
                await asyncio.wait_for(self._wake.wait(), min(self._plan.wait_s(), self._app_plan.wait_s()))
            self._wake.clear()

    async def tick(self) -> None:
        if self._ctx.session_phase() not in (None, "lost"):
            self._in_vain = 0
        may = await self._may_connect()
        await self._ctx.companion.want(await self._wanted_apps() if may else {})
        if not may:
            self._show(None)
            return
        phone = await self._wanted()
        self._show(phone)
        if phone is None or not await self._follow_advert():
            await self._follow_app()

    async def _wanted_apps(self) -> dict[str, list[str]]:
        """Phones whose app shall come to this PC, with their last address. None when that led to nothing: only a cable helps, and a call wakes the phone."""
        ctx = self._ctx
        if self._in_vain >= MAX_ATTEMPTS:
            return {}
        phones = {d.android_id: [d.last_known_ip] if d.last_known_ip else [] for d in await settings_db.get_known_devices()
                  if ctx.companion.can_tunnel(d.android_id)}
        if ctx.session_phase() == "lost":
            phones = {a: places for a, places in phones.items() if a == ctx.android_id}
        return phones

    async def _follow_app(self) -> None:
        """The phone's app has come to this PC: adb goes through its encrypted line. It needs adbd to listen, which ends with a
        restart of the phone; then only a cable helps, and nothing is tried again before the app comes anew."""
        ctx = self._ctx
        here = ctx.companion.apps_here()
        if len(here) != 1:
            self._app_plan.reset()
            return
        (android_id,) = here
        if ctx.session_phase() == "lost" and (
            android_id != ctx.android_id or is_through_app(ctx.serial or "") or await self._cable_may_come_back()
        ):
            return   # a line of the app that dropped out is the supervisor's
        if not self._app_plan.due(android_id):
            return
        log.info("[Wireless auto] the phone's app is here, connecting through it")
        try:
            await ctx.connect_through_app(android_id, by_itself=True)
        except Exception as exc:  # noqa: BLE001: tried again after a pause
            if getattr(exc, "code", None) == "needs_cable":
                self._app_plan.give_up()
                self._in_vain = MAX_ATTEMPTS
            else:
                self._app_plan.failed()
                self._in_vain += 1
            log.info("[Wireless auto] not connected through the app: %s", exc)
        else:
            self._app_plan.reset()

    async def _cable_may_come_back(self) -> bool:
        serial = self._ctx.serial or ""
        if is_wireless(serial) or self._ctx.supervisor.lost_for_s >= CABLE_BACK_S:
            return False
        return await asyncio.to_thread(phone_on_usb, serial) is True

    async def _follow_advert(self) -> bool:
        """False: no phone announces itself, so another way may be taken."""
        endpoint = sole_endpoint(self._ctx.mdns.get_live_connect_endpoints())
        if endpoint is None:
            return False
        if self._ctx.serial == f"{endpoint.ip}:{endpoint.port}" or not self._plan.due(endpoint):
            return not self._plan.gave_up
        log.info("[Wireless auto] paired phone seen at %s:%d, connecting", endpoint.ip, endpoint.port)
        try:
            device = await self._ctx.pairing.connect_manual(endpoint.ip, endpoint.port)
            if self._ctx.auto_connect_paused:   # the user pressed "stop" (or disconnected) while adb was connecting
                await self._ctx.adb.disconnect(device.serial)
                return True
            await self._ctx.connect_device(device.serial)
        except Exception as exc:  # noqa: BLE001: tried again after a pause
            self._plan.failed()
            log.info("[Wireless auto] %s:%d did not connect: %s", endpoint.ip, endpoint.port, exc)
        else:
            self._plan.reset()
            self._show(None)
        return True

    async def _may_connect(self) -> bool:
        """Is there something to do, and may we?"""
        ctx = self._ctx
        if ctx.auto_connect_paused or ctx.transport_switching or ctx.adb_setup.state != "ok":
            return False
        phase = ctx.session_phase()
        if phase not in (None, "lost"):
            return False
        if phase is None and any(d.state == DeviceState.DEVICE for d in ctx.device_manager.current()):
            return False   # a phone is already there: the bootstrap loop binds it
        return (await settings_db.get_project_settings()).auto_connect_wireless

    async def _wanted(self) -> KnownDevice | None:
        """The phone whose advert is waited for."""
        ctx = self._ctx
        phone = sole_paired(await settings_db.get_known_devices())
        if ctx.session_phase() == "lost" and (phone is None or phone.android_id != ctx.android_id or not is_wireless(ctx.serial or "")):
            return None   # an advert does not say whose it is; a pulled cable is followed only by the phone's own app
        return phone

    def _show(self, phone: KnownDevice | None) -> None:
        name = (phone.alias or phone.model or "").replace("_", " ").strip() or None if phone and self._ctx.serial is None else None
        if name != self.looking_for:
            self.looking_for = name
            self._ctx.device_state_changed()
