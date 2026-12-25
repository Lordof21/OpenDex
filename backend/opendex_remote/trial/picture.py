"""Measures the live picture on this PC, without a phone: from the capture of a frame to its encoded
packet in the process that would send it.

    python -m opendex_remote.trial.picture nvidia-screen
    python -m opendex_remote.trial.picture nvidia-window --window "Film" --minutes 30

Something has to move on the screen all the time, a 60 fps video for example. Not packaged.
"""
from __future__ import annotations

import argparse
import asyncio
import csv
import ctypes
import statistics
import sys
import time
from pathlib import Path
from typing import NamedTuple

from ..__main__ import prepare_process
from ..capture import Chain, Opened, Source, Wish
from ..protocol import Problem
from ..win_input import WinInput
from .latency import MINUTE_S, Stop, record_name, shares

RECORDS = Path(__file__).resolve().parents[3] / "docs" / "research" / "phone-picture"
COLUMNS = ["minute", "frames", "p50", "p95", "p99", "fps", "memory_mb"]
FULL_HD = (1920, 1080)
MOST_P95_MS = 12.0
LEAST_FPS = 55
MOST_MORE_MB = 50           # from the second minute, when every pool is full, to the last one


class Minute(NamedTuple):
    minute: int
    frames: float
    p50: float
    p95: float
    p99: float
    fps: float
    memory_mb: float


def main() -> int:
    parser = argparse.ArgumentParser(prog="opendex_remote.trial.picture")
    parser.add_argument("name", type=record_name, help="kaydın adı, ekran kartıyla başlasın")
    parser.add_argument("--window", help="başlığının bir parçası; verilmezse ana monitör")
    parser.add_argument("--minutes", type=int, default=5)
    parser.add_argument("--codec", choices=("h264", "hevc"), default="h264")
    parser.add_argument("--rate", type=int, default=16, help="Mbit/s")
    parser.add_argument("--save", type=Path, help="ilk 10 saniyenin yazılacağı dosya")
    given = parser.parse_args()
    prepare_process()
    try:
        asyncio.run(_measure(given))
    except Stop as stop:
        print(stop, file=sys.stderr)
        return 1
    except Problem as problem:
        print(f"Görüntü bitti: {problem.code}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        pass
    return 0


async def _measure(given: argparse.Namespace) -> None:
    source = _source(given.window)
    wish = Wish(FULL_HD, (given.codec,), given.rate * 1_000_000)
    chain = await Chain.start()
    try:
        opened = await chain.open(source, wish)
        print(f"{opened.codec}_{opened.family}, {opened.width}x{opened.height}. "
              f"{given.minutes} dakika sürer, ekranda hep bir şey oynasın.")
        minutes = await _watch(chain, opened, given.minutes, given.save)
    finally:
        await chain.close()
    RECORDS.mkdir(parents=True, exist_ok=True)
    with (RECORDS / f"{given.name}.csv").open("w", encoding="utf-8", newline="") as file:
        csv.writer(file).writerows([COLUMNS, *minutes])
    for sentence in verdict(minutes):
        print(sentence)


async def _watch(
    chain: Chain, opened: Opened, count: int, save: Path | None,
) -> list[Minute]:
    import psutil

    done: list[Minute] = []
    delays: list[float] = []
    kept = [opened.header]
    process = psutil.Process(chain.pid)
    began = since = time.perf_counter()
    async for frame in chain.frames():
        now = time.perf_counter()
        chain.taken()
        delays.append(now * 1_000 - frame.time_us / 1_000)
        if save is not None:
            if now - began < 10:
                kept.append(bytes(frame.data))
            else:
                save.write_bytes(b"".join(kept))
                save = None
        if now - since < MINUTE_S:
            continue
        done.append(Minute(len(done) + 1, *shares(delays), round(len(delays) / (now - since), 1),
                           round(process.memory_info().private / 2**20)))
        print("dakika {}: {} kare, p50 {}, p95 {}, p99 {} ms, {} fps, {} MB".format(*done[-1]))
        if len(done) == count:
            break
        delays, since = [], now
    return done


def verdict(minutes: list[Minute]) -> list[str]:
    """The three things that decide whether FFmpeg's chain stays."""
    p95 = max(minute.p95 for minute in minutes)
    fps = statistics.median(minute.fps for minute in minutes)
    more = minutes[-1].memory_mb - minutes[min(1, len(minutes) - 1)].memory_mb
    return [
        f"p95 en çok {p95} ms, sınır {MOST_P95_MS} ms: {_held(p95 <= MOST_P95_MS)}",
        f"kare hızı {fps}, sınır {LEAST_FPS}: {_held(fps >= LEAST_FPS)}",
        f"bellek {more:+} MB, sınır +{MOST_MORE_MB} MB: {_held(more <= MOST_MORE_MB)}",
    ]


def _held(is_so: bool) -> str:
    return "tuttu" if is_so else "tutmadı"


def _source(title: str | None) -> Source:
    first = next((at for at in WinInput().monitors() if at.left == at.top == 0), None)
    if first is None:
        raise Stop("Ana monitör bulunamadı.")
    monitor = first.left, first.top, first.right, first.bottom
    return Source(_window(title) if title else 0, monitor, monitor)


def _window(part: str) -> int:
    """The first one from the front that has these words in its title."""
    user32 = ctypes.WinDLL("user32")
    found: list[int] = []

    def visit(window: int, _: int) -> int:
        text = ctypes.create_unicode_buffer(256)
        user32.GetWindowTextW(ctypes.c_void_p(window), text, len(text))
        if part.casefold() in text.value.casefold() and user32.IsWindowVisible(
                ctypes.c_void_p(window)):
            found.append(window)
        return not found

    visitor = ctypes.WINFUNCTYPE(ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p)
    user32.EnumWindows(visitor(visit), None)
    if not found:
        raise Stop(f"Başlığında \"{part}\" geçen açık bir pencere yok.")
    return found[0]


if __name__ == "__main__":
    sys.exit(main())
