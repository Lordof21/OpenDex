"""scripts/publish_download.py: download/ gets THIS build's installer and portable zip, never an older file."""
import importlib.util
import pathlib
import sys
import time
import types
import zipfile

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]


@pytest.fixture
def pub(tmp_path, monkeypatch):
    spec = importlib.util.spec_from_file_location("publish_download", ROOT / "scripts" / "publish_download.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    tauri = tmp_path / "tauri"
    release = tauri / "target" / "release"
    (release / "bundle" / "msi").mkdir(parents=True)
    (release / "vendor").mkdir(parents=True)
    (tauri / "tauri.conf.json").write_text(
        '{"version": "0.1.0", "bundle": {"targets": ["msi"], "windows": {"wix": {"language": "tr-TR"}}}}', encoding="utf-8"
    )
    (release / "opendex.exe").write_bytes(b"app")
    (release / "opendex-backend.exe").write_bytes(b"sidecar")
    (release / "vendor" / "opendex-tools.jar").write_bytes(b"jar")
    (release / "vendor" / "scrcpy-server-v5.2-opendex").write_bytes(b"scrcpy")
    (release / "remote" / "iroh").mkdir(parents=True)
    (release / "remote" / "opendex-remote.exe").write_bytes(b"remote")
    (release / "remote" / "iroh" / "iroh_ffi.dll").write_bytes(b"iroh")
    (release / "bundle" / "msi" / "OpenDeX_0.1.0_x64_tr-TR.msi").write_bytes(b"msi")
    legal = tmp_path / "repo"
    (legal / "LICENSES").mkdir(parents=True)
    (legal / "LICENSE").write_text("gpl", encoding="utf-8")
    (legal / "THIRD_PARTY_NOTICES.md").write_text("notices", encoding="utf-8")
    (legal / "LICENSES" / "Apache-2.0.txt").write_text("apache", encoding="utf-8")
    monkeypatch.setattr(module, "sys", types.SimpleNamespace(**{**vars(sys), "platform": "win32"}))   # Windows' package, wherever this runs
    monkeypatch.setattr(module, "ROOT_DIR", legal)
    monkeypatch.setattr(module, "TAURI_DIR", tauri)
    monkeypatch.setattr(module, "RELEASE_DIR", release)
    monkeypatch.setattr(module, "DOWNLOAD_DIR", tmp_path / "download")
    return module


def test_publishes_zip_installer_and_checksums_of_this_build(pub):
    pub.publish(since=0)
    out = pub.DOWNLOAD_DIR
    with zipfile.ZipFile(out / "OpenDeX_0.1.0_windows-x64_portable.zip") as archive:
        assert sorted(archive.namelist()) == [
            "OpenDeX/LICENSE", "OpenDeX/LICENSES/Apache-2.0.txt", "OpenDeX/THIRD_PARTY_NOTICES.md",
            "OpenDeX/opendex-backend.exe", "OpenDeX/opendex.exe",
            "OpenDeX/remote/iroh/iroh_ffi.dll", "OpenDeX/remote/opendex-remote.exe",
            "OpenDeX/vendor/opendex-tools.jar", "OpenDeX/vendor/scrcpy-server-v5.2-opendex",
        ]
    assert (out / "OpenDeX_0.1.0_x64_tr-TR.msi").read_bytes() == b"msi"
    sums = (out / "SHA256SUMS.txt").read_text(encoding="utf-8").splitlines()
    assert [line.split("  ")[1] for line in sums] == ["OpenDeX_0.1.0_windows-x64_portable.zip", "OpenDeX_0.1.0_x64_tr-TR.msi"]


def test_an_installer_from_before_this_build_is_refused_and_nothing_is_replaced(pub):
    pub.DOWNLOAD_DIR.mkdir()
    (pub.DOWNLOAD_DIR / "SHA256SUMS.txt").write_text("keep", encoding="utf-8")
    old = pub.RELEASE_DIR / "bundle" / "msi" / "OpenDeX_0.1.0_x64_tr-TR.msi"
    import os
    os.utime(old, (time.time() - 3600, time.time() - 3600))

    with pytest.raises(RuntimeError, match="ÖNCE üretilmiş"):
        pub.publish(since=time.time())
    assert (pub.DOWNLOAD_DIR / "SHA256SUMS.txt").read_text(encoding="utf-8") == "keep"
    assert not (pub.DOWNLOAD_DIR / "OpenDeX_0.1.0_windows-x64_portable.zip").exists()


def test_an_empty_vendor_folder_is_refused(pub):
    for f in (pub.RELEASE_DIR / "vendor").iterdir():
        f.unlink()
    with pytest.raises(RuntimeError, match="vendor"):
        pub.publish(since=0)


def test_old_prebuilt_vendor_files_do_not_block_a_publish_but_a_stale_jar_does(pub):
    """The scrcpy servers in vendor/ are fetched once and keep their own old timestamps (a field report: every publish after the first
    one stopped on them); only the jar, which every build regenerates, must be newer than the build."""
    import os

    old = time.time() - 86400 * 30
    os.utime(pub.RELEASE_DIR / "vendor" / "scrcpy-server-v5.2-opendex", (old, old))
    pub.publish(since=time.time() - 3600)

    os.utime(pub.RELEASE_DIR / "vendor" / "opendex-tools.jar", (old, old))
    with pytest.raises(RuntimeError, match="opendex-tools.jar"):
        pub.publish(since=time.time() - 3600)


def test_the_phone_app_may_be_old_but_has_to_be_the_described_one(pub):
    import hashlib
    import json
    import os

    apk = pub.RELEASE_DIR / "vendor" / "opendex-mobile.apk"
    apk.write_bytes(b"signed")
    apk.with_suffix(".json").write_text(json.dumps({"sha256": hashlib.sha256(b"signed").hexdigest()}), encoding="utf-8")
    old = time.time() - 86400 * 30
    os.utime(apk, (old, old))
    pub.publish(since=time.time() - 3600)
    with zipfile.ZipFile(pub.DOWNLOAD_DIR / "OpenDeX_0.1.0_windows-x64_portable.zip") as archive:
        assert archive.read("OpenDeX/vendor/opendex-mobile.apk") == b"signed"
    apk.write_bytes(b"another")
    with pytest.raises(RuntimeError, match="opendex-mobile"):
        pub.publish(since=time.time() - 3600)


def test_a_package_without_the_remote_control_process_is_refused(pub):
    (pub.RELEASE_DIR / "remote" / "opendex-remote.exe").unlink()
    with pytest.raises(RuntimeError, match="opendex-remote.exe"):
        pub.publish(since=0)


@pytest.mark.parametrize("platform, names", [
    ("darwin", ["dmg/OpenDeX_0.1.0_aarch64.dmg"]),
    ("linux", ["deb/OpenDeX_0.1.0_amd64.deb", "rpm/OpenDeX-0.1.0-1.x86_64.rpm", "appimage/OpenDeX_0.1.0_amd64.AppImage"]),
])
def test_the_other_systems_packages_are_collected_and_a_missing_one_stops(pub, platform, names):
    for name in names:
        path = pub.RELEASE_DIR / "bundle" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"package")
    assert [p.name for p in pub.publish_posix(0, platform)] == [n.split("/")[1] for n in names]
    path.unlink()
    with pytest.raises(RuntimeError, match="tek dosya"):
        pub.publish_posix(0, platform)


