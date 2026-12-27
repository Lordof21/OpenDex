"""Which video codec a stream is asked for. The interface tries every codec on this computer (frontend/src/media/decodable.js) and says
which ones came out as a picture, best first; "auto" is the first of them, and a codec the user chose that cannot be decoded here is
replaced by it. Until the interface has spoken every codec counts as decodable, as before.

The PHONE has a say as well: a codec it can only encode in software (or not at all) costs its processor, its battery and most of the
frame rate, and a software HEVC encoder may refuse a window's size altogether. "auto" is the best codec that this computer decodes
AND the phone encodes in hardware; until the phone has been asked, everything is as before."""
from __future__ import annotations

import logging
from collections.abc import Sequence

log = logging.getLogger(__name__)

CODECS = ("h265", "h264", "av1")
_decodable: tuple[str, ...] = CODECS
_measured = False                    # the interface has said what it decodes
_encoders: dict[str, str] = {}       # the bound phone's: codec → "hw" | "hybrid" | "sw"; empty: not asked yet


def set_decodable(codecs: Sequence[str]) -> bool:
    """True when the answer changes what a stream would be asked for."""
    global _decodable, _measured
    known = tuple(dict.fromkeys(c for c in codecs if c in CODECS))
    if not known:
        return False
    before = _answers()
    _decodable, _measured = known, True
    return before != _answers()


def decodable(codec: str) -> bool:
    return codec in _decodable


def decodable_known() -> list[str] | None:
    """What this computer decodes, best first; None before the interface has tried."""
    return list(_decodable) if _measured else None


def encoders() -> dict[str, str]:
    return dict(_encoders)


def set_encoders(encoders: dict[str, str] | None) -> bool:
    """What the bound phone encodes, and how (None or empty: unknown). True when a stream would now be asked for another codec."""
    global _encoders
    before = _answers()
    _encoders = {c: kind for c, kind in (encoders or {}).items() if c in CODECS}
    return before != _answers()


def _answers() -> dict[str, str]:
    return {c: answer(c) for c in ("auto", *CODECS)}


def _best() -> str:
    for kinds in (("hw",), ("hybrid",), ("sw",)):
        for codec in _decodable:
            if _encoders.get(codec) in kinds:
                return codec
    return _decodable[0]


def answer(wanted: str | None) -> str:
    """The user's own choice stands even when the phone encodes it in software; one it cannot encode at all is replaced."""
    if wanted in _decodable and (not _encoders or wanted in _encoders):
        return str(wanted)
    return _best()


def resolve(wanted: str | None) -> str:
    """:func:`answer`, for a stream that starts now: a replaced choice is worth a line in the log."""
    used = answer(wanted)
    if wanted not in (None, "auto", used):
        why = "the phone cannot encode it" if wanted in _decodable else "not decodable on this computer"
        log.warning("[codec] %s (%s): %s is used", wanted, why, used)
    return used


def reset() -> None:
    """Tests."""
    global _decodable, _measured, _encoders
    _decodable, _measured, _encoders = CODECS, False, {}
