"""GET /api/device/states: the daemon reads the toggles; when it cannot, adb answers with ONE command (not one `settings get`
per key — each is an `app_process` start on the phone), remembered for a few seconds, and the daemon's own reason is logged."""
from __future__ import annotations

import logging
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.device import quick_controls
from app.main import create_app

GLOBAL_SETTINGS = "airplane_mode_on=0\nbluetooth_on=1\nmobile_data=1\nmode_ringer=2\nwifi_on=1\n"
SECURITY_ERROR = "SecurityException: Given calling package android does not match caller's uid 2000"


@pytest.fixture(autouse=True)
def _fresh_caches():
    quick_controls._states_fallback.clear()
    quick_controls._states_errors_logged.clear()
    yield
    quick_controls._states_fallback.clear()
    quick_controls._states_errors_logged.clear()


def _client(*, daemon_reply, shell_out=GLOBAL_SETTINGS):
    client = TestClient(create_app())
    ctx = client.app.state.ctx
    ctx.serial = "SER"
    ctx.daemon_client = SimpleNamespace(is_connected=daemon_reply is not None, get_hardware_states=AsyncMock(return_value=daemon_reply))
    ctx.adb = SimpleNamespace(shell=AsyncMock(return_value=shell_out))
    ctx.display_power = SimpleNamespace(state=AsyncMock(return_value={"on": True}))
    return client, ctx


def test_a_daemon_that_answers_is_the_only_source():
    daemon = {"ok": True, "type": "states_update", "states": {"wifi": True, "bluetooth": False}}
    client, ctx = _client(daemon_reply=daemon)
    body = client.get("/api/device/states").json()
    assert body["states"] == {"wifi": True, "bluetooth": False, "screen_on": True}
    ctx.adb.shell.assert_not_awaited()                                   # nothing is run on the phone


def test_when_the_daemon_cannot_answer_adb_reads_every_key_with_one_command():
    client, ctx = _client(daemon_reply={"type": "states_update", "ok": False, "error": SECURITY_ERROR})
    body = client.get("/api/device/states").json()
    assert body["ok"] is True
    assert body["states"] == {
        "wifi": True, "bluetooth": True, "mobile_data": True, "mute": False, "airplane_mode": False,
        "rotation_lock": False, "torch": False, "screen_on": True,
    }
    assert body["wifi"] is True                                          # the flat copy older clients read
    assert ctx.adb.shell.await_count == 1                                # was four `settings get` per read
    assert ctx.adb.shell.await_args.args[0] == quick_controls.STATES_SCRIPT


def test_the_fallback_reads_what_each_key_really_says():
    client, _ = _client(daemon_reply=None, shell_out="wifi_on=0\nmode_ringer=0\nairplane_mode_on=1\n")   # bluetooth/mobile_data absent
    states = client.get("/api/device/states").json()["states"]
    assert (states["wifi"], states["bluetooth"], states["mobile_data"], states["mute"], states["airplane_mode"]) == (
        False, False, False, True, True)


def test_a_second_read_within_a_few_seconds_costs_the_phone_nothing_and_a_toggle_forgets_it():
    client, ctx = _client(daemon_reply=None)
    client.get("/api/device/states")
    client.get("/api/device/states")
    assert ctx.adb.shell.await_count == 1                                # the second read came from the cache

    ctx.adb.shell.return_value = "opendex-ok"
    assert client.post("/api/device/states", json={"key": "wifi", "value": False}).json()["ok"] is True   # `svc wifi disable`
    ctx.adb.shell.return_value = GLOBAL_SETTINGS.replace("wifi_on=1", "wifi_on=0")
    assert client.get("/api/device/states").json()["states"]["wifi"] is False        # fresh, not the 3-second-old copy
    assert ctx.adb.shell.await_count == 3


