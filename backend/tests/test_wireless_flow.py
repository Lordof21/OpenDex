"""Wireless pairing as the user sees it: the QR code says where it is, a pairing code is one step, a paired phone comes
back by itself, and none of these guesses which phone it is talking to."""
import asyncio
import contextlib
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.api.v1.endpoints import pairing as ep
from app.bootstrap import transport
from app.bootstrap.transport import TransportSwitchError
from app.schemas import DeviceInfo, DeviceState, KnownDevice, ProjectSettings
from app.storage import settings_db
from app.wireless import auto_connect
from app.wireless.auto_connect import MAX_ATTEMPTS, RetryPlan
from app.wireless.mdns_discovery import MdnsDiscovery, PairingEndpoint
from app.wireless.qr_pairing import PairingListener, generate_pairing_qr, same_phone
from tests.test_session_lifecycle import SERIAL, Harness

PHONE = PairingEndpoint(name="adb-GUID1-abc._adb-tls-connect._tcp.local.", ip="192.168.1.9", port=41000)
OTHER = PairingEndpoint(name="adb-GUID2-xyz._adb-tls-connect._tcp.local.", ip="192.168.1.20", port=42000)


def _device(endpoint):
    return DeviceInfo(serial=f"{endpoint.ip}:{endpoint.port}", state=DeviceState.DEVICE, transport="wireless")


# ------------------------------------------------------------------ the QR code

class _Mdns:
    """Adverts as the browsers would report them."""

    def __init__(self, pairing=(), connect=()):
        self.pairing, self.connect = pairing, connect

    async def listen_for_pairing(self, found):
        for endpoint in self.pairing:
            await found(endpoint)
        await asyncio.sleep(60)

    async def listen_for_devices(self, found):
        for endpoint in self.connect:
            await found(endpoint)
        await asyncio.sleep(60)


async def _run_qr(mdns, *, pair=None, timeout_s=0.05, connect_timeout_s=0.05):
    payload = generate_pairing_qr()
    if mdns.pairing:
        mdns.pairing = [PairingEndpoint(name=f"{payload.service_name}._adb-tls-pairing._tcp.local.", ip=PHONE.ip, port=37000)]
    adb = MagicMock(pair=pair or AsyncMock(return_value="Successfully paired"), connect=AsyncMock())
    devices = MagicMock(wait_for_device=AsyncMock(side_effect=lambda serial, timeout_s: DeviceInfo(serial=serial, state=DeviceState.DEVICE)))
    states, on_paired = [], AsyncMock()

    async def on_state(state, **detail):
        states.append((state, detail))

    await PairingListener(adb, mdns, devices).start_pairing_listener(
        payload, on_paired, on_state, timeout_s=timeout_s, connect_timeout_s=connect_timeout_s)
    assert payload.password not in repr(states)
    return [s for s, _ in states], states[-1][1], adb, on_paired


def test_the_code_says_how_long_it_is_good_for():
    assert generate_pairing_qr().expires_in_s == 300


async def test_a_code_nobody_scans_expires_out_loud_and_connects_nothing():
    """A phone that is merely on the network is not connected by an open pairing screen (the user may have just disconnected it)."""
    states, _, adb, on_paired = await _run_qr(_Mdns(connect=[PHONE]))
    assert states == ["waiting", "expired"]
    adb.connect.assert_not_awaited()
    on_paired.assert_not_awaited()


async def test_a_scanned_code_connects_that_phone_and_not_another_one():
    states, _, adb, on_paired = await _run_qr(_Mdns(pairing=[PHONE], connect=[OTHER, PHONE]))
    assert states == ["waiting", "scanned", "connected"]
    adb.connect.assert_awaited_once_with(PHONE.ip, PHONE.port)
    on_paired.assert_awaited_once()


@pytest.mark.parametrize(("pair", "reason"), [
    (AsyncMock(side_effect=RuntimeError("refused")), "pair"),
    (AsyncMock(return_value="Successfully paired"), "connect"),
])
async def test_a_failure_after_the_scan_says_where(pair, reason):
    states, detail, _, on_paired = await _run_qr(_Mdns(pairing=[PHONE]), pair=pair)
    assert states == ["waiting", "scanned", "failed"] and detail == {"reason": reason}
    on_paired.assert_not_awaited()


def test_the_phone_is_recognised_by_address_or_by_the_id_adb_answers_with():
    assert same_phone(PHONE.ip, "")(PHONE)
    assert same_phone("10.0.0.1", "Successfully paired to 10.0.0.1:37000 [guid=adb-GUID1-abc]")(PHONE)
    assert not same_phone("10.0.0.1", "Successfully paired to 10.0.0.1:37000 [guid=adb-GUID1-abc]")(OTHER)


