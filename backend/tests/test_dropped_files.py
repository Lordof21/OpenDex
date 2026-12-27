"""Files dropped from the PC: installing, the failure the user can lift, and sharing into a window's app."""
from __future__ import annotations

import zipfile
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.apps import dropped_files as df


def _adb(*, install="Performing Streamed Install\nSuccess\n", rows="Row: 0 _id=42\n", start="Starting: Intent\n"):
    adb = MagicMock()
    calls = []

    async def run(*args, **kwargs):
        calls.append(("run", args))
        if args[0].startswith("install"):
            if isinstance(install, Exception):
                raise install
            return install
        return ""

    async def shell(command, **kwargs):
        calls.append(("shell", command))
        if command.startswith("[ -e"):
            return "no"
        if command.startswith("content query"):
            return rows
        if command.startswith("am start"):
            return start
        return ""

    adb.run = AsyncMock(side_effect=run)
    adb.shell = AsyncMock(side_effect=shell)
    adb.calls = calls
    return adb


def _apk(tmp_path, name="app.apk"):
    path = tmp_path / name
    path.write_bytes(b"PK\x03\x04 rest")
    return str(path)


@pytest.mark.parametrize("output, code, fallback", [
    ("Failure [INSTALL_FAILED_USER_RESTRICTED: blocked]", "user_restricted", True),
    ("Failure [INSTALL_FAILED_VERSION_DOWNGRADE]", "version_downgrade", False),
    ("adb: failed to install x: Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]", "insufficient_storage", False),
    ("something odd", "other", True),
])
def test_adbs_verdict_is_named(output, code, fallback):
    assert df.classify(output)[:2] == (code, fallback)


@pytest.mark.asyncio
async def test_a_good_apk_installs(tmp_path):
    adb = _adb()
    result = await df.install(adb, "S", _apk(tmp_path))
    assert (result.ok, result.code) == (True, "installed")
    assert adb.calls[0][1][:2] == ("install", "-r")


@pytest.mark.asyncio
async def test_a_refusal_the_user_can_lift_leaves_the_file_on_the_phone(tmp_path):
    adb = _adb(install=RuntimeError("Failure [INSTALL_FAILED_USER_RESTRICTED]"))
    result = await df.install(adb, "S", _apk(tmp_path))
    assert (result.ok, result.code, result.phone_path) == (False, "user_restricted", f"{df.PHONE_INBOX}/app.apk")
    assert any(c[0] == "run" and c[1][0] == "push" for c in adb.calls)


@pytest.mark.asyncio
async def test_a_hopeless_refusal_sends_nothing(tmp_path):
    adb = _adb(install="Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]")
    result = await df.install(adb, "S", _apk(tmp_path))
    assert (result.code, result.phone_path) == ("insufficient_storage", None)
    assert not any(c[0] == "run" and c[1][0] == "push" for c in adb.calls)


@pytest.mark.asyncio
async def test_what_is_not_a_package_is_refused_before_the_phone(tmp_path):
    adb = _adb()
    broken = tmp_path / "x.apk"
    broken.write_bytes(b"hello")
    with pytest.raises(df.UnreadableFile):
        await df.install(adb, "S", str(broken))
    adb.run.assert_not_awaited()


@pytest.mark.asyncio
async def test_a_bundle_installs_its_parts_without_trusting_their_paths(tmp_path):
    bundle = tmp_path / "app.apks"
    with zipfile.ZipFile(bundle, "w") as z:
        z.writestr("base.apk", b"PK")
        z.writestr("../../evil/split.apk", b"PK")
        z.writestr("readme.txt", b"x")
    adb = _adb()
    assert (await df.install(adb, "S", str(bundle))).ok
    command = adb.calls[0][1]
    assert command[:2] == ("install-multiple", "-r")
    assert [p.replace("\\", "/").rsplit("/", 1)[-1] for p in command[2:]] == ["0.apk", "1.apk"]


@pytest.mark.asyncio
async def test_a_shared_file_goes_to_the_windows_app_on_its_display(tmp_path):
    photo = tmp_path / "it's.jpg"
    photo.write_bytes(b"x")
    adb = _adb()
    result = await df.share(adb, "S", str(photo), "com.whatsapp", "7")
    assert (result.ok, result.code) == (True, "shared")
    start = next(c[1] for c in adb.calls if c[0] == "shell" and c[1].startswith("am start"))
    assert "--display 7" in start and "-p com.whatsapp" in start and "-t image/jpeg" in start
    assert "content://media/external/file/42" in start


@pytest.mark.asyncio
async def test_an_app_that_takes_no_files_keeps_the_file_in_the_inbox(tmp_path):
    photo = tmp_path / "a.jpg"
    photo.write_bytes(b"x")
    result = await df.share(_adb(start="Error: Activity not started, unable to resolve Intent"), "S", str(photo), "com.x.y", "7")
    assert (result.ok, result.code, result.phone_path) == (False, "not_accepted", f"{df.PHONE_INBOX}/a.jpg")


@pytest.mark.asyncio
async def test_a_bundle_that_would_fill_the_disk_is_not_unpacked(tmp_path, monkeypatch):
    path = tmp_path / "bomb.apks"
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as bundle:
        bundle.writestr("base.apk", b"\0" * 2_000_000)
    monkeypatch.setattr(df.shutil, "disk_usage", lambda _p: MagicMock(free=df.KEEP_FREE_BYTES + 1_000_000))
    with pytest.raises(df.UnreadableFile):
        await df.install(_adb(), "S", str(path))