async def test_a_toggle_from_the_event_socket_forgets_the_cached_reading_too():
    """/ws/events toggles through the same function as REST: a read right after it shows the phone's new value (the socket
    used to leave the 3-second-old copy behind)."""
    adb = SimpleNamespace(shell=AsyncMock(return_value=GLOBAL_SETTINGS))
    assert (await quick_controls.read_hardware_states(adb, "SER", None))["wifi"] is True
    adb.shell.return_value = "opendex-ok"
    assert await quick_controls.set_hardware_state(adb, "SER", None, "wifi", False) is True
    adb.shell.return_value = GLOBAL_SETTINGS.replace("wifi_on=1", "wifi_on=0")
    assert (await quick_controls.read_hardware_states(adb, "SER", None))["wifi"] is False


def test_the_cache_expires(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(quick_controls.time, "monotonic", lambda: now[0])
    client, ctx = _client(daemon_reply=None)
    client.get("/api/device/states")
    now[0] += quick_controls._STATES_FALLBACK_TTL_S + 0.1
    client.get("/api/device/states")
    assert ctx.adb.shell.await_count == 2


def test_the_daemons_own_reason_is_logged_once_not_thrown_away_and_not_every_poll(caplog):
    client, _ = _client(daemon_reply={"type": "states_update", "ok": False, "error": SECURITY_ERROR})
    with caplog.at_level(logging.WARNING, logger=quick_controls.__name__):
        for _ in range(5):
            client.get("/api/device/states")
    lines = [r.getMessage() for r in caplog.records if "states_get" in r.getMessage()]
    assert len(lines) == 1
    assert "Given calling package android does not match caller's uid 2000" in lines[0]


def test_an_unreadable_phone_is_a_failure_not_a_made_up_answer():
    client, ctx = _client(daemon_reply=None)
    ctx.adb.shell.side_effect = RuntimeError("device offline")
    body = client.get("/api/device/states").json()
    assert body["ok"] is False and "offline" in body["error"]


def test_the_same_reason_with_a_different_object_hash_is_logged_once(caplog):
    """The daemon's message embeds an object hash (`IApplicationThread$Stub$Proxy@1a2b3c`) that changes on every attempt:
    one reason used to be logged once per hash, up to the cap, as if each were new."""
    client, _ = _client(daemon_reply={"type": "states_update", "ok": False,
                                      "error": "Unable to find app for caller Proxy@1a2b3c4 (pid=1)"})
    with caplog.at_level(logging.WARNING, logger=quick_controls.log.name):
        client.get("/api/device/states")
        quick_controls._states_fallback.clear()
        client.app.state.ctx.daemon_client.get_hardware_states.return_value = {
            "type": "states_update", "ok": False, "error": "Unable to find app for caller Proxy@9f8e7d6 (pid=1)"}
        client.get("/api/device/states")
    assert len([r for r in caplog.records if "daemon durum okuyamadı" in r.getMessage()]) == 1


def test_the_battery_fallback_reads_dumpsys():
    out = "Current Battery Service state:\n  AC powered: false\n  USB powered: true\n  status: 2\n  level: 57\n  voltage: 4012\n  temperature: 312\n"
    assert quick_controls.parse_battery(out) == {
        "ok": True, "level": 57, "is_charging": True, "charging_type": "USB", "temperature_c": 31.2, "voltage_mv": 4012}


async def test_what_the_phone_refused_is_not_reported_as_done():
    adb = SimpleNamespace(shell=AsyncMock(return_value=""))              # the command failed: nothing after `&&`
    assert await quick_controls.set_hardware_state(adb, "SER", None, "wifi", True) is False
    assert await quick_controls.set_stream_volume(adb, "SER", None, 3, 5) is False
    adb.shell.return_value = "opendex-ok\n"
    assert await quick_controls.set_stream_volume(adb, "SER", None, 3, 5) is True


async def test_the_daemons_no_to_a_volume_is_final():
    """It has read the volume back (Do Not Disturb, the hearing limit); the shell's command succeeds without changing anything."""
    adb = SimpleNamespace(shell=AsyncMock(return_value="opendex-ok"))
    daemon = SimpleNamespace(is_connected=True, set_volume=AsyncMock(return_value=False))
    assert await quick_controls.set_stream_volume(adb, "SER", daemon, 3, 15) is False
    adb.shell.assert_not_awaited()
