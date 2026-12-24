"""Freeing the backend's port from a previous OpenDeX backend (and only from one)."""
from __future__ import annotations

import logging

log = logging.getLogger("app.main")  # one logger for the whole composition root (logging_config keys on this name)


def _is_opendex_listening(port: int) -> bool:
    """True when what answers on `port` is an OpenDeX backend: `/api/health` is open and returns OpenDeX's own shape. A dev
    interpreter's image name (`python.exe`) says nothing — a user's Flask/uvicorn server has the same one."""
    import json
    import urllib.request

    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{int(port)}/api/health", timeout=0.5) as res:  # noqa: S310 — loopback, fixed scheme
            body = json.loads(res.read(2048))
        return isinstance(body, dict) and body.get("ok") is True and body.get("auth") == "bearer" and "version" in body
    except Exception:  # noqa: BLE001 — not answering / not JSON / not ours
        return False


def _is_own_backend_image(image_name: str | None, port: int | None = None) -> bool:
    """Only a previous OpenDeX backend is ever killed for holding the port — never whatever else happens to listen
    on 8710 (a user's own dev server, a different product). Our frozen build is recognised by its image name; a dev
    interpreter (`python*`) only when it ANSWERS as OpenDeX on that port."""
    name = (image_name or "").strip().lower()
    if name.startswith("opendex-backend"):
        return True
    return name.startswith("python") and port is not None and _is_opendex_listening(port)


def _windows_image_name(pid: int) -> str | None:
    """`tasklist` image name of `pid` (Windows only), None when unknown."""
    import csv
    import io
    import subprocess

    res = subprocess.run(
        ["tasklist", "/FI", f"PID eq {int(pid)}", "/FO", "CSV", "/NH"], capture_output=True, text=True, check=False,
    )
    for row in csv.reader(io.StringIO(res.stdout)):
        if len(row) >= 2 and row[1].strip() == str(pid):
            return row[0]
    return None


def _posix_listeners(port: int) -> list[tuple[int, str]]:
    """(pid, program name) of this user's processes listening on `port`. macOS has lsof; on Linux /proc says the same without it."""
    import re
    import subprocess
    import sys
    from pathlib import Path

    if sys.platform == "darwin":
        out = subprocess.run(["/usr/sbin/lsof", "-nP", f"-iTCP:{int(port)}", "-sTCP:LISTEN", "-Fpc"], capture_output=True, text=True, check=False).stdout
        return [(int(pid), name) for pid, name in re.findall(r"^p(\d+)\nc(.*)$", out, re.M)]
    sockets = set()
    for table in ("/proc/net/tcp", "/proc/net/tcp6"):
        try:
            rows = Path(table).read_text().splitlines()[1:]
        except OSError:
            continue
        for row in rows:
            fields = row.split()
            if fields[3] == "0A" and int(fields[1].rsplit(":", 1)[1], 16) == port:   # 0A = LISTEN
                sockets.add(f"socket:[{fields[9]}]")
    found = []
    for process in Path("/proc").glob("[0-9]*"):
        try:
            if any(str(link.readlink()) in sockets for link in (process / "fd").iterdir()):
                program = Path((process / "cmdline").read_bytes().split(b"\0", 1)[0].decode(errors="replace")).name
                found.append((int(process.name), program))
        except OSError:
            continue                                          # another user's process, or one that just ended
    return found


def _end_stale_posix(port: int) -> None:
    import os
    import signal
    import time

    for pid, image in _posix_listeners(port):
        if pid == os.getpid():
            continue
        if not _is_own_backend_image(image, port):
            log.warning("Port %d is held by PID %d (%s) — not an OpenDeX backend, leaving it alone", port, pid, image)
            continue
        log.info("Ending stale backend process %s (PID %d) on port %d...", image, pid, port)
        os.kill(pid, signal.SIGTERM)                          # its own clean-up runs: the phone's servers stop
        for _ in range(50):
            time.sleep(0.1)
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                break
        else:
            os.kill(pid, signal.SIGKILL)


def _kill_stale_process_on_port(port: int) -> None:
    """If a previous orphaned instance of opendex-backend is holding port 8710,
    terminate it so the new code instance can bind cleanly."""
    import os
    import subprocess
    import time

    try:
        if os.name == "nt":
            # argv form (no shell): `port` is an int from Settings, but nothing here should ever be parsed by cmd.exe.
            cmd = [
                "powershell", "-NoProfile", "-Command",
                f"$p = Get-NetTCPConnection -LocalPort {int(port)} -State Listen -ErrorAction SilentlyContinue; "
                "if ($p) { $p | Select-Object -ExpandProperty OwningProcess }",
            ]
            res = subprocess.run(cmd, capture_output=True, text=True, check=False)
            killed = False
            for line in res.stdout.strip().splitlines():
                if not line.strip().isdigit():
                    continue
                pid = int(line.strip())
                if pid == os.getpid():
                    continue
                image = _windows_image_name(pid)
                if not _is_own_backend_image(image, port):
                    log.warning("Port %d is held by PID %d (%s) — not an OpenDeX backend, leaving it alone", port, pid, image)
                    continue
                log.info("Terminating stale backend process %s (PID %d) on port %d...", image, pid, port)
                subprocess.run(["taskkill", "/F", "/PID", str(pid)], capture_output=True, check=False)
                killed = True
            if killed:
                time.sleep(0.5)
        else:
            _end_stale_posix(port)
    except Exception as exc:
        log.warning("Could not auto-kill stale process on port %d: %s", port, exc)
