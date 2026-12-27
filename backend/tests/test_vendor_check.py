"""What goes to the phone is what was built: a file of vendor/ that does not match its .sha256 is not pushed (app/vendor_check.py)."""
import hashlib
from unittest.mock import AsyncMock

import pytest

from app import vendor_check
from app.apps.app_registry import AppRegistry
from app.config import VENDOR_DIR, Settings
from app.device import tools_jar
from app.windows.scrcpy_launcher import ScrcpyServer, list_video_encoders


def _put(folder, name="scrcpy-server-v9-opendex", content=b"server" * 1000):
    path = folder / name
    path.write_bytes(content)
    path.with_name(name + ".sha256").write_text(f"{hashlib.sha256(content).hexdigest()}  {name}\n", encoding="utf-8")
    return path


def _one_byte_off(path):
    content = bytearray(path.read_bytes())
    content[100] ^= 1
    path.write_bytes(content)


@pytest.fixture
def vendor(tmp_path, monkeypatch):
    monkeypatch.setattr(vendor_check, "VENDOR_DIR", tmp_path)
    monkeypatch.setattr(vendor_check, "_checked", {})
    return tmp_path


@pytest.mark.parametrize("push", [
    lambda adb, settings: ScrcpyServer(adb, settings, "SER").push_server(),
    lambda adb, settings: list_video_encoders(adb, settings, "SER"),
    lambda adb, settings: AppRegistry(adb, settings)._list_via_scrcpy("SER"),
])
async def test_a_changed_server_is_not_pushed(vendor, push):
    path = _put(vendor)
    adb, settings = AsyncMock(), Settings(SCRCPY_SERVER_PATH=path)
    adb.shell.return_value = " - Chrome   [com.android.chrome]\n"
    await push(adb, settings)
    adb.push.assert_awaited_once()
    adb.push.reset_mock()
    _one_byte_off(path)
    with pytest.raises(vendor_check.DamagedVendorFile, match="sha256"):
        await push(adb, settings)
    adb.push.assert_not_awaited()


async def test_a_changed_helper_is_not_pushed(vendor, monkeypatch):
    jar = _put(vendor, "opendex-tools.jar")
    monkeypatch.setattr(tools_jar, "LOCAL_TOOLS_JAR", jar)
    adb = AsyncMock()
    adb.shell.return_value = ""
    _one_byte_off(jar)
    assert await tools_jar.ensure_tools_jar(adb, "damaged", force=True) is False
    adb.push.assert_not_awaited()


def test_a_server_that_the_user_names_is_taken_as_it_is(vendor, tmp_path_factory):
    own = _put(tmp_path_factory.mktemp("own"))
    _one_byte_off(own)
    assert vendor_check.intact(own) == own
    without_sum = vendor / "scrcpy-server-v4.1"
    without_sum.write_bytes(b"upstream")
    assert vendor_check.intact(without_sum) == without_sum


@pytest.mark.parametrize("name", ["opendex-tools.jar", f"scrcpy-server-v{Settings().SCRCPY_CLIENT_VERSION}-opendex"])
def test_the_files_of_this_repository_match_their_sums(name):
    """The sum is written by the script that builds the file, and committed with it."""
    assert VENDOR_DIR.joinpath(name + ".sha256").is_file()
    assert vendor_check.intact(VENDOR_DIR / name).is_file()