@pytest.fixture
async def h(monkeypatch, tmp_path):
    await settings_db.init(tmp_path / "settings.db")
    harness = Harness(monkeypatch)
    yield harness
    task = harness.ctx.bootstrap_task
    if task is not None and not task.done():
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await task


async def test_binding_the_phone_a_listener_paired_does_not_cancel_that_listener(h):
    """It did, whenever nobody else had bound the phone first (automatic connecting paused): the session undid itself."""
    h.listed(SERIAL)

    async def listener():
        await h.ctx.bind_device(SERIAL)
        await asyncio.sleep(0)

    h.ctx.pairing_listener_task = asyncio.create_task(listener())
    await h.ctx.pairing_listener_task
    assert h.ctx.serial == SERIAL


# ------------------------------------------------------------------ the pairing code

def _code_ctx(*live):
    ctx = MagicMock()
    mdns = MdnsDiscovery()
    mdns._live_connect_endpoints = {e.name: e for e in live}
    ctx.pairing = PairingListener(MagicMock(pair=AsyncMock(return_value="Successfully paired")), mdns, None)
    ctx.connect_and_activate = AsyncMock()
    return ctx


async def _pair_code(ctx, monkeypatch):
    real = ctx.pairing.connect_port_of
    monkeypatch.setattr(ctx.pairing, "connect_port_of", lambda ip, answer: real(ip, answer, timeout_s=0.05))
    return (await ep.pair_with_code(ep.ManualPairCodeRequest(ip=PHONE.ip, port=37000, pairing_code="123456"), ctx)).status


async def test_a_code_connects_in_one_request_when_the_phone_is_seen(monkeypatch):
    ctx = _code_ctx(OTHER, PHONE)
    assert await _pair_code(ctx, monkeypatch) == "connected"
    ctx.connect_and_activate.assert_awaited_once_with(PHONE.ip, PHONE.port)


async def test_another_phones_advert_is_not_used_and_the_port_is_asked_for(monkeypatch):
    ctx = _code_ctx(OTHER)
    assert await _pair_code(ctx, monkeypatch) == "needs_port"
    ctx.connect_and_activate.assert_not_awaited()


async def test_paired_but_not_answering_asks_for_the_port_instead_of_failing(monkeypatch):
    ctx = _code_ctx(PHONE)
    ctx.connect_and_activate.side_effect = RuntimeError("refused")
    assert await _pair_code(ctx, monkeypatch) == "needs_port"


# ------------------------------------------------------------------ connecting by itself

def _known(android_id="aid-1", **over):
    return KnownDevice(**{"android_id": android_id, "model": "POCO_X7_Pro", "last_seen_at": 1.0, "last_transport": "wireless",
                          "wireless_debugging_paired": True, **over})


async def _auto(h, *known, live=(PHONE,)):
    for device in known:
        await settings_db.upsert_known_device(device)
    ctx = h.ctx
    h.listed()
    ctx.mdns._live_connect_endpoints = {e.name: e for e in live}
    ctx.pairing.connect_manual = AsyncMock(side_effect=lambda ip, port: _device(PairingEndpoint("", ip, port)))
    ctx.connect_device = AsyncMock()
    ctx.adb.disconnect = AsyncMock()
    return ctx.auto_wireless


async def test_the_one_paired_phone_on_the_network_is_connected(h):
    auto = await _auto(h, _known())
    await auto.tick()
    h.ctx.connect_device.assert_awaited_once_with("192.168.1.9:41000")


async def test_the_phone_being_waited_for_is_named_until_it_is_there(h):
    auto = await _auto(h, _known(), live=())
    await auto.tick()
    assert h.ctx.device_state()["looking_for"] == "POCO X7 Pro"
    h.ctx.auto_connect_paused = True
    await auto.tick()
    assert h.ctx.device_state()["looking_for"] is None


@pytest.mark.parametrize("why", ["paused", "two phones", "two adverts", "never paired over TLS", "setting off", "phone on the cable"])
async def test_nothing_is_connected_when(h, why):
    known = [_known()]
    live = [PHONE]
    if why == "two phones":
        known.append(_known("aid-2"))
    if why == "two adverts":
        live.append(OTHER)
    if why == "never paired over TLS":   # a phone last seen on the password-less 5555 port
        known = [_known(wireless_debugging_paired=False, last_known_ip="192.168.1.9", last_known_port=5555)]
    auto = await _auto(h, *known, live=live)
    if why == "paused":
        h.ctx.auto_connect_paused = True
    if why == "setting off":
        await settings_db.save_project_settings(ProjectSettings(auto_connect_wireless=False))
    if why == "phone on the cable":
        h.listed(SERIAL)
    await auto.tick()
    h.ctx.pairing.connect_manual.assert_not_awaited()


