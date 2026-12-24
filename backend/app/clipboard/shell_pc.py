"""This computer's clipboard off Windows, asked of the desktop shell (frontend/src-tauri/src/shell_link.rs) over a socket only this
user can open: AppKit's pasteboard and GTK's clipboard belong to a program with a desktop session, which this process is not.

The same four functions as pc.py has for Windows. No shell (a backend started by hand, a plain browser): the clipboard is empty and
never changes, and writing raises OSError."""
from __future__ import annotations

import json
import socket
import threading
from pathlib import Path

SOCKET = Path.home() / ".opendex" / "run" / "shell.sock"
#: The counter is asked on the event loop, once a second: it must never hold it up. Content may wait for the owner of a copy.
QUICK_S = 0.25
CONTENT_S = 8.0
MAX_BYTES = 32 * 1024 * 1024


class _Link:
    """One connection, kept. A request that fails on an old one (the shell was restarted) is made once more on a new one."""

    def __init__(self, path: Path) -> None:
        self._path = path
        self._lock = threading.Lock()
        self._socket: socket.socket | None = None
        self._stream = None

    def _open(self) -> None:
        self._socket = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self._socket.settimeout(QUICK_S)
        self._socket.connect(str(self._path))
        self._stream = self._socket.makefile("rb")

    def _close(self) -> None:
        for part in (self._stream, self._socket):
            if part is not None:
                part.close()
        self._socket = self._stream = None

    def _exchange(self, request: bytes, timeout_s: float) -> tuple[dict, bytes]:
        if self._socket is None:
            self._open()
        self._socket.settimeout(timeout_s)
        self._socket.sendall(request)
        line = self._stream.readline(4096)
        if not line.endswith(b"\n"):
            raise ConnectionError("the shell closed the link")
        head = json.loads(line)
        size = int(head.get("len") or 0)
        if not 0 <= size <= MAX_BYTES:
            raise ConnectionError("the shell sent nonsense")
        data = self._stream.read(size) if size else b""
        if len(data) != size:
            raise ConnectionError("the shell closed the link")
        return head, data

    def ask(self, op: str, body: bytes = b"", *, timeout_s: float = CONTENT_S) -> tuple[dict, bytes]:
        request = json.dumps({"op": op, "len": len(body)}).encode() + b"\n" + body
        # `sequence` comes from the event loop: while another thread waits for content it does not queue behind it.
        if not self._lock.acquire(timeout=timeout_s):
            raise TimeoutError("the shell is busy")
        try:
            fresh = self._socket is None
            try:
                head, data = self._exchange(request, timeout_s)
            except TimeoutError:
                self._close()                      # its late answer would be taken for the next one's
                raise
            except (OSError, ValueError):
                self._close()
                if fresh:
                    raise
                head, data = self._exchange(request, timeout_s)
        except ValueError as exc:
            self._close()
            raise OSError("the shell sent nonsense") from exc
        finally:
            self._lock.release()
        if not head.get("ok"):
            raise OSError(head.get("error") or "the shell refused")
        return head, data


_link = _Link(SOCKET)
_last_sequence = 0


def sequence() -> int:
    """As known: an unreachable shell is "nothing changed", not an error on every look."""
    global _last_sequence
    try:
        _last_sequence = int(_link.ask("sequence", timeout_s=QUICK_S)[0].get("value") or 0)
    except OSError:
        pass
    return _last_sequence


def read():
    from .pc import Content

    try:
        head, data = _link.ask("read")
    except (FileNotFoundError, ConnectionRefusedError):
        return Content("none")
    kind = head.get("kind")
    return Content(kind if kind in ("text", "image") and data else "none", data, bool(head.get("private")))


def write_text(text: str) -> None:
    _link.ask("write_text", text.replace("\r\n", "\n").encode())


def write_image(png: bytes) -> None:
    _link.ask("write_image", png)
