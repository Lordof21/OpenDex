"""Which video codec a stream is asked for. The interface tries every codec on this computer (frontend/src/media/decodable.js) and says
which ones came out as a picture, best first; "auto" is the first of them, and a codec the user chose that cannot be decoded here is
replaced by it. Until the interface has spoken every codec counts as decodable, as before."""
from __future__ import annotations

import logging
from typing import Sequence

log = logging.getLogger(__name__)

CODECS = ("h265", "h264", "av1")
_decodable: tuple[str, ...] = CODECS


def set_decodable(codecs: Sequence[str]) -> bool:
    """True when the answer changes what a stream would be asked for."""
    global _decodable
    known = tuple(dict.fromkeys(c for c in codecs if c in CODECS))
    if not known or known == _decodable:
        return False
    before = {c: resolve(c) for c in ("auto", *CODECS)}
    _decodable = known
    return before != {c: resolve(c) for c in ("auto", *CODECS)}


def resolve(wanted: str | None) -> str:
    if wanted in _decodable:
        return str(wanted)
    if wanted not in (None, "auto"):
        log.warning("[codec] %s is not decodable on this computer: %s is used", wanted, _decodable[0])
    return _decodable[0]


def reset() -> None:
    """Tests."""
    global _decodable
    _decodable = CODECS
