"""What macOS and Linux have in common, and the few questions about the network that each answers in
its own way. Everything here is a file, a socket or a small program of the system."""
from __future__ import annotations

import contextlib
import json
import logging
import os
import re
import shutil
import signal
import socket
import struct
import subprocess
import sys
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import psutil  # type: ignore[import-untyped]

from app.storage.private_file import write_private

log = logging.getLogger(__name__)

HOME = Path.home() / ".opendex"
LOCK = HOME / "remote" / "running"
RUN = HOME / "run"                     # of the desktop shell (src-tauri/src/shell_link.rs), mode 0700
SHELL_SOCKET = RUN / "shell.sock"
PHONES = RUN / "phones.json"
CLASS_NET = Path("/sys/class/net")

LET_GO_S = 5.0                         # for an older version of this process to end
SAY_S = 0.3
TOOL_S = 3.0
GATEWAY_S = 10.0
SETTLE_S, SETTLE_LOOK_S = 0.5, 0.04

MAC = sys.platform == "darwin"


def run(*command: str, data: bytes | None = None, within: float = TOOL_S) -> str:
    """What a small program of the system prints; empty when it fails, hangs or is not there."""
    try:
        done = subprocess.run(command, input=data, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, timeout=within, check=True)
    except (OSError, subprocess.SubprocessError) as error:
        log.info("%s: %s", Path(command[0]).name, type(error).__name__)
        return ""
    return done.stdout.decode("utf-8", "replace")


def start(*command: str) -> None:
    """A program that goes on by itself. Raises OSError when it is not there."""
    subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                     stderr=subprocess.DEVNULL, start_new_session=True,
                     env=outside(dict(os.environ)))


def outside(env: dict[str, str]) -> dict[str, str]:
    """An AppImage points the system's libraries to its own, which another program must not load."""
    image = env.get("APPDIR")
    return {name: value for name, value in env.items() if image not in value} if image else env


def settle(look: Callable[[], object], before: object) -> None:
    """A window that was told to move does so a little later. Returns once it has, and rests."""
    until, last = time.monotonic() + SETTLE_S, before
    while time.monotonic() < until:
        time.sleep(SETTLE_LOOK_S)
        now = look()
        if now == last != before:
            return
        last = now


# --- one copy ---

def single_instance(version: str, path: Path = LOCK) -> Any | None:
    """An open file to keep while the process lives, or None while another one has it. A copy of
    another version is asked to end: an update has replaced the program under it."""
    import fcntl

    path.parent.mkdir(parents=True, exist_ok=True)
    file = path.open("a+", encoding="utf-8")
    until = time.monotonic() + LET_GO_S
    is_asked = False
    while True:
        try:
            fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)  # type: ignore[attr-defined]
            break
        except OSError:
            file.seek(0)
            pid, _, other = file.read().strip().partition(" ")
            if other == version or not pid.isdigit() or time.monotonic() > until:
                file.close()
                return None
            if not is_asked:
                is_asked = True
                with contextlib.suppress(OSError):
                    os.kill(int(pid), signal.SIGTERM)
            time.sleep(0.1)
    file.seek(0)
    file.truncate()
    file.write(f"{os.getpid()} {version}")
    file.flush()
    return file


# --- the network ---

_gateway: tuple[float, tuple[str, ...]] = (-GATEWAY_S, ())


def gateway() -> tuple[str, ...]:
    """Asked every two seconds while a QR code is shown, so the answer is kept for a while."""
    global _gateway
    if time.monotonic() - _gateway[0] > GATEWAY_S:
        if MAC:
            found = re.search(r"gateway: (\d+(?:\.\d+){3})", run("/sbin/route", "-n", "get", "default"))
            _gateway = time.monotonic(), (found.group(1),) if found else ()
        else:
            with contextlib.suppress(OSError):
                _gateway = time.monotonic(), routed(Path("/proc/net/route").read_text("ascii"))
    return _gateway[1]


