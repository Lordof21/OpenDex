"""The session onto the encrypted line of the phone app (bootstrap/transport.py, device/companion.py)."""
from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.device.adb import is_through_app, is_wireless
from app.device.companion import NotNow
from app.main import AppContext, TransportSwitchError
from app.schemas import DeviceInfo, DeviceState

APP = "127.0.0.1:28130"
WIFI = "192.168.1.34:5555"


def make(before="USB", *, ports=None, paired=True, verified=True, lost=False, refuses=None):
    ctx = AppContext.__new__(AppContext)
    ctx._serial, ctx._transport_switching, ctx._switching = None, False, asyncio.Lock()
    ctx.device_state_changed = lambda: None
    ctx.serial, ctx.android_id = before, "AID"
    ports, order = ports or {}, []
    ctx.order = order

    async def shell(cmd, serial=None, timeout_s=0):
        return str(ports.get(cmd.removeprefix("getprop "), ""))

    def listed():
        found = [] if lost else [DeviceInfo(serial=before, state=DeviceState.DEVICE)]
        return found + ([DeviceInfo(serial=APP, state=DeviceState.DEVICE)] if verified and "connect" in order else [])

    ctx.adb = MagicMock()
    ctx.adb.shell = AsyncMock(side_effect=shell)
    ctx.adb.tcpip = AsyncMock(side_effect=lambda *a, **k: order.append("tcpip"))
    ctx.adb.connect = AsyncMock(side_effect=lambda *a, **k: order.append("connect"))
    ctx.adb.disconnect = AsyncMock()
    ctx.device_manager = MagicMock()
    ctx.device_manager.current = MagicMock(side_effect=listed)
    ctx.device_manager.list_devices = AsyncMock(side_effect=listed)
    ctx.device_manager.get_android_id = AsyncMock(return_value="AID")
    ctx.window_manager = MagicMock()
    ctx.window_manager.quiesce_for_transport_switch = AsyncMock(side_effect=lambda: order.append("quiesce"))
    ctx.window_manager.rebuild_after_transport_switch = AsyncMock(side_effect=lambda: order.append("rebuild"))
    ctx.supervisor = MagicMock()
    ctx.supervisor.stop, ctx.supervisor.start = AsyncMock(), AsyncMock()
    ctx.companion = MagicMock()
    ctx.companion.can_tunnel = MagicMock(return_value=paired)
    ctx.companion.open_tunnel = AsyncMock(return_value=APP, side_effect=NotNow(refuses) if refuses else None)
    ctx.companion.close_tunnel = AsyncMock()
    ctx.companion.apps_here = MagicMock(return_value=frozenset({"AID"}))

    async def switch(serial):
        order.append("switch")
        ctx.serial = serial

    ctx.switch_transport = AsyncMock(side_effect=switch)
    return ctx


@pytest.fixture(autouse=True)
def quick(monkeypatch):
    async def wait(self, serial, timeout_s):
        return any(d.serial == serial for d in self.device_manager.current())

    monkeypatch.setattr(AppContext, "_wait_for_device", wait)
    monkeypatch.setattr("app.bootstrap.transport.asyncio.sleep", AsyncMock())


def test_the_address_of_the_app_line():
    assert is_through_app(APP) and is_wireless(APP)
    assert not any(is_through_app(s) for s in ("127.0.0.1:5555", WIFI, "USB", "adb-X._adb-tls-connect._tcp"))


async def test_from_the_cable_the_port_is_opened_and_the_windows_are_parked_first():
    ctx = make()
    assert await ctx.switch_to_app() == APP
    assert ctx.order == ["quiesce", "tcpip", "connect", "switch"]
    ctx.companion.open_tunnel.assert_awaited_once_with("AID", 5555, "USB")
    assert not ctx.transport_switching


async def test_androids_own_encrypted_port_is_preferred_and_5555_stays_closed():
    ctx = make(ports={"service.adb.tls.port": 41234})
    await ctx.switch_to_app()
    ctx.companion.open_tunnel.assert_awaited_once_with("AID", 41234, "USB")
    ctx.adb.tcpip.assert_not_awaited()


async def test_from_plain_wifi_the_unencrypted_link_is_dropped():
    ctx = make(WIFI, ports={"service.adb.tcp.port": 5555})
    await ctx.switch_to_app()
    ctx.adb.disconnect.assert_awaited_once_with(WIFI)
    assert ctx.order == ["connect", "switch"]


async def test_over_a_dead_cable_nothing_is_asked_of_the_phone():
    ctx = make(lost=True)
    await ctx.switch_to_app()
    ctx.adb.shell.assert_not_awaited()
    ctx.adb.tcpip.assert_not_awaited()
    ctx.companion.open_tunnel.assert_awaited_once_with("AID", 5555, None)


@pytest.mark.parametrize(("changes", "code"), [
    ({"paired": False}, "app_missing"), ({"refuses": "app_silent"}, "app_silent"), ({"verified": False}, "needs_cable"),
])
async def test_a_failure_leaves_the_session_where_it_was(changes, code):
    ctx = make(**changes)
    with pytest.raises(TransportSwitchError) as failed:
        await ctx.switch_to_app()
    assert failed.value.code == code and ctx.serial == "USB" and not ctx.transport_switching
    if "quiesce" in ctx.order:
        assert ctx.order[-1] == "rebuild"
        ctx.companion.close_tunnel.assert_awaited_with("AID")


