"""The note about the last phone, which the desktop shell reads while no backend runs, and the way back over the plain port."""
from __future__ import annotations

import json
from unittest.mock import AsyncMock

import pytest

from app.config import Settings
from app.device import last_phone
from app.main import AppContext
from app.schemas import DeviceInfo, DeviceState, KnownDevice
from app.storage import settings_db


def _phone(android_id="a1", seen=2.0, **more):
    return KnownDevice(android_id=android_id, model="Pixel_9", last_seen_at=seen, **more)


def _note(folder):
    return json.loads((folder / last_phone.FILE).read_text("utf-8"))


def test_the_latest_phone_is_noted_and_its_serial_kept(tmp_path):
    older = _phone("b2", seen=1.0)
    last_phone.write(tmp_path, [older, _phone()], serial="R5")
    last_phone.write(tmp_path, [older, _phone(last_known_ip="10.0.0.2", last_known_port=5555)])
    assert _note(tmp_path) == {
        "android_id": "a1", "serial": "R5", "name": "Pixel 9", "ip": "10.0.0.2", "port": 5555, "wireless": "plain"}
    last_phone.write(tmp_path, [older])
    assert _note(tmp_path)["serial"] == "", "another phone's serial is not its own"
    last_phone.write(tmp_path, [])
    assert not (tmp_path / last_phone.FILE).exists()


@pytest.mark.parametrize("more, wireless, expected", [
    ({"wireless_debugging_paired": True, "last_known_ip": "10.0.0.2", "last_known_port": 5555}, True, "tls"),
    ({"last_known_ip": "10.0.0.2", "last_known_port": 41234}, True, "none"),    # a port that is gone by now
    ({}, True, "none"),
    ({"wireless_debugging_paired": True}, False, "none"),                       # the user does not want it
])
def test_the_wireless_way(tmp_path, more, wireless, expected):
    last_phone.write(tmp_path, [_phone(**more)], wireless=wireless)
    assert _note(tmp_path)["wireless"] == expected


@pytest.mark.parametrize("answers, dropped", [("a1", False), ("zz", True)])
async def test_only_the_very_phone_comes_back_over_the_plain_port(tmp_path, answers, dropped):
    await settings_db.init(tmp_path / "settings.db")
    ctx = AppContext(Settings())
    await settings_db.upsert_known_device(_phone(last_known_ip="10.0.0.2", last_known_port=5555))
    ctx.pairing.connect_manual = AsyncMock(return_value=DeviceInfo(serial="10.0.0.2:5555", state=DeviceState.DEVICE))
    ctx.device_manager.get_android_id = AsyncMock(return_value=answers)
    ctx.adb.disconnect = AsyncMock()
    await ctx._return_over_the_plain_port()
    ctx.pairing.connect_manual.assert_awaited_once_with("10.0.0.2", 5555)
    assert ctx.adb.disconnect.await_count == dropped


async def test_a_paired_phone_is_not_tried_at_the_plain_port(tmp_path):
    await settings_db.init(tmp_path / "settings.db")
    ctx = AppContext(Settings())
    await settings_db.upsert_known_device(_phone(last_known_ip="10.0.0.2", last_known_port=5555, wireless_debugging_paired=True))
    ctx.pairing.connect_manual = AsyncMock()
    await ctx._return_over_the_plain_port()
    ctx.pairing.connect_manual.assert_not_awaited()
