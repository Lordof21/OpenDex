"""Which of the phone's video encoders a stream is asked of, once one of them has taken the server down with it.

A phone's own encoder may end the whole process instead of refusing: Exynos phones do at `configure` ("stack corruption detected" in
libstagefright, exit code 134: Galaxy A15, A50, Note 10; Android-Dex issues #183, #253, #285), and a Qualcomm one on Android 16 (#112).
No Java code can catch that, so scrcpy's own retries never run, and the next window asks the very same encoder again.

The PC sees it (the server's exit code) and strikes that encoder off for as long as this phone is bound: the next start names another
one. Nothing is remembered beyond that, and nothing changes on a phone whose encoders work: no encoder is named there."""
from __future__ import annotations

import logging
import re
from typing import NamedTuple
from collections.abc import Iterable

from . import codec_choice

log = logging.getLogger(__name__)

# What a shell reports for a process that a signal ended: 128 + SIGILL, SIGTRAP, SIGABRT, SIGBUS, SIGSEGV.
NATIVE_CRASH = frozenset({132, 133, 134, 135, 139})
_KIND_ORDER = {"hw": 0, "hybrid": 1, "sw": 2}

# scrcpy's list, one per line:  --video-codec=h265 --video-encoder=c2.mtk.hevc.encoder   (hw) [vendor] (alias for …)
# Android 9 and older name no kind: Google's own encoders are the software ones there.
_ENCODER_LINE = re.compile(r"--video-codec=(\S+)\s+--video-encoder=([\w.\-]+)(?:\s+\((hw|sw|hybrid)\))?([^\n]*)")


class Encoder(NamedTuple):
    codec: str
    name: str
    kind: str       # "hw" | "hybrid" | "sw"


class EncoderDied(ConnectionError):
    """The server's process was ended by a signal after it had begun to set up its encoder."""

    def __init__(self, codec: str, name: str | None) -> None:
        super().__init__(f"the phone's {codec} encoder ({name or 'its default'}) ended the scrcpy server")
        self.codec, self.name = codec, name


_known: tuple[Encoder, ...] = ()        # in the phone's own order: without a name Android takes the first of a codec
_dead: set[str] = set()


def parse(listing: str) -> list[Encoder]:
    return [
        Encoder(codec, name, kind or ("sw" if name.lower().startswith(("omx.google.", "c2.android.")) else "hw"))
        for codec, name, kind, rest in _ENCODER_LINE.findall(listing)
        if "(alias for" not in rest
    ]


def known() -> bool:
    return bool(_known)


def set_known(encoders: list[Encoder]) -> None:
    global _known
    _known = tuple(e for e in encoders if e.codec in codec_choice.CODECS)


def pick(codec: str) -> tuple[str, str | None]:
    """The codec and the encoder's name (None: the phone's own choice) for a stream that would be asked for in ``codec``."""
    if not _dead:
        return codec, None
    left = _left()
    if not left or _default(codec) not in _dead:
        return codec, None
    # In software H.264 is by far the cheapest for the phone, whatever was wanted.
    best = min(left, key=lambda e: (_KIND_ORDER[e.kind], e.codec != ("h264" if e.kind == "sw" else codec), codec_choice.CODECS.index(e.codec)))
    return best.codec, best.name


def strike(codec: str, name: str | None) -> bool:
    """This encoder ended the server. True when another one is left to try."""
    name = name or _default(codec)
    if name is None or name in _dead:
        return False
    _dead.add(name)
    left = _left()
    log.warning("[Encoder] %s sunucuyu düşürdü, bu telefonda artık istenmiyor; kalan: %s", name, ", ".join(e.name for e in left) or "yok")
    return bool(left)


def forget() -> None:
    """Another phone."""
    global _known
    _known = ()
    _dead.clear()


def best_kinds(encoders: Iterable[Encoder]) -> dict[str, str]:
    """codec → the best kind of encoder among these."""
    best: dict[str, str] = {}
    for codec, _name, kind in encoders:
        if codec not in best or _KIND_ORDER[kind] < _KIND_ORDER[best[codec]]:
            best[codec] = kind
    return best


def kinds() -> dict[str, str] | None:
    """:func:`best_kinds` of what is left of the phone's encoders. None: none of them was struck off."""
    return best_kinds(e for e in _known if e.name not in _dead) if _dead else None


def _default(codec: str) -> str | None:
    return next((e.name for e in _known if e.codec == codec), None)


def _left() -> list[Encoder]:
    return [e for e in _known if e.name not in _dead and codec_choice.decodable(e.codec)]
