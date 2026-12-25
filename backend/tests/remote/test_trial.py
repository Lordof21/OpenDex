"""The trial's tool against an adb server and an adb program that are not there."""
from __future__ import annotations

import asyncio
import base64
import json
import random
import socket
import subprocess
import threading
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import pytest
from remote_fakes import PhoneEnd, make_remote, stay_here, tcp_port

from opendex_remote import app, session, store
from opendex_remote.trial import latency
from opendex_remote.trial.latency import Ping, Recorder, Stop


class Adb:
    """Tells one list of phones after the other, like the server, and answers for the program."""

    def __init__(self, *lists: str) -> None:
        self.runs: list[tuple[list[str], str]] = []
        self.door = {"ok": True, "phone": "00000000000000aa", "model": "Test", "version": 1}
        self.reverse = 0
        self._lists = lists
        self._listener = socket.create_server(("127.0.0.1", 0))
        self.address = self._listener.getsockname()
        threading.Thread(target=self._serve, daemon=True).start()

    def _serve(self) -> None:
        connection, _ = self._listener.accept()
        self._listener.close()
        with connection:
            if connection.recv(64) != b"0012host:track-devices":
                return
            connection.sendall(b"OKAY")
            for text in self._lists:
                connection.sendall(b"%04x" % len(text) + text.encode())

    def run(self, command: list[str], input: str, **_: Any) -> subprocess.CompletedProcess[str]:
        self.runs.append((command, input))
        if command[3] == "reverse":
            return subprocess.CompletedProcess(command, self.reverse, "", "")
        text = base64.b64encode(json.dumps(self.door).encode()).decode()
        return subprocess.CompletedProcess(command, 0, f"Result: Bundle[{{json={text}}}]\n", "")


def start(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, adb: Adb, *arguments: str
) -> int:
    monkeypatch.setattr(latency, "ADB_SERVER", adb.address)
    monkeypatch.setattr(subprocess, "run", adb.run)
    monkeypatch.setattr(store.Store.__init__, "__defaults__", (tmp_path / "pairs.json",))
    # The real one is a lock of the whole PC, and this process would keep it from the first test on.
    monkeypatch.setattr(latency, "single_instance", lambda: 1)
    monkeypatch.setattr("sys.argv", ["latency", "--adb", "my-adb", *arguments])
    return latency.main()


CABLE = "CABLE1\tdevice\n"


def test_pair(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    adb = Adb(CABLE + "192.168.1.5:5555\tdevice\nadb-X-Y._adb-tls-connect._tcp\tdevice\n")
    assert start(monkeypatch, tmp_path, adb, "pair") == 0
    *reversed_, (door, typed) = adb.runs
    assert [command[2:] for command, _ in reversed_] == [
        ["CABLE1", "reverse", f"tcp:{port}", f"tcp:{port}"] for port in (28120, 28121, 28122)
    ]
    assert door == ["my-adb", "-s", "CABLE1", "shell"], "the key is not in the arguments"
    sent = json.loads(base64.b64decode(typed.split("json:s:")[1]))
    known = store.Store(tmp_path / "pairs.json")
    known.load()
    phone = known.find("00000000000000aa")
    assert phone is not None and phone.key.hex() == sent["link_key"] and phone.model == "Test"
    assert sent["pc"] == known.pc


@pytest.mark.parametrize("phones", ["", "CABLE1\tunauthorized\n", CABLE + "CABLE2\tdevice\n"])
def test_pair_wants_exactly_one_phone(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, phones: str,
) -> None:
    adb = Adb(phones)
    assert start(monkeypatch, tmp_path, adb, "pair") == 1
    assert adb.runs == []


def test_pair_with_a_choice_and_a_refusal(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str],
) -> None:
    adb = Adb(CABLE + "CABLE2\tdevice\n")
    adb.door = {"ok": False, "code": "write_failed"}
    assert start(monkeypatch, tmp_path, adb, "--serial", "CABLE2", "pair") == 1
    assert "write_failed" in capsys.readouterr().err
    assert {command[2] for command, _ in adb.runs} == {"CABLE2"}
    assert not (tmp_path / "pairs.json").exists()


def test_keep_works_once_for_every_time_the_cable_comes(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path,
) -> None:
    adb = Adb(CABLE, CABLE + "OTHER\toffline\n", "", "CABLE1\toffline\n", CABLE)

    def closed(_seconds: float) -> None:
        raise KeyboardInterrupt

    monkeypatch.setattr(latency.time, "sleep", closed)
    assert start(monkeypatch, tmp_path, adb, "keep") == 0
    assert len(adb.runs) == 2 * 3


