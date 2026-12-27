"""scripts/build_mobile.py and backend/build_remote.py: what decides whether something is built, and what would stop a wrong package.
The builds themselves need the Android SDK, the signing key and Windows."""
import hashlib
import importlib.util
import json
import re
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
import build_remote  # noqa: E402

CERT = "ab" * 32


@pytest.fixture
def mobile(tmp_path, monkeypatch):
    spec = importlib.util.spec_from_file_location("build_mobile", ROOT / "scripts" / "build_mobile.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module, "APK", tmp_path / "opendex-mobile.apk")
    monkeypatch.setattr(module, "ABOUT", tmp_path / "opendex-mobile.json")
    return module


@pytest.fixture
def checkout(tmp_path):
    root = tmp_path / "repo"
    for name, text in (("mobile/src/App.tsx", "a\n"), ("mobile/tests/a.test.ts", "t"), ("mobile/README.md", "r"),
                       ("docs/PHONE_APP_PROTOCOL.md", "p"), (".gitignore", "mobile/android/\n")):
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_bytes(text.encode())
    subprocess.run(["git", "init", "-q"], cwd=root, check=True)
    subprocess.run(["git", "add", "."], cwd=root, check=True)
    return root


def test_only_what_ends_up_in_the_app_counts_as_a_change(mobile, checkout):
    before = mobile.source_hash(checkout)
    (checkout / "mobile/tests/a.test.ts").write_text("other")
    (checkout / "mobile/README.md").write_text("other")
    (checkout / "mobile/android").mkdir()
    (checkout / "mobile/android/build.gradle").write_text("generated")
    (checkout / "mobile/src/App.tsx").write_bytes(b"a\r\n")
    assert mobile.source_hash(checkout) == before
    (checkout / "mobile/src/New.tsx").write_text("not committed yet")
    changed = mobile.source_hash(checkout)
    assert changed != before
    (checkout / "docs/PHONE_APP_PROTOCOL.md").write_text("q")
    assert mobile.source_hash(checkout) not in (before, changed)


def test_the_short_folder_holds_the_sources_and_empties_only_itself(mobile, checkout, tmp_path, monkeypatch):
    short = tmp_path / "s"
    monkeypatch.setattr(mobile, "SHORT_DIR", short)
    assert (mobile.short_copy(checkout) / "src/App.tsx").read_text() == "a\n"
    (short / "mobile/old.txt").write_text("from the last build")
    mobile.short_copy(checkout)
    assert not (short / "mobile/old.txt").exists()
    (short / mobile.MARK).unlink()
    with pytest.raises(mobile.BuildError):        # somebody else's folder
        mobile.short_copy(checkout)
    assert (short / "mobile/src/App.tsx").is_file()


def test_a_development_build_keeps_what_it_made_and_writes_only_changes(mobile, checkout, tmp_path, monkeypatch):
    monkeypatch.setattr(mobile, "SHORT_DIR", tmp_path / "short")
    app = mobile.short_copy(checkout, keep=True) / "src/App.tsx"
    mobile.short_copy(checkout, keep=True)
    made = tmp_path / "short/mobile/android/made"
    made.parent.mkdir()
    made.touch()
    before = app.stat().st_mtime_ns
    (checkout / "mobile/src/New.tsx").write_text("n")
    mobile.short_copy(checkout, keep=True)
    assert made.exists() and app.stat().st_mtime_ns == before and app.with_name("New.tsx").exists()
    (checkout / "mobile/src/New.tsx").unlink()
    mobile.short_copy(checkout, keep=True)
    assert not app.with_name("New.tsx").exists()
    mobile.short_copy(checkout)
    assert not made.exists(), "a release is built from nothing but the sources"


def test_without_a_ninja_for_long_paths_the_build_does_not_begin(mobile, tmp_path, monkeypatch):
    monkeypatch.setattr(mobile.sys, "executable", str(tmp_path / "python.exe"))
    with pytest.raises(mobile.BuildError, match="ninja"):
        mobile.long_paths(tmp_path / "s/mobile")
    (tmp_path / "ninja.exe").touch()
    (tmp_path / "s").mkdir()
    script = Path(mobile.long_paths(tmp_path / "s/mobile")[-1]).read_text("utf-8")
    assert (tmp_path / "ninja.exe").as_posix() in script and script.count("{") == script.count("}")


def test_an_app_is_current_only_as_the_very_file_that_was_built(mobile):
    signed = mobile.APK.with_name("signed.apk")
    signed.write_bytes(b"signed")
    mobile.publish(signed, {"version_code": 3, "source": "s"})
    about = mobile.known()
    assert about == {"version_code": 3, "source": "s", "sha256": hashlib.sha256(b"signed").hexdigest()}
    assert mobile.is_current(about, "s") and not mobile.is_current(about, "other")
    mobile.APK.write_bytes(b"else")
    assert not mobile.is_current(about, "s")
    assert not mobile.is_current({}, "s")


def test_a_change_needs_a_higher_version(mobile):
    before = {"source": "old", "version_code": 7}
    mobile.check_version({}, "new", 1)
    mobile.check_version(before, "new", 8)
    mobile.check_version(before, "old", 7)       # the .apk was lost, nothing else has changed
    with pytest.raises(mobile.BuildError, match="8 yap"):
        mobile.check_version(before, "new", 7)


def test_the_version_is_read_from_the_real_file(mobile):
    assert mobile.written_version((ROOT / "mobile" / "app.config.ts").read_text(encoding="utf-8")) >= 1


def test_the_finished_app_describes_itself(mobile):
    output = "package: name='com.opendex.phone' versionCode='4' versionName='1.1.0' platformBuildVersionName='17'\nsdkVersion:'29'\n"
    assert mobile.described(output) == {"package": "com.opendex.phone", "version_code": 4, "version_name": "1.1.0"}
    with pytest.raises(mobile.BuildError):
        mobile.described(output.replace("com.opendex.phone", "com.opendex.phone.dev"))


def test_two_signers_are_no_signer(mobile):
    line = "Signer #1 certificate SHA-256 digest: {}\n"
    assert mobile.cert_of("Verifies\n" + line.format(CERT)) == CERT
    for output in ("", line.format(CERT) + line.format("cd" * 32)):
        with pytest.raises(mobile.BuildError):
            mobile.cert_of(output)


def test_the_password_is_never_in_a_command_line(mobile, tmp_path, monkeypatch):
    commands = []
    monkeypatch.setenv("OPENDEX_KEYSTORE", "key.jks")
    monkeypatch.setenv("OPENDEX_KEYSTORE_PASS", "secret-word")
    monkeypatch.setattr(mobile, "run", lambda *command, **_env: commands.append(command))
    monkeypatch.setattr(mobile, "told", lambda *command: commands.append(command) or f"certificate SHA-256 digest: {CERT}")
    signed = mobile.sign(tmp_path / "app-release.apk", tmp_path, CERT)
    assert signed == tmp_path / "opendex-mobile.apk"
    assert not any("secret-word" in str(part) for command in commands for part in command)
    with pytest.raises(mobile.BuildError, match="companion_key"):
        mobile.sign(tmp_path / "app-release.apk", tmp_path, "cd" * 32)
    monkeypatch.delenv("OPENDEX_KEYSTORE_PASS")
    with pytest.raises(mobile.BuildError, match="OPENDEX_KEYSTORE"):
        mobile.sign(tmp_path / "app-release.apk", tmp_path, CERT)


# --- the remote control process ---


def test_the_process_is_a_folder_without_a_console():
    args = build_remote.nuitka_args(Path("python"))
    assert "--standalone" in args and "--onefile" not in args
    if sys.platform == "win32":
        assert "--windows-console-mode=disable" in args
    assert "--include-package=av" in args
    assert args[-1] == str(build_remote.ENTRY_POINT) and build_remote.ENTRY_POINT.is_file() and build_remote.ICON.is_file()


def test_a_missing_library_stops_the_build(tmp_path, monkeypatch):
    monkeypatch.setattr(build_remote, "WINDOWS", True)
    python = tmp_path / "Scripts" / "python.exe"
    with pytest.raises(build_remote.BuildError):
        build_remote.add_iroh(tmp_path, python)
    package = tmp_path / "Lib" / "site-packages" / "iroh"
    package.mkdir(parents=True)
    (package / "iroh_ffi.dll").write_bytes(b"library")
    out = tmp_path / "out"
    out.mkdir()
    build_remote.add_iroh(out, python)
    assert (out / "iroh" / "iroh_ffi.dll").read_bytes() == b"library"


def test_the_library_of_the_other_systems_lies_elsewhere(tmp_path, monkeypatch):
    monkeypatch.setattr(build_remote, "WINDOWS", False)
    package = tmp_path / "lib" / f"python{build_remote.PYTHON}" / "site-packages" / "iroh"
    package.mkdir(parents=True)
    (package / "libiroh_ffi.so").write_bytes(b"library")
    build_remote.add_iroh(tmp_path, tmp_path / "bin" / "python")
    assert (tmp_path / "iroh" / "libiroh_ffi.so").read_bytes() == b"library"


def test_a_mac_is_told_why_it_is_asked(tmp_path):
    import plistlib

    about = tmp_path / "Info.plist"
    about.write_bytes(plistlib.dumps({"CFBundleExecutable": "opendex-remote"}))
    build_remote.describe(about)
    said = plistlib.loads(about.read_bytes())
    assert said["CFBundleExecutable"] == "opendex-remote" and said["LSUIElement"] is True
    assert said["CFBundleIdentifier"] == build_remote.IDENTIFIER and said["NSBonjourServices"] == ["_opendex-phone._udp"]
    assert plistlib.loads(build_remote.ENTITLEMENTS.read_bytes())["com.apple.security.automation.apple-events"] is True


def test_all_systems_ship_the_same_versions():
    """What two of them share has one version: iroh, above all, has to be the app's."""
    folder = build_remote.BACKEND_DIR / "opendex_remote"
    lists = [dict(line.split("==") for line in (folder / name).read_text(encoding="utf-8").split() if "==" in line)
             for name in ("requirements.txt", "requirements-macos.txt", "requirements-linux.txt")]
    for other in lists[1:]:
        assert {name: lists[0][name] for name in lists[0].keys() & other.keys()} == {name: other[name] for name in lists[0].keys() & other.keys()}
        assert "iroh" in other


def test_the_other_packages_find_the_process_where_it_is_built():
    tauri = ROOT / "frontend" / "src-tauri"
    mac = json.loads((tauri / "tauri.remote.macos.conf.json").read_text(encoding="utf-8"))["bundle"]["macOS"]["files"]
    assert mac == {f"Library/LoginItems/{build_remote.APP}": f"../../backend/dist/{build_remote.APP}"}
    assert f"Contents/Library/LoginItems/{build_remote.APP}" in (tauri / "src" / "remote.rs").read_text(encoding="utf-8")
    linux = json.loads((tauri / "tauri.remote.linux.conf.json").read_text(encoding="utf-8"))["bundle"]["resources"]
    assert linux == {"../../backend/dist/opendex-remote/": "remote/"}


def test_a_program_that_cannot_load_ffmpeg_is_not_packed(tmp_path, monkeypatch):
    asked = []

    def run(command, **_options):
        asked.append(command[1])
        return SimpleNamespace(returncode=int(command[1] == "--chain"))

    monkeypatch.setattr(build_remote.subprocess, "run", run)
    with pytest.raises(build_remote.BuildError, match="--chain"):
        build_remote.check(tmp_path / build_remote.PROGRAM)
    assert asked == ["--version", "--parts", "--chain"]


# --- the two installers ---


def test_both_installers_open_the_same_door():
    """One UDP port, for this program, from the local network."""
    from opendex_remote.protocol import UDP_PORT

    tauri = ROOT / "frontend" / "src-tauri"
    conf = json.loads((tauri / "tauri.remote.conf.json").read_text(encoding="utf-8"))["bundle"]
    msi = (tauri / conf["windows"]["wix"]["fragmentPaths"][0]).read_text(encoding="utf-8")
    setup = (tauri / conf["windows"]["nsis"]["installerHooks"]).read_text(encoding="utf-8")
    assert conf["windows"]["wix"]["componentRefs"] == re.findall(r'<Component Id="(\w+)"', msi)
    assert re.findall(r'Port="(\d+)"', msi) == [str(UDP_PORT)] * 2 and f"localport={UDP_PORT} " in setup
    assert msi.count(r'Program="[INSTALLDIR]remote\opendex-remote.exe"') == 2 and r'program="$INSTDIR\remote\opendex-remote.exe"' in setup
    assert msi.count('Scope="localSubnet"') == 2 and "remoteip=localsubnet" in setup
    assert set(re.findall(r'Profile="(\w+)"', msi)) == {"private", "domain"} and "profile=private,domain" in setup
    for rule in re.findall(r'FirewallException Id="\w+" Name="([^"]+)"', msi):
        assert f'delete rule name="{rule}"' in setup       # going from one installer to the other leaves no second rule