def test_the_installer_that_asks_for_a_language_and_one_msi_per_language_are_published(pub):
    (pub.TAURI_DIR / "tauri.conf.json").write_text(
        '{"version": "0.1.0", "bundle": {"targets": ["nsis", "msi"], "windows": {"wix": {"language": ["en-US", "tr-TR"]}}}}', encoding="utf-8"
    )
    (pub.RELEASE_DIR / "bundle" / "msi" / "OpenDeX_0.1.0_x64_en-US.msi").write_bytes(b"msi")
    with pytest.raises(RuntimeError, match="setup.exe"):
        pub.publish(since=0)
    (pub.RELEASE_DIR / "bundle" / "nsis").mkdir()
    (pub.RELEASE_DIR / "bundle" / "nsis" / "OpenDeX_0.1.0_x64-setup.exe").write_bytes(b"setup")
    pub.publish(since=0)
    sums = (pub.DOWNLOAD_DIR / "SHA256SUMS.txt").read_text(encoding="utf-8")
    assert all(name in sums for name in ("x64-setup.exe", "x64_en-US.msi", "x64_tr-TR.msi", "portable.zip"))


def test_without_msi_as_a_target_only_the_setup_and_the_zip_are_published(pub):
    (pub.TAURI_DIR / "tauri.conf.json").write_text('{"version": "0.1.0", "bundle": {"targets": ["nsis", "dmg"]}}', encoding="utf-8")
    (pub.RELEASE_DIR / "bundle" / "nsis").mkdir(parents=True)
    (pub.RELEASE_DIR / "bundle" / "nsis" / "OpenDeX_0.1.0_x64-setup.exe").write_bytes(b"setup")
    pub.publish(since=0)
    assert sorted(p.name for p in pub.DOWNLOAD_DIR.iterdir()) == [
        "OpenDeX_0.1.0_windows-x64_portable.zip", "OpenDeX_0.1.0_x64-setup.exe", "SHA256SUMS.txt"]
