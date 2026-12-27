"""Puts the finished release into the repo's download/ folder (called by build_release.py after the installer step).

download/ holds what a user downloads. It is a build output, NOT committed (.gitignore); scripts/release_github.py uploads it to a
GitHub Release (derle_tam.bat --release):
  * OpenDeX_<version>_windows-x64_portable.zip — the app folder as the installer ships it (the Tauri exe, its sidecar, remote/ and vendor/),
    unzipped it runs as-is: the folder layout is the one `tauri build` leaves in frontend/src-tauri/target/release;
  * OpenDeX_<version>_x64-setup.exe — the installer that asks for its language (when tauri.conf.json has "nsis" as a target);
  * OpenDeX_<version>_x64_<wix-language>.msi — only when tauri.conf.json has "msi" as a target, which it has not since 0.9.6;
  * SHA256SUMS.txt — the checksums of them all, in `sha256sum` format.

Every file is taken from THIS build only: a file older than the build's start means the step it comes from did not run
(e.g. --skip-backend keeps an old sidecar), and the publish stops instead of shipping it.
"""
from __future__ import annotations

import hashlib
import json
import os
import pathlib
import shutil
import sys
import tempfile
import zipfile

ROOT_DIR = pathlib.Path(__file__).parent.parent.resolve()
TAURI_DIR = ROOT_DIR / "frontend" / "src-tauri"
RELEASE_DIR = TAURI_DIR / "target" / "release"
DOWNLOAD_DIR = ROOT_DIR / "download"
APP_FOLDER = "OpenDeX"
LEGAL_FILES = ("LICENSE", "THIRD_PARTY_NOTICES.md")
LEGAL_DIR = "LICENSES"
# File times on NTFS are not exact to the second against the clock the build reads: a small slack, not a loophole.
CLOCK_SLACK_S = 5.0


def _tauri_conf() -> dict:
    return json.loads((TAURI_DIR / "tauri.conf.json").read_text(encoding="utf-8"))


def _installers(conf: dict) -> list[pathlib.Path]:
    """The Windows installers this configuration makes `tauri build` write."""
    bundle = conf.get("bundle", {})
    targets, paths = bundle.get("targets", ()), []
    if "msi" in targets:
        languages = bundle.get("windows", {}).get("wix", {}).get("language", "en-US")
        languages = [languages] if isinstance(languages, str) else list(languages)
        paths = [RELEASE_DIR / "bundle" / "msi" / f"OpenDeX_{conf['version']}_x64_{lang}.msi" for lang in languages]
    if "nsis" in targets:
        paths.insert(0, RELEASE_DIR / "bundle" / "nsis" / f"OpenDeX_{conf['version']}_x64-setup.exe")
    return paths


def _portable_name(conf: dict) -> str:
    return f"OpenDeX_{conf['version']}_windows-x64_portable.zip"


def _fresh(path: pathlib.Path, since: float) -> None:
    if not path.is_file():
        raise RuntimeError(f"{path} yok — derlemenin bu adımı üretmemiş")
    if path.stat().st_mtime + CLOCK_SLACK_S < since:
        raise RuntimeError(
            f"{path.name} bu derlemeden ÖNCE üretilmiş ({path.stat().st_mtime:.0f} < {since:.0f}). Eski bir çıktıyı "
            "yayımlamamak için durduruldu — derlemeyi bu adımı da çalıştıracak şekilde (--skip-backend/--skip-installer olmadan) "
            "yeniden çalıştır."
        )


