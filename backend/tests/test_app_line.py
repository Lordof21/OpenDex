"""The session onto the encrypted line of the phone app (bootstrap/transport.py, device/companion.py)."""
from __future__ import annotations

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
    ctx._serial, ctx._transport_switching = None, False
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


async def test_the_open_port_is_still_asked_about_when_leaving():
    ctx = make(APP, ports={"service.adb.tcp.port": 5555})
    assert await ctx._opendex_tcp_port(APP) == 5555
