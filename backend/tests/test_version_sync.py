"""The version number is written in several files and bumped by hand at a release. The update checker compares it with GitHub's
newest release, so a file that was forgotten would make OpenDeX offer the version the user already runs (or hide a real one).
`app/version.py` is the reference; every other place must say the same."""
import json
import re
import tomllib
from pathlib import Path

from app.version import APP_VERSION

ROOT = Path(__file__).resolve().parents[2]


def test_pyproject():
    data = tomllib.loads((ROOT / "backend" / "pyproject.toml").read_text(encoding="utf-8"))
    assert data["project"]["version"] == APP_VERSION


def test_package_json_and_lock():
    pkg = json.loads((ROOT / "frontend" / "package.json").read_text(encoding="utf-8"))
    assert pkg["version"] == APP_VERSION
    lock = json.loads((ROOT / "frontend" / "package-lock.json").read_text(encoding="utf-8"))
    assert lock["version"] == APP_VERSION
    assert lock["packages"][""]["version"] == APP_VERSION


def test_tauri_conf():
    conf = json.loads((ROOT / "frontend" / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
    assert conf["version"] == APP_VERSION


def test_cargo_toml_and_lock():
    cargo = tomllib.loads((ROOT / "frontend" / "src-tauri" / "Cargo.toml").read_text(encoding="utf-8"))
    assert cargo["package"]["version"] == APP_VERSION
    lock = (ROOT / "frontend" / "src-tauri" / "Cargo.lock").read_text(encoding="utf-8")
    match = re.search(r'name = "opendex"\r?\nversion = "([^"]+)"', lock)
    assert match and match.group(1) == APP_VERSION


def test_fastapi_metadata_reads_the_same_number():
    from app.main import create_app

    assert create_app().version == APP_VERSION


def test_no_version_is_written_by_hand_in_the_interface_texts_or_the_download_steps():
    """The start-up screen said v0.9.2 in twenty languages while 0.9.5 was out, and the README named files that did not exist."""
    for path in (ROOT / "frontend" / "src" / "locales").glob("*.json"):
        texts = json.loads(path.read_text(encoding="utf-8"))
        assert not [k for k, v in texts.items() if re.match(r"v0\.", str(v))], path.name
    for name in ("README.md", "README.tr.md"):
        assert not re.search(r"OpenDeX_\d", (ROOT / name).read_text(encoding="utf-8")), name
