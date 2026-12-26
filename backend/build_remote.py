"""Compiles the remote control process (opendex_remote/) into the folder that the installer puts beside OpenDeX.

    python backend/build_remote.py        →  backend/dist/opendex-remote/opendex-remote.exe      Windows
                                             backend/dist/opendex-remote/opendex-remote          Linux
                                             backend/dist/OpenDeX Remote.app                     macOS

On a Mac it is an app of its own: the user gives the permissions for the pointer and the screen to an app, not to a program. It is signed
here, because Tauri signs only what it has built itself. A folder and not one file: that would unpack itself at every start, which slows the start of Windows down and wakes virus
scanners. It is compiled in an environment of its own, backend/.venv-remote with Python 3.12, because its libraries are pinned and are
none of the backend's.
"""
from __future__ import annotations

import os
import pathlib
import plistlib
import shutil
import subprocess
import sys
import tempfile

from app.version import APP_VERSION
from opendex_remote import runs_here
from opendex_remote.protocol import SERVICE

BACKEND_DIR = pathlib.Path(__file__).parent.resolve()
ENTRY_POINT = BACKEND_DIR / "opendex_remote_main.py"
WINDOWS, MAC = sys.platform == "win32", sys.platform == "darwin"
REQUIREMENTS = BACKEND_DIR / "opendex_remote" / ("requirements.txt" if WINDOWS else f"requirements-{'macos' if MAC else 'linux'}.txt")
WHEELS = BACKEND_DIR / "wheels"                 # PyAV with Windows' own window capture, scripts/build_ffmpeg_wheel.md
VENV_DIR = BACKEND_DIR / ".venv-remote"
WITHOUT_CAPTURE = "OPENDEX_WITHOUT_WINDOW_CAPTURE"     # =1: build all the same; chain.py then takes the place of the window on the screen
BUILD_DIR = BACKEND_DIR / "build" / "remote"
APP = "OpenDeX Remote.app"
OUTPUT_DIR = BACKEND_DIR / "dist" / (APP if MAC else "opendex-remote")
PROGRAM = "opendex-remote.exe" if WINDOWS else "opendex-remote"
ICON = BACKEND_DIR.parent / "frontend" / "src-tauri" / "icons" / ("icon.ico" if WINDOWS else "icon.png")
ENTITLEMENTS = BACKEND_DIR / "opendex_remote" / "remote.entitlements"
IDENTIFIER = "com.opendex.desktop.remote"       # the permissions hang on it: it never changes
# Loaded by name at run time, or with data beside them.
PACKAGES = {"win32": ("winrt",), "darwin": ("objc", "PyObjCTools", "Foundation", "CoreFoundation", "AppKit", "Quartz", "ApplicationServices", "HIServices",
                                    "CoreMedia", "ScreenCaptureKit", "UserNotifications")}.get(sys.platform, ("Xlib", "dbus_fast", "pulsectl"))
PYTHON = "3.12"                 # what the pinned libraries have finished packages for


class BuildError(RuntimeError):
    """Raised for anything that must stop a release build."""


def environment() -> pathlib.Path:
    """The Python of backend/.venv-remote, with exactly the pinned libraries."""
    python = VENV_DIR / ("Scripts/python.exe" if WINDOWS else "bin/python")
    if not python.is_file():
        here = "{}.{}".format(*sys.version_info) == PYTHON
        subprocess.check_call([*([sys.executable] if here else ["py", f"-{PYTHON}"] if WINDOWS else [f"python{PYTHON}"]), "-m", "venv", str(VENV_DIR)])
    subprocess.check_call([str(python), "-m", "pip", "install", "--disable-pip-version-check", "--find-links", str(WHEELS),
                           "-r", str(REQUIREMENTS), "nuitka"])
    if WINDOWS and subprocess.run([str(python), "-c", "from av.filter import Filter; Filter('gfxcapture')"]).returncode != 0:
        if os.environ.get(WITHOUT_CAPTURE) != "1":
            raise BuildError(f"this PyAV cannot show a window: put the wheel of scripts/build_ffmpeg_wheel.md into {WHEELS}, "
                             f"or set {WITHOUT_CAPTURE}=1 to go without it")
        print("[WARN] Without Windows' own window capture: a single window on the phone is cut out of the screen, with whatever lies over it.")
    return python


def nuitka_args(python: pathlib.Path) -> list[str]:
    return [
        str(python), "-m", "nuitka",
        "--standalone",
        "--include-package=opendex_remote",
        "--include-package=av",                             # it finds its own modules at run time
        "--nofollow-import-to=opendex_remote.trial",       # a tool for developers
        *(f"--include-package={name}" for name in PACKAGES),
        "--assume-yes-for-downloads",
        "--remove-output",
        "--python-flag=no_docstrings",
        *_system_args(),
        "--company-name=OpenDeX", "--product-name=OpenDeX", "--file-description=OpenDeX Remote",
        f"--file-version={APP_VERSION}", f"--product-version={APP_VERSION}",
        f"--output-dir={BUILD_DIR}", f"--output-filename={PROGRAM}",
        str(ENTRY_POINT),
    ]


