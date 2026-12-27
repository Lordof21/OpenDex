"""What the desktop shell has to know about the phone while this backend does not run: which one to wait for, and how it may come
back (frontend/src-tauri/src/arrival.rs). One small file beside the settings; no file, nobody to wait for."""
from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Literal
from collections.abc import Iterable

from ..schemas import KnownDevice

log = logging.getLogger(__name__)

FILE = "last-phone.json"
PLAIN_PORT = 5555


def latest(known: Iterable[KnownDevice]) -> KnownDevice | None:
    return max(known, key=lambda phone: phone.last_seen_at, default=None)


def wireless_way(phone: KnownDevice) -> Literal["tls", "plain", "none"]:
    """Paired wireless debugging announces itself on the network. The password-less port does not: it can only be tried."""
    if phone.wireless_debugging_paired:
        return "tls"
    return "plain" if phone.last_known_ip and phone.last_known_port == PLAIN_PORT else "none"


def write(folder: Path, known: Iterable[KnownDevice], *, serial: str | None = None, wireless: bool = True) -> None:
    """``serial``: the phone's own serial number when it was just read; otherwise the one of before is kept."""
    path = folder / FILE
    phone = latest(known)
    try:
        if phone is None:
            path.unlink(missing_ok=True)
            return
        before = _read(path)
        if serial is None and before.get("android_id") == phone.android_id:
            serial = before.get("serial")
        news = {
            "android_id": phone.android_id, "serial": serial or "", "name": (phone.alias or phone.model or "").replace("_", " "),
            "ip": phone.last_known_ip or "", "port": phone.last_known_port or 0,
            "wireless": wireless_way(phone) if wireless else "none",
            "app": wireless,                   # its app coming to this PC is a sign, too (opendex_remote/arrival.py)
        }
        if news != before:
            path.write_text(json.dumps(news), "utf-8")
    except OSError as exc:
        log.info("[LastPhone] not written: %s", exc)


def _read(path: Path) -> dict:
    try:
        content = json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        return {}
    return content if isinstance(content, dict) else {}
