"""What the interface shows beside each video codec: does the phone encode it, by its chip or in software; does this computer decode it;
and which codec a stream is asked for when the user picks it. Nothing is decided here (codec_choice.py and encoder_rescue.py do that):
the interface repeats their answer instead of working one out of its own."""
from __future__ import annotations

from typing import Any, Literal
from collections.abc import Callable

from . import codec_choice, encoder_rescue

# none: no phone. asking: its list has not come yet. silent: it was asked and did not say (then nothing is held against a codec). known.
PhoneSays = Literal["none", "asking", "silent", "known"]

tell: Callable[[dict[str, Any]], None] | None = None       # hands a changed report to the interface (bootstrap/context.py)
_phone: PhoneSays = "none"
_told: dict[str, Any] | None = None


def phone(says: PhoneSays) -> None:
    global _phone
    _phone = says
    changed()


def is_asking() -> bool:
    return _phone == "asking"


def snapshot() -> dict[str, Any]:
    """`encoders`: codec → "hw" | "hybrid" | "sw", without those that took the phone's server down; null while the phone has not said.
    `decodable`: what this computer decodes; null until the interface has tried. `used`: choice → the codec that is asked for."""
    encoders = (encoder_rescue.kinds() or codec_choice.encoders()) if _phone == "known" else None
    return {
        "phone": _phone,
        "encoders": encoders,
        "decodable": codec_choice.decodable_known(),
        "used": {c: encoder_rescue.pick(codec_choice.answer(c))[0] for c in ("auto", *codec_choice.CODECS)},
    }


def changed() -> None:
    """Something the report rests on may have changed: told once, and only if it did."""
    global _told
    now = snapshot()
    if now == _told:
        return
    _told = now
    if tell is not None:
        tell(now)


def reset() -> None:
    """Tests."""
    global tell, _phone, _told
    tell, _phone, _told = None, "none", None
