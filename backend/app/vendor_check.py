"""The programs that OpenDeX puts on the phone are what was built: vendor/<file> is compared with vendor/<file>.sha256 before a push.

A download that broke off, a disk error or a scanner that "cleaned" a file otherwise shows as a bare "Aborted" on the phone. (It is no
lock against somebody who can write to vendor/: they could write the sum as well.) A file without a sum beside it, and a server that the
user names in OPENDEX_SCRCPY_SERVER_PATH, are taken as they are."""
from __future__ import annotations

import hashlib
from pathlib import Path

from .config import VENDOR_DIR

_checked: dict[Path, tuple[int, int]] = {}


class DamagedVendorFile(RuntimeError):
    pass


def intact(path: Path | str) -> Path:
    """``path``, after the comparison; raises DamagedVendorFile. A file is read once and then only when it has changed."""
    path = Path(path)
    sums = path.with_name(path.name + ".sha256")
    if path.parent != VENDOR_DIR or not sums.is_file():
        return path
    about = path.stat()
    state = (about.st_mtime_ns, about.st_size)
    if _checked.get(path) != state:
        wanted = sums.read_text(encoding="utf-8").split()[:1]
        if [hashlib.sha256(path.read_bytes()).hexdigest()] != wanted:
            raise DamagedVendorFile(f"{path.name} bozuk ya da değiştirilmiş (sha256 uyuşmuyor); telefona gönderilmedi. OpenDeX'i yeniden kurun.")
        _checked[path] = state
    return path