def routed(table: str) -> tuple[str, ...]:
    """The next hop of the default route in Linux' table, where addresses stand backwards."""
    for line in table.splitlines()[1:]:
        fields = line.split()
        if len(fields) > 3 and fields[1] == "00000000" and int(fields[3], 16) & 2:
            return (socket.inet_ntoa(struct.pack("<I", int(fields[2], 16))),)
    return ()


def is_wired(name: str) -> bool:
    return name in _cables() if MAC else not (CLASS_NET / name / "wireless").exists()


def is_virtual(name: str) -> bool:
    """Linux says which cards have a device behind them. Docker's, for example, have none."""
    return not MAC and CLASS_NET.exists() and not (CLASS_NET / name / "device").exists()


def _cables() -> frozenset[str]:
    return cables(run("/usr/sbin/networksetup", "-listallhardwareports"))


def cables(ports: str) -> frozenset[str]:
    """macOS calls every card enN and only tells in this list which one is the Wi-Fi."""
    found = re.findall(r"Hardware Port: (.+)\nDevice: (\S+)", ports)
    return frozenset(device for name, device in found
                     if re.search(r"ethernet|\blan\b", name, re.IGNORECASE))


def address_changes() -> Iterator[None]:
    """Waits inside the system, and comes back whenever an address or a card has changed."""
    if MAC:
        route = 17                             # AF_ROUTE
        line = socket.socket(route, socket.SOCK_RAW, 0)
    else:
        links, addresses = 0x1, 0x10           # RTMGRP_LINK, RTMGRP_IPV4_IFADDR
        netlink: int = socket.AF_NETLINK       # type: ignore[attr-defined,unused-ignore]
        line = socket.socket(netlink, socket.SOCK_RAW, 0)
        line.bind((0, links | addresses))
    with line:
        while line.recv(65_536):
            yield


# --- OpenDeX itself ---

def shell_signs(file: Path = PHONES, line: Path = SHELL_SOCKET) -> Callable[[str, bool], None]:
    """Tells OpenDeX's shell whether a phone's app is here (frontend/src-tauri/src/arrival.rs). The
    file is for a shell that starts later, the socket for one that waits already."""
    here: dict[str, bool] = {}
    with contextlib.suppress(OSError):         # of a run that was killed
        file.unlink(missing_ok=True)

    def show(android_id: str, is_here: bool) -> None:
        here[android_id] = is_here
        try:
            write_private(file, json.dumps(here))
        except OSError as error:
            log.warning("the shell cannot read who is here: %s", error.errno)
        with contextlib.suppress(OSError), socket.socket(socket.AF_UNIX) as shell:  # type: ignore[attr-defined,unused-ignore]
            shell.settimeout(SAY_S)
            shell.connect(str(line))
            shell.sendall(json.dumps({"op": "phone", "id": android_id, "here": is_here}).encode() + b"\n")
            shell.recv(64)

    return show


def shell_copy(text: str, line: Path = SHELL_SOCKET) -> bool:
    """Onto the clipboard by way of OpenDeX's shell, which has a window and may own one."""
    data = text.encode("utf-8", "replace")
    try:
        with socket.socket(socket.AF_UNIX) as shell:  # type: ignore[attr-defined,unused-ignore]
            shell.settimeout(TOOL_S)
            shell.connect(str(line))
            shell.sendall(json.dumps({"op": "write_text", "len": len(data)}).encode() + b"\n" + data)
            return json.loads(shell.recv(4_096)).get("ok") is True
    except (OSError, ValueError, AttributeError):
        return False


def opendex_command(arguments: tuple[str, ...], me: Path | None = None) -> list[str] | None:
    """How OpenDeX is started or brought in front. None where it is not installed."""
    me = me or Path(psutil.Process().exe())
    if MAC:
        # …/OpenDeX.app/Contents/Library/LoginItems/OpenDeX Remote.app/Contents/MacOS/opendex-remote
        app = next((place for place in me.parents if place.name == "OpenDeX.app"), None)
        if app is None:
            return None
        # An app that runs already gets no arguments from `open`, but it does get an address.
        return ["/usr/bin/open", "opendex://launcher" if "--launcher" in arguments else str(app)]
    program = os.environ.get("APPIMAGE") or shutil.which("opendex")
    return [program, *arguments] if program else None
