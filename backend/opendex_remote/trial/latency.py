"""The tool of the touchpad's trial, for a phone on a cable with the development build of the app.

    python -m opendex_remote.trial.latency pair    once, before the remote control process starts
    python -m opendex_remote.trial.latency keep    leave it running: a cable may be pulled
    python -m opendex_remote.trial.latency record free    the remote control process, measured
    python -m opendex_remote.trial.latency compare free locked

OpenDeX itself will do the first two one day; this file is not packaged.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import csv
import json
import os
import re
import socket
import statistics
import subprocess
import sys
import time
from collections import deque
from collections.abc import Iterator
from pathlib import Path
from typing import Any, NamedTuple

from .. import app, protocol, session
from ..__main__ import main as run_remote
from ..__main__ import single_instance
from ..pointer import POINTER, Pointer
from ..protocol import Motion
from ..store import Store, new_phone

ADB_SERVER = ("127.0.0.1", 5037)
APP = "com.opendex.phone.dev"
AGAIN_S = 2
RECORDS = Path(__file__).resolve().parents[3] / "docs" / "research" / "phone-pad-latency"
COLUMNS = ["minute", "packets", "p50", "p95", "p99", "clock_error"]
MINUTE_S = 60
MOST_WORSE_MS = 2.0     # p95 while JavaScript is locked, against p95 while it is free
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class Stop(Exception):
    """Something only the user can put right; the text says what."""


def main() -> int:
    parser = argparse.ArgumentParser(prog="opendex_remote.trial.latency")
    parser.add_argument("--adb", default=os.environ.get("OPENDEX_ADB_PATH", "adb"))
    parser.add_argument("--serial", help="birden çok telefon takılıysa")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("pair", help="telefonu bu PC ile eşler")
    commands.add_parser("keep", help="kablo her takıldığında hattı yeniden kurar")
    recording = commands.add_parser("record", help="kumanda sürecini ölçerek çalıştırır")
    recording.add_argument("name", type=record_name)
    recording.add_argument("--minutes", type=int, default=5)
    comparing = commands.add_parser("compare", help="iki kaydın farkı")
    comparing.add_argument("before", type=record_name)
    comparing.add_argument("after", type=record_name)
    given = parser.parse_args()
    try:
        {"pair": pair, "keep": keep, "record": record, "compare": compare}[given.command](given)
    except Stop as stop:
        print(stop, file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        pass
    return 0


# --- pair ----------------------------------------------------------------------------------------

def pair(given: argparse.Namespace) -> None:
    if sys.platform == "win32" and single_instance() is None:
        raise Stop("Kumanda süreci açık. Kapat, eşle, sonra yeniden başlat: "
                   "eşleşmeleri yalnız açılırken okur.")
    with watching() as changes:
        ready = next(changes, set())
    if given.serial:
        ready &= {given.serial}
    if len(ready) != 1:
        raise Stop("Kabloyla bağlı ve izin verilmiş tam bir telefon olmalı. Birden çoksa "
                   "--serial ile seç.")
    (serial,) = ready
    carry(given.adb, serial)

    store = Store()
    store.load()
    phone = new_phone("", "", "")
    answer = ask_door(given.adb, serial, "pair", {
        "pc": store.pc, "name": store.name, "link_key": phone.key.hex(),
        "endpoint": "", "addrs": [], "mac": [], "broadcast": "",
    })
    phone.id = answer["phone"]
    phone.name = phone.model = answer["model"]
    asyncio.run(store.add(phone))
    print(f"{phone.model} eşlendi. Şimdi `python -m opendex_remote` ve bu aracın `keep` komutu.")


def ask_door(adb: str, serial: str, method: str, fields: dict[str, Any]) -> dict[str, Any]:
    """One call of the app's ShellDoor. It travels on the shell's input and not in its arguments,
    which other programs may read; whatever comes back wrong is not shown, it may hold the key."""
    text = base64.b64encode(json.dumps(fields).encode()).decode()
    command = f"content call --uri content://{APP}.door --method {method} --extra json:s:{text}\n"
    result = _adb(adb, serial, "shell", given=command)
    found = re.search(r"\bjson=([A-Za-z0-9+/=]+)", result.stdout)
    if found is None:
        raise Stop("Telefondaki uygulama cevap vermedi. Geliştirme derlemesi kurulu mu?")
    answer: dict[str, Any] = json.loads(base64.b64decode(found[1]))
    if not answer.get("ok"):
        raise Stop(f"Uygulama eşlemeyi geri çevirdi: {answer.get('code')}")
    return answer


# --- keep ----------------------------------------------------------------------------------------

def keep(given: argparse.Namespace) -> None:
    """Android forgets `adb reverse` together with the cable."""
    print("Bekleniyor. Bitirmek için Ctrl+C.")
    while True:
        before: set[str] = set()
        with watching() as changes:
            for ready in changes:
                for serial in ready - before:
                    if given.serial in (None, serial):
                        carry(given.adb, serial)
                        print(f"{time.strftime('%H:%M:%S')} hat kuruldu")
                before = ready
        print("adb sunucusu kapandı, yeniden açılması bekleniyor.")
        while not _server_answers():
            time.sleep(AGAIN_S)


def carry(adb: str, serial: str) -> None:
    """The same number on both ends, because the port is part of the proof. All three, since
    either end may have one of them taken; the phone tries them in turn."""
    carried = [
        _adb(adb, serial, "reverse", f"tcp:{port}", f"tcp:{port}").returncode == 0
        for port in protocol.TCP_PORTS
    ]
    if not any(carried):
        raise Stop("adb reverse kurulamadı.")


# --- record --------------------------------------------------------------------------------------

class Ping(NamedTuple):
    """A ping on the phone's clock, its pong on the PC's: milliseconds."""

    left: int
    heard: int
    pc: float


def clock(pings: list[Ping]) -> tuple[float, float]:
    """How far the PC's clock is ahead of the phone's, and by how much that may be wrong. Only the
    fastest round trips count: the slow ones waited somewhere, and nobody knows on which way."""
    best = sorted(pings[-50:], key=lambda ping: ping.heard - ping.left)[:10]
    ahead = statistics.median(ping.pc - (ping.left + ping.heard) / 2 for ping in best)
    return ahead, (best[0].heard - best[0].left) / 2


class Recorder:
    """Sees every ping and every move of the pointer. Neither text nor places are kept."""

    def __init__(self, name: str, minutes: int) -> None:
        self.is_done = False
        self._name = name
        self._minutes = minutes
        self._pings: list[Ping] = []
        self._moves: deque[tuple[int, float]] = deque()   # the finger's time, Windows' answer
        self._asked: tuple[int, float] | None = None      # the last ping, and when it came

    def ping(self, message: dict[str, Any]) -> None:
        now = _now()
        if self._asked is not None and "heard" in message:
            left, came = self._asked
            self._pings.append(Ping(left, left + (message["heard"] - left) % 2**32, came))
        self._asked = (message["at"], now) if "at" in message else None

    def moved(self, finger: int) -> None:
        """On the input thread, after `SendInput` has returned."""
        self._moves.append((finger, _now()))

    async def until_done(self) -> None:
        print(f"Parmağını Pad'de {self._minutes} dakika gezdir.")
        every: list[float] = []
        rows: list[list[float | str]] = []
        for minute in range(1, self._minutes + 1):
            await asyncio.sleep(MINUTE_S)
            delays, wrong = self.minute()
            every += delays
            rows.append([minute, *shares(delays), round(wrong, 2)])
            print("dakika {}: {} paket, p50 {}, p95 {}, p99 {} ms, saat ±{} ms".format(*rows[-1]))
        rows.append(["all", *shares(every), max(row[-1] for row in rows)])
        RECORDS.mkdir(parents=True, exist_ok=True)
        with (RECORDS / f"{self._name}.csv").open("w", encoding="utf-8", newline="") as file:
            csv.writer(file).writerows([COLUMNS, *rows])
        self.is_done = True
        print(f"Yazıldı: {self._name}.csv")

    def minute(self) -> tuple[list[float], float]:
        """The delays since the last call, and how wrong they may be."""
        moves = [self._moves.popleft() for _ in range(len(self._moves))]
        if len(self._pings) < 10:
            raise Stop("Telefon bağlı değil ya da uygulaması eski.")
        ahead, wrong = clock(self._pings)
        # The finger's time is the low half of a clock, so the difference is one as well.
        halves = ((done - ahead - finger) % 2**32 for finger, done in moves)
        return [half - 2**32 if half >= 2**31 else half for half in halves], wrong


def shares(delays: list[float]) -> tuple[int, float, float, float]:
    if len(delays) < 100:
        raise Stop("Kayıtta yeterli hareket yok.")
    cuts = statistics.quantiles(delays, n=100, method="inclusive")
    p50, p95, p99 = (round(cuts[share - 1], 2) for share in (50, 95, 99))
    return len(delays), p50, p95, p99


def record(given: argparse.Namespace) -> None:
    """The process itself, with two of its parts replaced by ones that look at the clock. It is
    not a switch of the process, so an installed one can never measure."""
    recorder = Recorder(given.name, given.minutes)

    class MeasuredPointer(Pointer):
        def motion(self, packet: Motion) -> None:
            super().motion(packet)
            if packet.mode == POINTER:
                recorder.moved(packet.time)

    class MeasuredSession(session.Session):
        def _on_ping(self, message: dict[str, Any]) -> None:
            super()._on_ping(message)
            recorder.ping(message)

    session.Pointer = MeasuredPointer  # type: ignore[misc]
    app.Session = MeasuredSession  # type: ignore[misc]
    run_remote(recorder.until_done)
    if not recorder.is_done:
        raise Stop("Kayıt başlamadı: kumanda süreci zaten açık ya da portları dolu.")


def _now() -> float:
    return time.perf_counter() * 1_000


# --- compare -------------------------------------------------------------------------------------

def compare(given: argparse.Namespace) -> None:
    before, after = whole(given.before), whole(given.after)
    for column in COLUMNS[1:]:
        print(f"{column:12} {before[column]:>10} {after[column]:>10}")
    worse = float(after["p95"]) - float(before["p95"])
    verdict = "tuttu" if worse <= MOST_WORSE_MS else "tutmadı"
    print(f"p95 farkı {worse:+.2f} ms, sınır +{MOST_WORSE_MS} ms: {verdict}")


def whole(name: str) -> dict[str, str]:
    try:
        with (RECORDS / f"{name}.csv").open(encoding="utf-8", newline="") as file:
            return next(row for row in csv.DictReader(file) if row["minute"] == "all")
    except FileNotFoundError:
        raise Stop(f"{name} adında kayıt yok.") from None


def record_name(text: str) -> str:
    if not re.fullmatch(r"[a-z0-9-]{1,40}", text):
        raise argparse.ArgumentTypeError("yalnız küçük harf, rakam ve tire")
    return text


# --- adb -----------------------------------------------------------------------------------------

class watching:
    """The serials of the phones that are on a cable and ready, at once and then after every
    change, until the adb server goes. Read from the server itself: an `adb` command would start
    one, and a second version of it throws out the phones of the first."""

    def __enter__(self) -> Iterator[set[str]]:
        try:
            self._server = socket.create_connection(ADB_SERVER, timeout=5)
        except OSError:
            raise Stop("adb sunucusu kapalı. Önce OpenDeX'i ya da Expo'yu başlat.") from None
        self._server.settimeout(None)
        request = b"host:track-devices"
        self._server.sendall(b"%04x" % len(request) + request)
        return self._changes()

    def __exit__(self, *_: object) -> None:
        self._server.close()

    def _changes(self) -> Iterator[set[str]]:
        with self._server.makefile("rb") as answers:
            if answers.read(4) != b"OKAY":
                raise Stop("adb sunucusu telefonları söylemedi.")
            while len(size := answers.read(4)) == 4:
                lines = answers.read(int(size, 16)).decode("utf-8", "replace").splitlines()
                yield {
                    serial for serial, _, state in (line.partition("\t") for line in lines)
                    if state == "device" and not serial.endswith("._tcp") and ":" not in serial
                }


def _server_answers() -> bool:
    try:
        socket.create_connection(ADB_SERVER, timeout=1).close()
    except OSError:
        return False
    return True


def _adb(
    adb: str, serial: str, *arguments: str, given: str = "",
) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(
            [adb, "-s", serial, *arguments], input=given, capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=20, creationflags=NO_WINDOW,
        )
    except FileNotFoundError:
        raise Stop("adb bulunamadı. Yolunu --adb ile ver.") from None
    except subprocess.TimeoutExpired:
        raise Stop("Telefon adb'ye cevap vermiyor.") from None


if __name__ == "__main__":
    sys.exit(main())