async def test_a_line_left_over_from_before_is_hung_up_first():
    """OpenDeX was started anew: adb still lists the old line as offline and would only say "already connected"."""
    ctx = make(None, ports={"service.adb.tcp.port": 5555})
    left_over = [DeviceInfo(serial=APP, state=DeviceState.OFFLINE)]

    def listed():
        return left_over or [DeviceInfo(serial=APP, state=DeviceState.DEVICE)]

    ctx.device_manager.current = MagicMock(side_effect=listed)
    ctx.device_manager.list_devices = AsyncMock(side_effect=listed)
    ctx.adb.disconnect = AsyncMock(side_effect=lambda serial: (ctx.order.append(f"hang up {serial}"), left_over.clear()))
    assert await ctx._connect_through_app("AID", 5555, None) == APP
    assert ctx.order == [f"hang up {APP}", "connect"]


async def test_a_line_that_went_away_meanwhile_does_not_call_for_the_cable():
    ctx = make(None, verified=False)
    ctx.companion.apps_here.return_value = frozenset()
    with pytest.raises(TransportSwitchError) as failed:
        await ctx._connect_through_app("AID", 5555, None)
    assert failed.value.code == "app_silent"


async def test_the_open_port_is_still_asked_about_when_leaving():
    ctx = make(APP, ports={"service.adb.tcp.port": 5555})
    assert await ctx._opendex_tcp_port(APP) == 5555


# --- a phone that was added by QR code ---

ADDED = "ab" * 8


def added(*states, session=None, known="", recognized=False):
    """`states`: what adb lists at the new address, look by look; the last one stays."""
    ctx = make()
    ctx.serial, ctx.android_id = session, "AID" if session else None
    ctx._added, ctx._app_line, ctx._auto_connect_paused = None, asyncio.Lock(), True
    names = {ADDED: known}
    looks = list(states)

    async def listed():
        state = looks.pop(0) if len(looks) > 1 else looks[0]
        return [] if state is None else [DeviceInfo(serial=APP, state=state)]

    async def recognize(_android_id):
        names[ADDED] = "AID" if recognized else ""

    ctx.device_manager.list_devices = listed
    ctx.companion.android_id_of = names.get
    ctx.companion.recognize = recognize
    ctx.companion.name = AsyncMock(side_effect=lambda phone, android_id: names.update({phone: android_id}))
    ctx.companion.open_tunnel_of = AsyncMock(return_value=APP)
    ctx.companion.close_tunnel_of = AsyncMock()

    async def connect(serial):
        ctx.serial, ctx.android_id = serial, "AID"

    ctx.connect_device = AsyncMock(side_effect=connect)
    return ctx


@pytest.fixture
def clock(monkeypatch):
    now = [100.0]
    monkeypatch.setattr("app.bootstrap.transport.time.monotonic", lambda: now[0])

    async def sleep(seconds):
        now[0] += seconds

    monkeypatch.setattr("app.bootstrap.transport.asyncio.sleep", sleep)
    return now


async def test_an_added_phone_comes_here_by_itself(clock):
    ctx = added(None, DeviceState.OFFLINE, DeviceState.DEVICE)
    assert await ctx.connect_added(ADDED) == APP
    ctx.companion.name.assert_awaited_once_with(ADDED, "AID")
    ctx.connect_device.assert_awaited_once_with(APP)
    ctx.adb.connect.assert_awaited_once()              # and is not called again while it greets


async def test_the_question_on_the_phone_is_waited_for(clock):
    ctx = added(None, *[DeviceState.UNAUTHORIZED] * 100, DeviceState.DEVICE)
    assert await ctx.connect_added(ADDED) == APP
    ctx = added(None, DeviceState.UNAUTHORIZED)
    with pytest.raises(TransportSwitchError) as failed:
        await ctx.connect_added(ADDED)
    assert failed.value.code == "allow_on_phone"
    ctx.companion.close_tunnel_of.assert_awaited_once_with(ADDED)


async def test_a_phone_that_needs_the_cable_goes_on_in_the_app_once_it_is_there(clock):
    ctx = added(DeviceState.OFFLINE)
    with pytest.raises(TransportSwitchError) as failed:
        await ctx.connect_added(ADDED)
    assert failed.value.code == "needs_cable" and not ctx._auto_connect_paused
    ctx.serial, ctx.android_id, ctx.switch_to_app = "USB", "AID", AsyncMock()
    await ctx.goes_on_in_the_app()                     # another phone, or one that is not recognized yet
    ctx.switch_to_app.assert_not_awaited()
    ctx.companion.android_id_of = {ADDED: "AID"}.get
    await ctx.goes_on_in_the_app()
    await ctx.goes_on_in_the_app()
    ctx.switch_to_app.assert_awaited_once()


async def test_an_added_phone_while_a_session_is_there(clock):
    ctx = added(None, session="USB", recognized=True)
    ctx.switch_to_app = AsyncMock(return_value=APP)
    assert await ctx.connect_added(ADDED) == APP       # it is that very phone
    with pytest.raises(TransportSwitchError) as failed:
        await added(None, session="USB").connect_added(ADDED)
    assert failed.value.code == "other_phone"