def test_no_server_is_never_started(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str],
) -> None:
    adb = Adb()
    socket.create_connection(adb.address).close()
    adb.address = ("127.0.0.1", 1)
    assert start(monkeypatch, tmp_path, adb, "pair") == 1
    assert "Expo" in capsys.readouterr().err
    assert adb.runs == []


# --- the record ---

def test_the_clock_is_read_from_the_fastest_round_trips() -> None:
    dice = random.Random(1)
    pings = []
    for count in range(60):
        there, back = (1, 1) if count % 4 == 0 else (dice.randint(2, 60), dice.randint(2, 9))
        left = 1_000 * count
        pings.append(Ping(left, left + there + back, left + there + 7_000.0))
    assert latency.clock(pings) == (7_000, 1)


def test_delays_on_a_phone_whose_clock_wraps_around(monkeypatch: pytest.MonkeyPatch) -> None:
    now = 0.0
    monkeypatch.setattr(latency, "_now", lambda: now)
    phone = 2**32 - 8_000    # what the phone's clock says when the PC's says 0
    recorder = Recorder("x", 1)
    message: dict[str, Any] = {}
    for count in range(20):
        now = count * 1_000.0
        message["at"] = round(phone + now - 1) % 2**32
        recorder.ping(message)
        message = {"heard": round(phone + now + 1) % 2**32}
        for step in range(10):
            finger = round(phone + now) % 2**32
            now += 5
            recorder.moved(finger)
            now += 3
    delays, wrong = recorder.minute()
    assert wrong == 1
    assert delays == [5.0] * 200
    assert recorder.minute()[0] == [], "every move counts once"


def test_too_little_to_say_anything() -> None:
    with pytest.raises(Stop):
        Recorder("x", 1).minute()
    with pytest.raises(Stop):
        latency.shares([1.0] * 99)
    assert latency.shares([float(value) for value in range(1, 102)]) == (101, 51, 96, 100)


def test_record_and_compare(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str],
) -> None:
    """The measured process against a phone that answers its pongs and moves its finger."""
    monkeypatch.setattr(session, "Pointer", session.Pointer)   # put back afterwards
    monkeypatch.setattr(app, "Session", app.Session)
    stay_here(monkeypatch)
    monkeypatch.setattr(latency, "MINUTE_S", 1)
    monkeypatch.setattr(latency, "RECORDS", tmp_path / "records")

    def uptime() -> int:
        return (time.perf_counter_ns() // 1_000_000 + 123_456) % 2**32

    async def move(phone: PhoneEnd) -> None:
        heard: dict[str, int] = {}
        for count in range(400):
            if count % 10 == 0:
                phone.tell("ping", n=count, at=uptime(), **heard)
                await phone.hears("pong")
                heard = {"heard": uptime()}
            phone.motion(0, 1, count, count * 100, 0, uptime())
            await asyncio.sleep(0.004)

    async def run(until: Callable[[], Awaitable[object]]) -> None:
        pairs = store.Store(tmp_path / "pairs.json")
        paired = store.new_phone("00000000000000aa", "", "")
        await pairs.add(paired)
        remote = make_remote(pairs)
        await remote.start()
        port = tcp_port(remote)
        phone = PhoneEnd(port, paired.id, paired.key)
        await phone.connect()
        moving = asyncio.create_task(move(phone))
        await until()
        moving.cancel()
        await remote.stop()

    monkeypatch.setattr(latency, "run_remote", lambda until: asyncio.run(run(until)))
    for name in ("free", "locked"):
        monkeypatch.setattr("sys.argv", ["latency", "record", name, "--minutes", "1"])
        assert latency.main() == 0, capsys.readouterr()
    whole = latency.whole("free")
    assert int(whole["packets"]) >= 100
    assert -2 <= float(whole["p50"]) <= 20
    monkeypatch.setattr("sys.argv", ["latency", "compare", "free", "locked"])
    capsys.readouterr()
    assert latency.main() == 0
    assert "p95 farkı" in capsys.readouterr().out
    monkeypatch.setattr("sys.argv", ["latency", "compare", "free", "other"])
    assert latency.main() == 1
    monkeypatch.setattr(latency, "run_remote", lambda until: 0)
    monkeypatch.setattr("sys.argv", ["latency", "record", "free"])
    assert latency.main() == 1