async def test_a_stop_pressed_while_adb_connects_is_honoured(h):
    auto = await _auto(h, _known())

    async def connect(ip, port):
        h.ctx.auto_connect_paused = True
        return _device(PHONE)

    h.ctx.pairing.connect_manual = connect
    await auto.tick()
    h.ctx.connect_device.assert_not_awaited()
    h.ctx.adb.disconnect.assert_awaited_once_with("192.168.1.9:41000")


@pytest.mark.parametrize(("serial", "moved"), [("192.168.1.9:39999", True), (SERIAL, False)])
async def test_a_lost_wifi_session_follows_the_phone_to_its_new_port_a_pulled_cable_does_not(h, serial, moved):
    auto = await _auto(h, _known())
    h.ctx.serial, h.ctx.android_id = serial, "aid-1"
    h.ctx.session_phase = lambda: "lost"
    await auto.tick()
    assert h.ctx.connect_device.await_count == (1 if moved else 0)


def _app_here(ctx, *android_ids):
    ctx.companion.apps_here = lambda: frozenset(android_ids)
    ctx.connect_through_app = AsyncMock()
    return ctx.connect_through_app


async def test_a_phone_whose_app_is_here_is_connected_through_it(h):
    auto = await _auto(h, _known(wireless_debugging_paired=False), live=())
    through_app = _app_here(h.ctx, "aid-1")
    await auto.tick()
    through_app.assert_awaited_once_with("aid-1", by_itself=True)


@pytest.mark.parametrize("why", ["paused", "two apps", "no app", "setting off", "phone on the cable", "it announces itself"])
async def test_nothing_goes_through_the_app_when(h, why):
    auto = await _auto(h, _known(), live=(PHONE,) if why == "it announces itself" else ())
    through_app = _app_here(h.ctx, *{"two apps": ("aid-1", "aid-2"), "no app": ()}.get(why, ("aid-1",)))
    if why == "paused":
        h.ctx.auto_connect_paused = True
    if why == "setting off":
        await settings_db.save_project_settings(ProjectSettings(auto_connect_wireless=False))
    if why == "phone on the cable":
        h.listed(SERIAL)
    await auto.tick()
    through_app.assert_not_awaited()


async def test_an_app_is_called_while_opendex_waits_and_not_after_it_came_in_vain(h):
    auto = await _auto(h, _known(wireless_debugging_paired=False, last_known_ip="192.168.1.9"), live=())
    h.ctx.companion.can_tunnel = lambda _id: True
    h.ctx.companion.want = AsyncMock()
    through_app = _app_here(h.ctx)
    await auto.tick()
    h.ctx.companion.want.assert_awaited_with({"aid-1": ["192.168.1.9"]})
    h.ctx.companion.apps_here = lambda: frozenset({"aid-1"})
    through_app.side_effect = TransportSwitchError("x", code="needs_cable")
    await auto.tick()
    h.ctx.companion.apps_here = frozenset          # it leaves again
    await auto.tick()
    h.ctx.companion.want.assert_awaited_with({})
    h.ctx.session_phase = lambda: "ready"
    await auto.tick()
    h.ctx.session_phase = lambda: None
    await auto.tick()
    h.ctx.companion.want.assert_awaited_with({"aid-1": ["192.168.1.9"]})
    h.ctx.auto_connect_paused = True
    await auto.tick()
    h.ctx.companion.want.assert_awaited_with({})


async def test_a_phone_that_needs_the_cable_is_left_alone_until_its_app_comes_anew(h):
    auto = await _auto(h, live=())
    through_app = _app_here(h.ctx, "aid-1")
    through_app.side_effect = TransportSwitchError("x", code="needs_cable")
    await auto.tick()
    await auto.tick()
    assert through_app.await_count == 1
    h.ctx.companion.apps_here = frozenset
    await auto.tick()
    h.ctx.companion.apps_here = lambda: frozenset({"aid-1"})
    await auto.tick()
    assert through_app.await_count == 2


@pytest.mark.parametrize(("serial", "android_id", "moved"), [
    ("192.168.1.9:5555", "aid-1", True), ("127.0.0.1:28130", "aid-1", False), (SERIAL, "aid-1", True), ("192.168.1.9:5555", "aid-2", False)])
