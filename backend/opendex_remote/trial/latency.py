"""The tool of the touchpad's trial, for a phone on a cable with the development build of the app.

    python -m opendex_remote.trial.latency pair    once, before the remote control process starts
    python -m opendex_remote.trial.latency keep    leave it running: a cable may be pulled

OpenDeX itself will do both one day; this file is not packaged.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import json
import os
import re
import socket
import subprocess
import sys
import time
from collections.abc import Iterator
from typing import Any

from .. import protocol
from ..__main__ import single_instance
from ..store import Store, new_phone

ADB_SERVER = ("127.0.0.1", 5037)
APP = "com.opendex.phone.dev"
AGAIN_S = 2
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
    given = parser.parse_args()
    try:
        {"pair": pair, "keep": keep}[given.command](given)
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
