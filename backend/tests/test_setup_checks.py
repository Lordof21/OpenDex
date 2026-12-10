"""The setup checks answer ok / warn / fail and never carry anything that identifies the phone."""
from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock

import pytest

from app.device import setup_checks


def _ctx(serial="ABC123SERIAL", *, input_output="", port=None, api=36):
    ctx = MagicMock()
    ctx.serial = serial
    ctx.adb_setup.snapshot.return_value = {"state": "ok", "version": "35.0"}
    props = {"ro.build.version.release": "16", "ro.product.manufacturer": "Xiaomi", "ro.product.model": "2412", "ro.mi.os.version.name": "OS4"}

    async def shell(command, **kwargs):
        if command.startswith("input "):
            return input_output
        return props.get(command.split()[-1], "")

    ctx.adb.shell = AsyncMock(side_effect=shell)
    ctx.window_manager.profile.android_api = api
    ctx.window_manager.profile.encoder_limit = 6
    ctx.daemon_client.is_connected = True
    ctx._adb_tcp_port = AsyncMock(return_value=port)
    return ctx


def _states(result):
    return {c["id"]: c["state"] for c in result["checks"]}


@pytest.mark.asyncio
async def test_a_healthy_phone_is_all_ok():
    result = await setup_checks.run(_ctx())
    assert set(_states(result).values()) == {"ok"}
    assert result["report"]["phone"] == "Xiaomi 2412, Android 16, HyperOS"
    assert result["report"]["link"] == "USB"
    assert "ABC123SERIAL" not in str(result)


@pytest.mark.asyncio
async def test_blocked_input_old_android_and_an_open_port_are_named():
    result = await setup_checks.run(_ctx("192.168.1.4:5555", port=5555, api=29,
                                         input_output="java.lang.SecurityException: Injecting requires INJECT_EVENTS"))
    states = _states(result)
    assert (states["input"], states["android"], states["open_port"]) == ("fail", "fail", "warn")
    assert result["report"]["link"] == "Wi-Fi"
    assert "192.168.1.4" not in str(result)


@pytest.mark.asyncio
async def test_with_no_phone_it_says_whether_one_waits_for_approval():
    ctx = _ctx(None)
    device = MagicMock()
    device.state = "unauthorized"
    ctx.device_manager.list_devices = AsyncMock(return_value=[device])
    result = await setup_checks.run(ctx)
    assert result["checks"][1] == {"id": "phone", "state": "fail", "value": "unauthorized"}
