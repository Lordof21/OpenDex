"""The three commands about OpenDeX's phone app, on their way to the daemon."""
import base64
import json
from unittest.mock import AsyncMock

import pytest

from app.device.device_daemon_client import DeviceDaemonClient


def _client(reply, *, knows=True):
    client = DeviceDaemonClient.__new__(DeviceDaemonClient)
    client.supports = lambda _cap: knows
    client._send_rpc_full = AsyncMock(return_value=reply)
    return client


async def test_the_state_is_read_anew_each_time():
    client = _client({"type": "companion_state_result", "ok": True, "installed": False, "sdk": 36})
    first, second = await client.companion_state(), await client.companion_state()
    assert first == second == {"ok": True, "installed": False, "sdk": 36}
    assert client._send_rpc_full.await_count == 2


@pytest.mark.parametrize("reply", [None, {"type": "error", "message": "unknown_command"}, {"ok": False, "code": "no_context"}])
async def test_a_state_that_nobody_could_read_is_none(reply):
    assert await _client(reply).companion_state() is None


async def test_a_call_travels_as_base64_and_never_into_the_log():
    client = _client({"type": "companion_call_result", "ok": True, "data": {"phone": "1"}})
    assert await client.companion_call("type", {"text": "çığ\nöşü"}) == {"ok": True, "data": {"phone": "1"}}
    command = client._send_rpc_full.await_args.args[0]
    word, method, packed = command.split(" ")
    assert (word, method) == ("companion_call", "type") and "\n" not in command
    assert json.loads(base64.b64decode(packed)) == {"text": "çığ\nöşü"}
    assert client._send_rpc_full.await_args.kwargs["quiet"] is True


async def test_a_reply_gets_the_time_the_messaging_app_needs():
    client = _client(None)
    assert await client.companion_call("reply", {}) == {"ok": False, "code": "timeout"}
    assert client._send_rpc_full.await_args.kwargs["timeout"] > 6
    await client.companion_call("state", {})
    assert 3 < client._send_rpc_full.await_args.kwargs["timeout"] < 6


async def test_a_long_turkish_answer_fits_and_a_longer_one_is_refused_here():
    client = _client({"ok": True})
    assert (await client.companion_call("reply", {"text": "ğ" * 4000}))["ok"] is True
    assert await client.companion_call("reply", {"text": "ğ" * 30000}) == {"ok": False, "code": "bad_args"}
    assert await client.companion_call("pair\nquit", {}) == {"ok": False, "code": "bad_args"}
    assert client._send_rpc_full.await_count == 1


async def test_the_keyboard_and_a_daemon_that_does_not_know_the_app():
    client = _client({"type": "companion_ime_result", "ok": False, "code": "ime_failed", "current": "x/.Y"})
    assert (await client.companion_ime(False))["code"] == "ime_failed"
    assert client._send_rpc_full.await_args.args[0] == "companion_ime off"
    old = _client({}, knows=False)
    assert await old.companion_state() is None
    assert (await old.companion_call("state", {}))["code"] == (await old.companion_ime(True))["code"] == "daemon_not_supported"
    old._send_rpc_full.assert_not_awaited()


async def test_the_app_is_kept_running_only_by_a_daemon_that_can():
    client = _client({"type": "companion_awake_result", "ok": True})
    assert await client.companion_awake(True) is True
    assert client._send_rpc_full.await_args.args[0] == "companion_awake on"
    old = _client({}, knows=False)
    assert await old.companion_awake(True) is False
    old._send_rpc_full.assert_not_awaited()


@pytest.mark.parametrize(("serial", "on"), [("127.0.0.1:28130", True), ("192.168.1.4:5555", False), ("a1b2c3", False)])
async def test_after_each_greeting_the_daemon_hears_whether_its_line_goes_through_the_app(serial, on):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from app.bootstrap.context import AppContext

    context = SimpleNamespace(
        serial=serial, daemon_client=SimpleNamespace(companion_awake=AsyncMock()),
        companion=SimpleNamespace(check=AsyncMock(), keyboard_in_use=False), device_state_changed=lambda: None)
    await AppContext._on_daemon_there(context)
    context.daemon_client.companion_awake.assert_awaited_once_with(on)
