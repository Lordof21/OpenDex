"""Compiles the remote control process (opendex_remote/) into the folder that the installer puts beside OpenDeX.

    python backend/build_remote.py        →  backend/dist/opendex-remote/opendex-remote.exe

Windows only. A folder and not one file: that would unpack itself at every start, which slows the start of Windows down and wakes virus
scanners. It is compiled in an environment of its own, backend/.venv-remote with Python 3.12, because its libraries are pinned and are
none of the backend's.
"""
from __future__ import annotations

import pathlib
import shutil
import subprocess
import sys
import tempfile

from app.version import APP_VERSION

BACKEND_DIR = pathlib.Path(__file__).parent.resolve()
ENTRY_POINT = BACKEND_DIR / "opendex_remote_main.py"
REQUIREMENTS = BACKEND_DIR / "opendex_remote" / "requirements.txt"
VENV_DIR = BACKEND_DIR / ".venv-remote"
BUILD_DIR = BACKEND_DIR / "build" / "remote"
OUTPUT_DIR = BACKEND_DIR / "dist" / "opendex-remote"
PROGRAM = "opendex-remote.exe"
ICON = BACKEND_DIR.parent / "frontend" / "src-tauri" / "icons" / "icon.ico"
PYTHON = "3.12"                 # what the pinned libraries have finished packages for


class BuildError(RuntimeError):
    """Raised for anything that must stop a release build."""


def environment() -> pathlib.Path:
    """The Python of backend/.venv-remote, with exactly the pinned libraries."""
    python = VENV_DIR / "Scripts" / "python.exe"
    if not python.is_file():
        here = "{}.{}".format(*sys.version_info) == PYTHON
        subprocess.check_call([*([sys.executable] if here else ["py", f"-{PYTHON}"]), "-m", "venv", str(VENV_DIR)])
    subprocess.check_call([str(python), "-m", "pip", "install", "--disable-pip-version-check", "-r", str(REQUIREMENTS), "nuitka"])
    return python


def nuitka_args(python: pathlib.Path) -> list[str]:
    return [
        str(python), "-m", "nuitka",
        "--standalone",
        "--include-package=opendex_remote",
        "--nofollow-import-to=opendex_remote.trial",       # a tool for developers
        "--assume-yes-for-downloads",
        "--remove-output",
        "--python-flag=no_docstrings",
        "--windows-console-mode=disable",
        f"--windows-icon-from-ico={ICON}",                  # also the one beside the clock (opendex_remote/tray.py)
        "--company-name=OpenDeX", "--product-name=OpenDeX", "--file-description=OpenDeX Remote",
        f"--file-version={APP_VERSION}", f"--product-version={APP_VERSION}",
        f"--output-dir={BUILD_DIR}", f"--output-filename={PROGRAM}",
        str(ENTRY_POINT),
    ]


def add_iroh(folder: pathlib.Path, python: pathlib.Path) -> None:
    """iroh loads its library by name at run time, which Nuitka cannot see."""
    package = python.parents[1] / "Lib" / "site-packages" / "iroh"
    libraries = list(package.glob("*.dll"))
    if not libraries:
        raise BuildError(f"no library in {package}")
    (folder / "iroh").mkdir(exist_ok=True)
    for library in libraries:
        shutil.copy2(library, folder / "iroh")


def check(program: pathlib.Path) -> None:
    """Starts it as Windows would, far from the sources: everything it needs has to be in its folder."""
    with tempfile.TemporaryDirectory() as elsewhere:
        code = subprocess.run([str(program), "--version"], cwd=elsewhere, timeout=60).returncode
    if code != 0:
        raise BuildError(f"{program.name} --version ended with {code}")


def build() -> pathlib.Path:
    if sys.platform != "win32":
        raise BuildError("the remote control process exists on Windows only")
    python = environment()
    subprocess.check_call(nuitka_args(python), cwd=BACKEND_DIR)
    built = BUILD_DIR / f"{ENTRY_POINT.stem}.dist"
    add_iroh(built, python)
    check(built / PROGRAM)
    if OUTPUT_DIR.exists():      # an older build's libraries must not travel along
        shutil.rmtree(OUTPUT_DIR)
    OUTPUT_DIR.parent.mkdir(exist_ok=True)
    built.replace(OUTPUT_DIR)
    return OUTPUT_DIR / PROGRAM


if __name__ == "__main__":
    try:
        print(f"[OK] {build()}")
    except (BuildError, subprocess.SubprocessError) as error:
        print(f"\n[FAILED] {error}")
        sys.exit(1)
