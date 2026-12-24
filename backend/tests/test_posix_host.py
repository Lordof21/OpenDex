"""What differs on macOS and Linux and can be read without them."""
from pathlib import Path

from app.fs import roots
from app.updates.install_kind import detect


def test_translated_linux_folders(tmp_path, monkeypatch):
    monkeypatch.delenv("XDG_CONFIG_HOME", raising=False)
    (tmp_path / ".config").mkdir()
    (tmp_path / ".config" / "user-dirs.dirs").write_text(
        '# comment\nXDG_DESKTOP_DIR="$HOME/Masaüstü"\nXDG_DOWNLOAD_DIR="$HOME/İndirilenler"\nXDG_MUSIC_DIR="$HOME/"\n', encoding="utf-8")
    assert roots._xdg_folders(tmp_path) == {"desktop": tmp_path / "Masaüstü", "downloads": tmp_path / "İndirilenler"}


def test_how_this_copy_was_installed(monkeypatch):
    monkeypatch.delenv("APPIMAGE", raising=False)
    kind = lambda exe, platform: detect(packaged=True, executable=exe, platform=platform)  # noqa: E731
    assert kind("/Applications/OpenDeX.app/Contents/MacOS/opendex-backend", "darwin").kind == "dmg"
    assert Path(kind("/Applications/OpenDeX.app/Contents/MacOS/opendex-backend", "darwin").location).name == "OpenDeX.app"
    monkeypatch.setenv("APPIMAGE", "/home/a/OpenDeX.AppImage")
    assert kind("/tmp/.mount/usr/bin/opendex-backend", "linux").kind == "appimage"
