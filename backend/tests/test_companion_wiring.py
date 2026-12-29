"""Where the phone app touches the rest of the backend: a session's start and end, the cable, the routes, the shutdown."""
from __future__ import annotations

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from starlette.testclient import TestClient

from app.bootstrap.factory import create_app
from app.config import Settings
from app.device.companion import NotNow
from app.device.remote_client import RemoteError
from app.main import AppContext
from app.schemas import DeviceInfo, DeviceState

USB, WIFI = "R5CT123", "192.168.1.50:5555"
PHONE = "0123456789abcdef"


async def _settled():
    for _ in range(5):
        await asyncio.sleep(0)


@pytest.fixture
def ctx():
    ctx = AppContext(Settings())
    ctx.companion.on_line = AsyncMock()
    ctx.companion.tell_place = AsyncMock()
    ctx.companion.on_ready = AsyncMock()
    ctx.companion.on_unbound = AsyncMock()
    return ctx


def _listed(ctx, *devices):
    ctx.device_manager._observe([
        DeviceInfo(serial=serial, state=DeviceState.DEVICE, transport_id=number) for serial, number in devices])


# ---------------------------------------------------------------- the session


async def test_the_session_does_not_wait_for_the_app(ctx):
    """And it hears of the phone even when the daemon does not answer."""
    gate = asyncio.Event()
    ctx.companion.on_ready = AsyncMock(side_effect=lambda _serial: gate.wait())
    ctx._ensure_tools_jar_and_daemon = AsyncMock()
    ctx._stabilize_usb = AsyncMock()
    for rtt in (4.0, None):
        ctx.daemon_client.health_check = AsyncMock(return_value=rtt)
        await asyncio.wait_for(ctx._bring_up_daemon(USB), 1)
        await _settled()
    assert ctx.companion.on_ready.await_count == 2
    gate.set()


async def test_a_daemon_that_came_late_is_asked_once_a_phone_is_bound(ctx):
    ctx.companion.check = AsyncMock()
    await ctx.event_bus.emit("device_daemon_connected", version="1.2")
    await _settled()
    ctx.companion.check.assert_not_awaited()
    ctx.serial = USB
    await ctx.event_bus.emit("device_daemon_connected", version="1.2")
    await _settled()
    ctx.companion.check.assert_awaited_once()


async def test_disconnect_in_the_apps_notice_ends_the_session(ctx):
    ctx.unbind_device = AsyncMock()
    ctx.companion.asks_to_disconnect = lambda notice: notice.get("tag") == "opendex.disconnect"
    for item in (None, {"tag": "opendex.live"}):
        await ctx.daemon_client._notify_subscribers("notification_posted", {"item": item})
        await _settled()
    ctx.unbind_device.assert_not_awaited()
    await ctx.daemon_client._notify_subscribers("notification_posted", {"item": {"tag": "opendex.disconnect"}})
    await _settled()
    ctx.unbind_device.assert_awaited_once()


@pytest.mark.parametrize(("serial", "android_id", "ends"), [
    ("127.0.0.1:28130", "a1", True), (USB, "a1", False), ("127.0.0.1:28130", "b2", False), (None, None, False)])
async def test_a_forgotten_pairing_ends_the_session_that_ran_through_the_app(ctx, serial, android_id, ends):
    ctx.unbind_device = AsyncMock()
    ctx.serial, ctx.android_id = serial, android_id
    ctx.companion.on_unpaired("a1")
    await _settled()
    assert ctx.unbind_device.await_count == ends


# ---------------------------------------------------------------- the cable


async def test_the_line_follows_the_cable_also_under_a_wireless_session(ctx):
    ctx.serial, ctx.android_id = WIFI, "a1"
    ctx.device_manager._identities = {WIFI: (1, "a1"), USB: (2, "a1"), "OTHER": (9, "b2")}
    _listed(ctx, (WIFI, 1))
    _listed(ctx, (WIFI, 1), ("OTHER", 9))
    await _settled()
    ctx.companion.on_line.assert_not_awaited()          # Wi-Fi, and somebody else's cable

    _listed(ctx, (WIFI, 1), (USB, 2))                   # plugged in
    await _settled()
    ctx.companion.on_line.assert_awaited_once_with("a1")
    _listed(ctx, (WIFI, 1), (USB, 2), ("OTHER", 9))     # nothing new about our cable
    await _settled()
    assert ctx.companion.on_line.await_count == 1

    _listed(ctx, (WIFI, 1))
    _listed(ctx, (WIFI, 1), (USB, 3))                   # pulled and back, or a restarted adb server: `adb reverse` is gone
    await _settled()
    assert ctx.companion.on_line.await_count == 2
    assert ctx.companion.tell_place.await_count == 4    # each time another line came or went, and not for another phone


async def test_after_a_disconnection_only_a_phone_plugged_in_anew_connects(ctx, monkeypatch):
    now = [1000.0]
    monkeypatch.setattr("app.bootstrap.context.time.monotonic", lambda: now[0])
    ctx.device_manager._identities = {USB: (2, "a1")}
    _listed(ctx, (USB, 2))
    ctx.auto_connect_paused = True
    now[0] += 60
    _listed(ctx)
    now[0] += 1
    _listed(ctx, (USB, 2))                              # adbd restarted
    assert ctx.auto_connect_paused
    now[0] += 60
    _listed(ctx)
    now[0] += 10
    _listed(ctx, (USB, 2))                              # pulled and plugged in
    assert not ctx.auto_connect_paused


# ---------------------------------------------------------------- the routes