def _sha256(path: pathlib.Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _check_apk(apk: pathlib.Path) -> None:
    """The phone app is built only when mobile/ changed, so its age says nothing: it has to be the one that is described beside it."""
    about = json.loads(apk.with_suffix(".json").read_text(encoding="utf-8"))
    if _sha256(apk) != about["sha256"]:
        raise RuntimeError(f"{apk.name}, {apk.stem}.json'da yazan paket değil — python scripts/build_mobile.py")


def build_portable_zip(target: pathlib.Path, since: float, conf: dict) -> None:
    exe = RELEASE_DIR / "opendex.exe"
    sidecar = RELEASE_DIR / "opendex-backend.exe"
    vendor = RELEASE_DIR / "vendor"
    remote = RELEASE_DIR / "remote"
    for path in (exe, sidecar):
        _fresh(path, since)
    vendor_files = sorted(p for p in vendor.iterdir() if p.is_file()) if vendor.is_dir() else []
    if not vendor_files:
        raise RuntimeError(f"{vendor} boş ya da yok — scrcpy sunucusu ve opendex-tools.jar eksik kalır")
    # Only what THIS build produces must be fresh (the jar). The scrcpy servers in vendor/ are fetched/prebuilt assets that keep their own
    # (old) timestamps — requiring them to be newer than the build stopped every publish after the first one.
    for path in vendor_files:
        if path.suffix == ".jar":
            _fresh(path, since)
        elif path.suffix == ".apk":
            _check_apk(path)
    remote_files = sorted(p for p in remote.rglob("*") if p.is_file())
    if remote / "opendex-remote.exe" not in remote_files:
        raise RuntimeError(f"{remote} içinde opendex-remote.exe yok — telefon uygulaması bu paketle çalışmaz")

    # Written beside the target and renamed into place: a failed zip never replaces the last good one.
    fd, tmp_name = tempfile.mkstemp(suffix=".zip", dir=str(target.parent))
    os.close(fd)
    tmp = pathlib.Path(tmp_name)
    try:
        with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            archive.write(exe, f"{APP_FOLDER}/{exe.name}")
            archive.write(sidecar, f"{APP_FOLDER}/{sidecar.name}")
            for path in vendor_files:
                archive.write(path, f"{APP_FOLDER}/vendor/{path.name}")
            for path in remote_files:
                archive.write(path, f"{APP_FOLDER}/remote/{path.relative_to(remote).as_posix()}")
            # The licence texts and notices travel with the binaries (GPL-3.0, and the MIT/BSD/Apache/OFL notices of what is bundled).
            for name in LEGAL_FILES:
                archive.write(ROOT_DIR / name, f"{APP_FOLDER}/{name}")
            for path in sorted((ROOT_DIR / LEGAL_DIR).glob("*")):
                if path.is_file():
                    archive.write(path, f"{APP_FOLDER}/{LEGAL_DIR}/{path.name}")
        os.replace(tmp, target)
    finally:
        if tmp.exists():
            tmp.unlink()


# What `tauri build` leaves under target/release/bundle on the other systems, one file each.
POSIX_PACKAGES = {"darwin": ("dmg/*.dmg",), "linux": ("deb/*.deb", "rpm/*.rpm", "appimage/*.AppImage")}


def publish_posix(since: float, platform: str = sys.platform) -> list[pathlib.Path]:
    """macOS / Linux: the packages of this build into download/. The checksums are written once, over the files of every system, by the
    release job."""
    copied = []
    for pattern in POSIX_PACKAGES["darwin" if platform == "darwin" else "linux"]:
        found = [p for p in (RELEASE_DIR / "bundle").glob(pattern) if p.stat().st_mtime + CLOCK_SLACK_S >= since]
        if len(found) != 1:
            raise RuntimeError(f"bundle/{pattern}: bu derlemeden tek dosya beklenirken {len(found)} bulundu")
        DOWNLOAD_DIR.mkdir(exist_ok=True)
        copied.append(pathlib.Path(shutil.copy2(found[0], DOWNLOAD_DIR / found[0].name.replace(" ", "_"))))
    return copied


def publish(since: float) -> None:
    """Writes the portable zip, the installers and SHA256SUMS.txt into download/. `since`: the build's start (time.time())."""
    if sys.platform != "win32":
        for path in publish_posix(since):
            print(f"[download]   {path.name}  {path.stat().st_size / 1e6:.1f} MB")
        return
    conf = _tauri_conf()
    installers = _installers(conf)
    for path in installers:
        _fresh(path, since)

    DOWNLOAD_DIR.mkdir(exist_ok=True)
    build_portable_zip(DOWNLOAD_DIR / _portable_name(conf), since, conf)
    for path in installers:
        shutil.copy2(path, DOWNLOAD_DIR / path.name)

    shipped = sorted(p for p in DOWNLOAD_DIR.iterdir() if p.suffix in (".zip", ".msi", ".exe"))
    sums = "".join(f"{_sha256(p)}  {p.name}\n" for p in shipped)
    (DOWNLOAD_DIR / "SHA256SUMS.txt").write_text(sums, encoding="utf-8", newline="\n")

    print(f"[download] {DOWNLOAD_DIR} güncellendi:")
    for p in shipped:
        print(f"[download]   {p.name}  {p.stat().st_size / 1e6:.1f} MB")
    print("[download]   SHA256SUMS.txt yazıldı")
