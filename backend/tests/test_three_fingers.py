"""ThreeFingerLease: the phone's shortcuts are off while its pad is in front, and come back whatever happens."""
import asyncio
import shutil
import subprocess

import pytest

from app.device import three_fingers
from app.device.three_fingers import BACK_WORD, HOLD_CMD, RESTORE_CMD, ThreeFingerLease


class Shell:
    """`adb shell` that ends when its input is closed."""

    def __init__(self) -> None:
        self.returncode = None
        self._over = asyncio.Event()
        self.stdin = self
        self.killed = False
        self.told = b""

    def write(self, text: bytes) -> None:
        self.told += text

    def close(self) -> None:
        self.end()

    def end(self) -> None:
        self.returncode = 0
        self._over.set()

    def kill(self) -> None:
        self.killed = True
        self.end()

    async def wait(self) -> int:
        await self._over.wait()
        return 0


class Adb:
    def __init__(self) -> None:
        self.held: list[tuple[str, Shell]] = []
        self.asked: list[str] = []

    async def hold_shell(self, command: str, *, serial: str) -> Shell:
        assert command == HOLD_CMD
        self.held.append((serial, Shell()))
        return self.held[-1][1]

    async def shell(self, command: str, *, serial: str, timeout_s: float) -> str:
        self.asked.append(command)
        return ""


class Rig:
    def __init__(self, *, xiaomi: bool = True) -> None:
        self.adb = Adb()
        self.serial: str | None = "S1"
        self.allowed = True

        async def is_xiaomi(_adb, _serial):
            return xiaomi

        self.lease = ThreeFingerLease(self.adb, lambda: self.serial, lambda: "a1", lambda: self.allowed, is_xiaomi=is_xiaomi)
        self.lease.request_sync = lambda *_: None            # the tests say when

    async def claim(self, *phones: str) -> None:
        self.lease.claim("line", frozenset(phones))
        await self.lease.sync()


async def test_held_for_the_connected_phone_and_given_back():
    rig = Rig()
    await rig.claim("another")
    assert rig.adb.held == [] and rig.adb.asked == [RESTORE_CMD]       # what a crashed session has left
    await rig.claim("a1")
    await rig.lease.sync()
    assert len(rig.adb.held) == 1 and rig.lease.held
    await rig.claim()
    assert not rig.lease.held and not rig.adb.held[0][1].killed
    assert rig.adb.held[0][1].told == BACK_WORD               # an input that only ends would be a broken line


async def test_the_users_choice_and_another_maker_win():
    rig = Rig()
    rig.allowed = False
    await rig.claim("a1")
    assert rig.adb.held == []
    other = Rig(xiaomi=False)
    await other.claim("a1")
    assert other.adb.held == [] and other.adb.asked == []


async def test_another_way_to_the_phone_and_a_line_that_broke():
    rig = Rig()
    await rig.claim("a1")
    rig.serial = "S2"
    await rig.lease.sync()
    assert [serial for serial, _ in rig.adb.held] == ["S1", "S2"] and rig.adb.held[0][1].returncode == 0
    rig.adb.held[1][1].end()
    await rig.lease.sync()
    assert len(rig.adb.held) == 3 and rig.lease.held
    await rig.lease.release()
    assert not rig.lease.held


async def test_a_shell_that_does_not_answer_is_cut_off(monkeypatch):
    monkeypatch.setattr(three_fingers, "GIVE_BACK_S", 0.01)
    rig = Rig()
    await rig.claim("a1")
    shell = rig.adb.held[0][1]
    shell.close = lambda: None
    await rig.claim()
    assert shell.killed


SETTINGS = r'''
settings() { f="$DIR/$2.$3"; case "$1" in
  get) [ -f "$f" ] && cat "$f" || echo null;; put) printf '%s\n' "$4" > "$f";; delete) rm -f "$f"; echo Deleted;; esac; }
'''


@pytest.mark.skipif(shutil.which("sh") is None, reason="no POSIX shell here")
@pytest.mark.parametrize("command", [HOLD_CMD, f"{HOLD_CMD.split('read -r w')[0]} {RESTORE_CMD}"])
def test_the_commands_themselves(tmp_path, command):
    for key, value in {"three_gesture_down": "screen_shot", "three_gesture_long_press": "partial_screen_shot", "three_gesture_up": "none"}.items():
        (tmp_path / f"system.{key}").write_text(value + "\n")
    before = {path.name: path.read_text() for path in tmp_path.iterdir()}
    # In place of the wait: what is set meanwhile, and that the user changes one of them.
    seen = command.replace("read -r w", 'w=back; cp -r "$DIR" "$DIR.seen"; settings put system three_gesture_long_press mine')
    subprocess.run(["sh", "-c", SETTINGS + seen], check=True, env={"DIR": tmp_path.as_posix(), "PATH": __import__("os").environ["PATH"]}, timeout=20)
    after = {path.name: path.read_text() for path in tmp_path.iterdir()}
    if command == HOLD_CMD:
        held = tmp_path.parent / f"{tmp_path.name}.seen"
        assert (held / "system.three_gesture_down").read_text() == (held / "system.three_gesture_long_press").read_text() == "none\n"
        assert after.pop("system.three_gesture_long_press") == "mine\n"
        before.pop("system.three_gesture_long_press")
    assert after == before


@pytest.mark.skipif(shutil.which("sh") is None, reason="no POSIX shell here")
@pytest.mark.parametrize(("word", "seen"), [("back\n", 0), ("", 3)])
def test_a_broken_line_keeps_them_off_until_the_app_is_left(tmp_path, word, seen):
    """The app is in front for two looks. Told to give back, the shell does not look at all."""
    down = tmp_path / "system.three_gesture_down"
    down.write_text("screen_shot\n")
    fakes = r'''
sleep() { :; }
dumpsys() { cat "$DIR/system.three_gesture_down" >> "$DIR/looks"
  if [ "$(wc -l < "$DIR/looks")" -le 2 ]; then echo " topResumedActivity=ActivityRecord{1 u0 com.opendex.phone/.MainActivity t1}"
  else echo " topResumedActivity=ActivityRecord{1 u0 com.opendex.phonebook/.Main t1}"; fi; }
'''
    env = {"DIR": tmp_path.as_posix(), "PATH": __import__("os").environ["PATH"]}
    subprocess.run(["sh", "-c", SETTINGS + fakes + HOLD_CMD], input=word.encode(), check=True, env=env, timeout=30)
    looks = tmp_path / "looks"
    assert (looks.read_text().split() if looks.exists() else []) == ["none"] * seen
    assert down.read_text() == "screen_shot\n"
