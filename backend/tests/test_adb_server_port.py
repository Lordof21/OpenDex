"""adb follows ANDROID_ADB_SERVER_PORT; the parts of OpenDeX that talk to adb's server directly have to follow it too, or the phone
list and the file transfers look for a server where none is."""
import asyncio

import pytest

from app.config import Settings
from app.device.device_manager import DeviceManager
from app.device.device_tracker import DeviceTracker


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    monkeypatch.delenv("ANDROID_ADB_SERVER_PORT", raising=False)
    monkeypatch.delenv("OPENDEX_FS_ADB_PORT", raising=False)


def test_the_port_adb_uses_is_the_one_we_use(monkeypatch):
    assert Settings().FS_ADB_PORT == 5037
    monkeypatch.setenv("ANDROID_ADB_SERVER_PORT", "5038")
    assert Settings().FS_ADB_PORT == 5038
    monkeypatch.setenv("OPENDEX_FS_ADB_PORT", "6000")       # OpenDeX's own setting still wins
    assert Settings().FS_ADB_PORT == 6000


@pytest.mark.parametrize("value", ["", "abc", "0", "70000", "-1", "٥٠٣٨"])
def test_a_value_adb_could_not_use_is_ignored(monkeypatch, value):
    monkeypatch.setenv("ANDROID_ADB_SERVER_PORT", value)
    assert Settings().FS_ADB_PORT == 5037


async def test_the_phone_list_comes_from_the_server_on_that_port(monkeypatch):
    async def adb_server(reader, writer):
        size = int(await reader.readexactly(4), 16)
        await reader.readexactly(size)
        body = b"PHONE1\tdevice\n"
        writer.write(b"OKAY" + f"{len(body):04x}".encode() + body)
        await writer.drain()
        await reader.read()
        writer.close()

    server = await asyncio.start_server(adb_server, "127.0.0.1", 0)
    monkeypatch.setenv("ANDROID_ADB_SERVER_PORT", str(server.sockets[0].getsockname()[1]))
    tracker = DeviceTracker(DeviceManager.parse_devices_output, port=Settings().FS_ADB_PORT)
    tracker.start()
    for _ in range(100):
        if tracker.snapshot():
            break
        await asyncio.sleep(0.01)
    found = [d.serial for d in tracker.snapshot() or []]
    await tracker.stop()
    server.close()
    assert found == ["PHONE1"]