def _system_args() -> list[str]:
    if WINDOWS:
        return ["--windows-console-mode=disable",
                f"--windows-icon-from-ico={ICON}"]          # also the one beside the clock (opendex_remote/tray.py)
    if MAC:
        return ["--macos-create-app-bundle", "--macos-app-name=OpenDeX Remote", f"--macos-signed-app-name={IDENTIFIER}",
                "--macos-app-mode=ui-element", f"--macos-app-version={APP_VERSION}", f"--macos-app-icon={ICON}"]
    return []


def describe(about: pathlib.Path) -> None:
    """What macOS shows to the user when it asks for a permission, and what it asks at all."""
    said = plistlib.loads(about.read_bytes())
    said |= {
        "CFBundleIdentifier": IDENTIFIER, "LSUIElement": True, "LSMinimumSystemVersion": "14.0",
        "NSLocalNetworkUsageDescription": "Your phone finds this Mac in your own network.",
        "NSBonjourServices": [SERVICE],
        "NSAppleEventsUsageDescription": "To show on your phone what Music or Spotify plays, and to wind it from there.",
    }
    about.write_bytes(plistlib.dumps(said))


def sign(app: pathlib.Path) -> None:
    """From the inside out. Without an Apple Developer account ("-") the app runs all the same, but macOS forgets the permissions with
    every new version."""
    identity = os.environ.get("APPLE_SIGNING_IDENTITY") or "-"
    hardened = [] if identity == "-" else ["--options", "runtime", "--timestamp"]
    program = app / "Contents" / "MacOS" / PROGRAM
    inside = [file for file in sorted(app.rglob("*")) if file.is_file() and not file.is_symlink() and file != program and _is_native(file)]
    for file in inside:
        subprocess.check_call(["codesign", "--force", *hardened, "--sign", identity, str(file)])
    subprocess.check_call(["codesign", "--force", *hardened, "--entitlements", str(ENTITLEMENTS), "--sign", identity, str(app)])
    subprocess.check_call(["codesign", "--verify", "--deep", "--strict", str(app)])


def _is_native(file: pathlib.Path) -> bool:
    with file.open("rb") as start:
        return start.read(4) in (b"\xcf\xfa\xed\xfe", b"\xca\xfe\xba\xbe")       # Mach-O, for one processor or for several


def add_iroh(folder: pathlib.Path, python: pathlib.Path) -> None:
    """iroh loads its library by name at run time, which Nuitka cannot see."""
    inside = pathlib.Path("Lib") if WINDOWS else pathlib.Path("lib") / f"python{PYTHON}"
    package = python.parents[1] / inside / "site-packages" / "iroh"
    libraries = [file for ending in ("dll", "so", "dylib") for file in package.glob(f"*.{ending}")]
    if not libraries:
        raise BuildError(f"no library in {package}")
    (folder / "iroh").mkdir(exist_ok=True)
    for library in libraries:
        shutil.copy2(library, folder / "iroh")


def add_winrt(folder: pathlib.Path, python: pathlib.Path) -> None:
    """Windows' own interfaces (opendex_remote/media.py) read a table beside each of their modules, which Nuitka leaves behind."""
    libraries = python.parents[1] / "Lib" / "site-packages"
    tables = sorted((libraries / "winrt").rglob("*.pywinrt"))
    if not tables:
        raise BuildError(f"no table in {libraries / 'winrt'}")
    for table in tables:
        target = folder / table.relative_to(libraries)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(table, target)


def check(program: pathlib.Path) -> None:
    """Starts it as the system would, far from the sources: everything it needs has to be in its folder."""
    with tempfile.TemporaryDirectory() as elsewhere:
        for argument in ("--version", "--parts", "--chain"):     # the last one loads FFmpeg, and ends with its input
            code = subprocess.run([str(program), argument], cwd=elsewhere, stdin=subprocess.DEVNULL, timeout=60).returncode
            if code != 0:
                raise BuildError(f"{program.name} {argument} ended with {code}")


def build() -> pathlib.Path:
    if not runs_here():
        raise BuildError("there is no remote control process for this system (opendex_remote/__init__.py)")
    python = environment()
    subprocess.check_call(nuitka_args(python), cwd=BACKEND_DIR)
    built = BUILD_DIR / f"{ENTRY_POINT.stem}.{'app' if MAC else 'dist'}"
    folder = built / "Contents" / "MacOS" if MAC else built
    add_iroh(folder, python)
    if WINDOWS:
        add_winrt(folder, python)
    if MAC:
        describe(built / "Contents" / "Info.plist")
        sign(built)
    check(folder / PROGRAM)
    if OUTPUT_DIR.exists():      # an older build's libraries must not travel along
        shutil.rmtree(OUTPUT_DIR)
    OUTPUT_DIR.parent.mkdir(exist_ok=True)
    built.replace(OUTPUT_DIR)
    return OUTPUT_DIR if MAC else OUTPUT_DIR / PROGRAM


if __name__ == "__main__":
    try:
        print(f"[OK] {build()}")
    except (BuildError, subprocess.SubprocessError) as error:
        print(f"\n[FAILED] {error}")
        sys.exit(1)