@pytest.fixture
def api(monkeypatch):
    app = create_app(Settings())
    ctx = app.state.ctx
    ctx.companion = SimpleNamespace(
        check=AsyncMock(return_value={"supported": True, "state": "same"}), install=AsyncMock(), cancel=AsyncMock(),
        remove=AsyncMock(return_value={"supported": True}), answer=AsyncMock(return_value={"supported": True}), update_asked=AsyncMock())
    ctx.remote_client = SimpleNamespace(call=AsyncMock(return_value={}))
    return SimpleNamespace(http=TestClient(app), ctx=ctx)


def test_the_status_route(api):
    body = api.http.get("/api/companion").json()
    assert body["state"] == "same" and body["phones"] == [] and body["answers"]["never"] is False


def test_what_cannot_be_done_now_is_a_409_with_its_name(api):
    api.ctx.companion.install.side_effect = NotNow("not_allowed")
    answer = api.http.post("/api/companion/install", json={"action": "update"})
    assert (answer.status_code, answer.json()["code"]) == (409, "not_allowed")
    api.ctx.companion.update_asked.side_effect = NotNow("need_adb")
    assert api.http.post("/api/companion/update-asked", json={"phone": PHONE}).json()["code"] == "need_adb"
    api.ctx.remote_client.call.side_effect = RemoteError("remote_off")
    assert api.http.post("/api/companion/cut", json={"phone": PHONE}).json()["code"] == "remote_off"


def test_permission_reaches_the_process(api):
    assert api.http.put("/api/companion/permission", json={"phone": PHONE, "on": False}).status_code == 204
    api.ctx.remote_client.call.assert_awaited_once_with("permission", phone=PHONE, on=False)


@pytest.mark.parametrize("method, path, body", [
    ("post", "install", {"action": "downgrade"}), ("put", "answer", {"answer": "maybe"}),
    ("post", "cut", {"phone": "all"}), ("put", "permission", {"phone": PHONE}),
])
def test_nonsense_is_refused_before_it_gets_anywhere(api, method, path, body):
    assert getattr(api.http, method)(f"/api/companion/{path}", json=body).status_code == 422


def test_a_phone_is_paired_by_qr(api):
    api.ctx.remote_client.pair_by_qr = AsyncMock(return_value={"url": "opendex://pair?d=e30", "seconds": 120})
    assert api.http.post("/api/companion/qr").json() == {"url": "opendex://pair?d=e30", "seconds": 120}
    api.ctx.remote_client.call.return_value = {"tries": 2}
    assert api.http.post("/api/companion/qr/answer", json={"accept": True}).status_code == 422     # not without the number
    assert api.http.post("/api/companion/qr/answer", json={"accept": True, "number": "0482"}).json() == {"tries": 2}
    api.ctx.remote_client.call.assert_awaited_once_with("pair.qr_answer", accept=True, number="0482")
    api.ctx.remote_client.pair_by_qr.side_effect = RemoteError("no_network")
    assert api.http.post("/api/companion/qr").json()["code"] == "no_network"


@pytest.mark.parametrize("connected", [True, False])
async def test_disconnect_on_the_pc_ends_the_apps_touchpad_too(ctx, connected):
    """ "Not connected" and a phone that still moves the pointer do not go together."""
    ctx.remote_client.status = {"phones": [{"phone": PHONE, "android_id": "abc", "connected": connected}]}
    ctx.remote_client.call = AsyncMock()
    await ctx.companion.cut_line("abc")
    await ctx.companion.cut_line("another")
    await ctx.companion.cut_line(None)
    assert ctx.remote_client.call.await_args_list == ([(("cut",), {"phone": PHONE, "reason": "cut"})] if connected else [])


# ---------------------------------------------------------------- the phone's daemon is missing


async def test_a_missing_daemon_is_said_only_when_it_stays_away(ctx, monkeypatch):
    now = [100.0]
    monkeypatch.setattr("app.bootstrap.context.time.monotonic", lambda: now[0])
    monkeypatch.setattr(ctx, "session_phase", lambda: "ready")
    assert ctx.helper_state() == "ok"
    ctx._on_helper_gone()
    now[0] += 10
    ctx._on_helper_gone()                      # the next attempt that failed does not begin the count anew
    assert ctx.helper_state() == "ok"
    now[0] += 10
    assert ctx.helper_state() == "repairing"
    now[0] += 45
    assert ctx.helper_state() == "down" and ctx.device_state()["helper"] == "down"
    await ctx._on_daemon_there()
    assert ctx.helper_state() == "ok"
    monkeypatch.setattr(ctx, "session_phase", lambda: "lost")
    assert ctx.helper_state() is None, "the link is what is missing"
    ctx._helper_task.cancel()


async def test_repair_starts_the_daemon_anew_only_when_it_is_missing(ctx, monkeypatch):
    ctx._ensure_tools_jar_and_daemon, ctx.daemon_client.stop = AsyncMock(), AsyncMock()
    monkeypatch.setattr(ctx.supervisor, "_connected", True)
    ctx.serial, ctx.auto_connect_paused = USB, True
    for there in (True, False):
        monkeypatch.setattr(type(ctx.daemon_client), "is_connected", property(lambda _self, there=there: there))
        ctx.repair()
        ctx.repair()                           # pressed twice
        await ctx._repairing
    ctx.daemon_client.stop.assert_awaited_once_with(kill_remote=True)
    ctx._ensure_tools_jar_and_daemon.assert_awaited_once_with(USB)
    assert not ctx.auto_connect_paused, "the user wants the phone back"