async def test_a_lost_session_goes_on_through_the_app_of_that_phone(h, serial, android_id, moved, monkeypatch):
    monkeypatch.setattr(auto_connect, "phone_on_usb", lambda _serial: False)
    auto = await _auto(h, live=())
    through_app = _app_here(h.ctx, "aid-1")
    h.ctx.serial, h.ctx.android_id = serial, android_id
    h.ctx.session_phase = lambda: "lost"
    await auto.tick()
    assert through_app.await_count == moved


async def test_a_cable_that_is_in_gets_its_chance_first(h, monkeypatch):
    monkeypatch.setattr(auto_connect, "phone_on_usb", lambda _serial: True)
    auto = await _auto(h, live=())
    through_app = _app_here(h.ctx, "aid-1")
    h.ctx.serial, h.ctx.android_id, h.ctx.session_phase = SERIAL, "aid-1", lambda: "lost"
    h.ctx.supervisor = MagicMock(lost_for_s=2.0)
    await auto.tick()
    through_app.assert_not_awaited()
    h.ctx.supervisor.lost_for_s = 11.0
    await auto.tick()
    through_app.assert_awaited_once_with("aid-1", by_itself=True)


async def test_a_line_that_stays_offline_is_hung_up_before_it_is_dialled_again(h, monkeypatch):
    ctx, now, line = h.ctx, [100.0], "127.0.0.1:28130"
    monkeypatch.setattr(transport.time, "monotonic", lambda: now[0])
    ctx.android_id = "aid-1"
    ctx.companion.renew_tunnel = AsyncMock(return_value=True)
    ctx.adb.connect, ctx.adb.disconnect = AsyncMock(), AsyncMock()
    ctx.device_manager.current = lambda: [DeviceInfo(serial=line, state=DeviceState.OFFLINE)]
    for _ in range(3):
        await ctx._redial_app(line)
        now[0] += 1.5
    ctx.adb.disconnect.assert_not_awaited()          # a greeting takes its time
    await ctx._redial_app(line)
    ctx.adb.disconnect.assert_awaited_once_with(line)
    assert ctx.adb.connect.await_count == 4
    now[0] += 60                                       # another drop, much later
    await ctx._redial_app(line)
    assert ctx.adb.disconnect.await_count == 1


async def test_a_disconnect_pressed_on_the_way_through_the_app_is_honoured(h):
    await _auto(h, live=())
    ctx = h.ctx

    async def connect(*_):
        ctx.auto_connect_paused = True
        return "127.0.0.1:28130"

    ctx._connect_through_app = connect
    ctx.companion.close_tunnel = AsyncMock()
    with pytest.raises(TransportSwitchError):
        await ctx.connect_through_app("aid-1", by_itself=True)
    ctx.connect_device.assert_not_awaited()
    ctx.adb.disconnect.assert_awaited_once_with("127.0.0.1:28130")
    ctx.companion.close_tunnel.assert_awaited_once_with("aid-1")


def test_the_pauses_grow_then_only_a_new_advert_is_tried():
    now = [0.0]
    plan = RetryPlan(lambda: now[0])
    tried_at = []
    for second in range(1000):
        now[0] = float(second)
        if plan.due(PHONE):
            tried_at.append(second)
            plan.failed()
    assert tried_at == [0, 5, 20, 50, 110] and len(tried_at) == MAX_ATTEMPTS
    assert plan.due(PairingEndpoint(PHONE.name, PHONE.ip, 41001))


async def test_a_round_that_blows_up_does_not_end_the_loop(monkeypatch):
    monkeypatch.setattr(auto_connect, "LOOK_EVERY_S", 0.01)
    auto = auto_connect.WirelessAutoConnect(MagicMock())
    auto.tick = AsyncMock(side_effect=[RuntimeError("x"), None, None, None, None, None, None, None] + [None] * 100)
    auto.start()
    await asyncio.sleep(0.1)
    await auto.stop()
    assert auto.tick.await_count > 1


# ------------------------------------------------------------------ why there is no phone yet

@pytest.mark.parametrize(("listed", "shown"), [
    ([], "waiting"),
    ([("USB1", DeviceState.UNAUTHORIZED)], "unauthorized"),
    ([("USB1", DeviceState.OFFLINE)], "offline"),
    ([("192.168.1.9:5555", DeviceState.OFFLINE)], "waiting"),   # an old Wi-Fi entry is not a phone in the user's hand
])
def test_a_phone_waiting_for_permission_is_not_called_no_phone(h, listed, shown):
    assert h.ctx._why_no_phone([DeviceInfo(serial=s, state=state) for s, state in listed]) == shown
