"""The phone app seen from the PC (app/device/companion.py) against a phone and a remote control process made of Python."""
from __future__ import annotations

import asyncio
import hashlib
import json
import time

import pytest

from app.device import companion as module
from app.device.adb import AdbError
from app.device.companion import Companion, NotNow, Package, allowed, decide, obstacle, refusal
from app.device.remote_client import RemoteError
from app.events import EventBus
from app.fs.errors import FsError
from app.schemas import DeviceInfo, DeviceState
from app.storage import settings_db

APP = "com.opendex.phone"
OURS, THEIRS = "a" * 64, "b" * 64
PACKAGE = Package(20, "1.2", 5, "0" * 64, OURS, path=None)
PHONE = "0123456789abcdef"


def facts(version=None, protocol=5, cert=OURS, **more):
    installed = {} if version is None else {
        "version_code": version, "version_name": f"v{version}", "protocol": protocol, "cert_sha256": cert}
    return {"installed": version is not None, **installed, "sdk": 36, "abis": ["arm64-v8a"], "brand": "samsung",
            "free_bytes": 10**10, "locked": False, "reply_access": False, **more}


# ---------------------------------------------------------------- decisions


@pytest.mark.parametrize("seen, paired, expected", [
    (facts(), False, "not_installed"),
    (facts(), True, "removed"),
    (facts(20), True, "same"),
    (facts(19), True, "old_ok"),
    (facts(21), True, "newer_ok"),
    (facts(20, cert=THEIRS), True, "foreign"),
    (facts(20, cert=""), True, "foreign"),              # a signature that cannot be read is nobody's
    (facts(3, protocol=1, cert=THEIRS), True, "foreign"),    # and comes before every comparison of versions
    (facts(9, protocol=3), True, "old_broken"),
    (facts(19, protocol=4), True, "old_ok"),
    (facts(20, protocol=5), True, "same"),
    (facts(21, protocol=6), True, "newer_ok"),
    (facts(30, protocol=7), True, "pc_old"),
])
def test_the_states(seen, paired, expected):
    assert decide(seen, PACKAGE, paired) == expected


def test_without_adb_only_the_line_can_tell():
    assert decide(None, PACKAGE, True) is None
    assert decide(None, PACKAGE, True, {"app": None, "proto": None}) is None
    assert decide(None, PACKAGE, True, {"app": 19, "proto": 5}) == "old_ok"
    assert decide(None, PACKAGE, True, {"app": 9, "proto": 3}) == "old_broken"


def test_an_opendex_without_its_package_judges_no_version():
    assert decide(facts(3, protocol=1, cert=THEIRS), None, True) == "same"
    assert obstacle(facts(), None) == "package_missing"


@pytest.mark.parametrize("state, paired, action", [
    ("not_installed", False, "install"), ("removed", True, "install"), ("old_ok", True, "update"), ("old_broken", True, "update"),
    ("foreign", False, "replace"), ("same", True, "open"), ("newer_ok", True, "open"), ("pc_old", True, None), ("pc_old", False, None),
    ("same", False, "install"), ("newer_ok", False, "install"), (None, False, None),
])
def test_what_a_state_admits(state, paired, action):
    assert allowed(state, paired) == action


@pytest.mark.parametrize("seen, sending, expected", [
    (None, False, "need_adb"),
    (facts(sdk=28), False, "unsupported"),
    (facts(abis=["armeabi-v7a"]), False, "unsupported"),
    (facts(20), True, "busy"),
    (facts(free_bytes=249_999_999), False, "no_space"),
    (facts(locked=True, brand="POCO"), False, "locked"),
    (facts(locked=True), False, None),                   # others install behind the lock screen
    (facts(), False, None),
])
def test_the_obstacles_before(seen, sending, expected):
    assert obstacle(seen, PACKAGE, sending) == expected


@pytest.mark.parametrize("name, seconds, brand, expected", [
    ("INSTALL_FAILED_USER_RESTRICTED", 0.4, "Xiaomi", "user_restricted"),
    ("INSTALL_FAILED_USER_RESTRICTED", 12, "Redmi", "confirm_closed"),
    ("INSTALL_FAILED_USER_RESTRICTED", 12, "samsung", "user_restricted"),
    ("INSTALL_FAILED_VERIFICATION_FAILURE", 5, "google", "verification"),
    ("INSTALL_FAILED_INSUFFICIENT_STORAGE", 5, "google", "no_space"),
    ("INSTALL_FAILED_VERSION_DOWNGRADE", 5, "google", "INSTALL_FAILED_VERSION_DOWNGRADE"),
    ("nothing readable", 5, "google", "other"),
])
def test_the_obstacles_that_the_phone_names(name, seconds, brand, expected):
    assert refusal(f"Failure [{name}: more words]", seconds, brand) == expected


# ---------------------------------------------------------------- a phone and a control process


class Phone:
    """Answers `pm`, `am`, the daemon's three commands and adb's sync service, and remembers what it was asked."""

    def __init__(self):
        self.app = None                    # (version, protocol, cert)
        self.more = {}                     # what `facts` says beside the app
        self.copied = b""
        self.stored = None                 # the PC that the app is paired with
        self.verdict = "Success"           # of the next installations; a list is used up one by one
        self.ran, self.reversed = [], []
        self.there = True
        self.unplug_at = None              # a command, or a share of the copy, at which the cable is pulled
        self.door = {"front": False}
        self.allows, self.starts = True, 1    # whether adb may give notification access, and at which time that starts the app's part
        self.given = 0
        self.pair_answer = None
        self.over_lock = None              # what the app was told
        self.sessions = []                 # and of which session, 0 for its end
        self.arrived = []
        self.on_open = lambda: None

    # adb
    async def shell(self, command, serial=None, timeout_s=20.0):
        if not self.there:
            raise AdbError(["shell", command], 1, "error: device offline")
        if not command.startswith("ip "):   # where it is; asked beside everything else
            self.ran.append(command)
        out = await self._do(command)
        if self.unplug_at and self.unplug_at in command:
            self.unplug_at, self.there = None, False
            raise AdbError(["shell", command], 1, "error: device offline")
        return out

    async def _do(self, command):
        if command.startswith("sha256sum"):
            return hashlib.sha256(self.copied).hexdigest() + "  file" if self.copied else ""
        if command.startswith("rm -f"):
            self.copied = b""
        elif command.startswith("pm uninstall"):
            self.app = self.stored = None
            return "Success\n"
        elif command.startswith("pm install"):
            verdict = self.verdict.pop(0) if isinstance(self.verdict, list) else self.verdict
            if verdict == "Success" and self.copied:
                self.app = json.loads(self.copied)
            return f"{verdict}\n"
        elif command.startswith("cmd notification"):
            on = " allow_listener " in command
            self.more["reply_access"] = on and self.allows
            self.given += on
            self.door["reply_ready"] = self.more["reply_access"] and self.given >= self.starts
        elif command.startswith("am start"):
            self.on_open()
        elif command.startswith("ip -4"):
            return "1: wlan0    inet 192.168.1.5/24 brd 192.168.1.255 scope global wlan0\n2: rmnet    inet 10.1.2.3/8 scope global rmnet\n"
        elif command.startswith("content query"):
            return "Row: 0 _id=42\n"
        return ""

    async def reverse(self, port, serial):
        self.reversed.append((port, serial))
        return port != 28120               # taken on this phone

    # the daemon
    async def companion_state(self):
        return facts(*self.app, **self.more) if self.app and self.there else facts(**self.more) if self.there else None

    async def companion_call(self, method, data):
        if method == "pair":
            if self.pair_answer is not None:
                return self.pair_answer
            self.stored = data["pc"]
            return {"ok": True, "data": {"phone": PHONE, "model": "M", "version": self.app[0]}}
        if method == "unpair":
            self.stored = None
        if method == "setting":
            self.over_lock = data["lock_screen"]
            self.sessions.append(data["session"])
        if method == "arrived":
            self.arrived.append(data)
        return {"ok": True, "data": self.door if method == "state" else {}}

    # the sync service
    async def open(self, serial):
        return self

    async def push_begin(self, path):
        assert path == module.APK_ON_PHONE
        self.copied = b""

    async def push_data(self, data):
        await asyncio.sleep(0)
        self.copied += data
        if self.unplug_at == "copy" and len(self.copied) > 2 * module.rules.CHUNK:
            self.unplug_at, self.there = None, False
            raise FsError("device_offline")

    async def push_end(self, mtime):
        pass

    async def close(self):
        pass

    # the device list
    def current(self):
        return [DeviceInfo(serial="192.168.1.5:5555", state=DeviceState.DEVICE, android_id="a1"),
                DeviceInfo(serial="CABLE", state=DeviceState.DEVICE, android_id="a1")]

    def is_usable(self, _serial):
        return self.there

    def cached_model(self, _serial):
        return "M 1"


class Remote:
    """The control process and the client of it, in one."""

    ports = (28120, 28121, 28122)

    def __init__(self):
        self.pairs = {}                    # ANDROID_ID → phone
        self.connected = False
        self.asked = []
        self.refuse = None
        self.changed = lambda: None

    @property
    def status(self):
        return {"pc": getattr(self, "pc", None), "phones": [
            {"phone": phone, "android_id": android, "name": "M", "model": "M", "control": True, "connected": self.connected,
             "line": "usb" if self.connected else None, "app": 20 if self.connected else None, "proto": 5 if self.connected else None,
             "moved": False} for android, phone in self.pairs.items()]}

    def paired(self):
        return frozenset(self.pairs)

    def watch(self, on_change):
        self.changed = on_change

    def look_again(self):
        self.changed()

    def connect(self):
        self.connected = True
        self.changed()

    async def call(self, work, **fields):
        return await self.ask(work, **fields)

    def line(self):
        return self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_exc):
        pass

    async def ask(self, work, **fields):
        self.asked.append(work)
        if self.refuse == work:
            raise RemoteError("write_failed")
        if work == "pair.begin":
            return {"pc": "c" * 16, "name": "Desk", "link_key": "d" * 64, "endpoint": "", "addrs": [], "mac": [], "broadcast": ""}
        if work == "pair.finish":
            self.pairs[fields["android_id"]] = fields["phone"]
        if work == "known":
            self.pairs = {fields["android_id"]: fields["phone"]}
        if work == "pick":
            return {"pick": "e" * 16, "pc": "c" * 16, "told": self.connected}
        if work == "unpair":
            self.pairs = {a: p for a, p in self.pairs.items() if p != fields["phone"]}
        return {}


@pytest.fixture(autouse=True)
def our_key(monkeypatch):
    monkeypatch.setattr(module.rules, "CERT_SHA256", OURS)


def apk(version, protocol=5, cert=OURS, size=5 * module.rules.CHUNK):
    return json.dumps([version, protocol, cert]).encode().ljust(size)


class Pc:
    def __init__(self, folder, phone, version=20, protocol=5, cert=OURS):
        folder.mkdir()
        content = apk(version, protocol, cert)
        (folder / "opendex-mobile.apk").write_bytes(content)
        (folder / "opendex-mobile.json").write_text(json.dumps({
            "version_code": version, "version_name": f"v{version}", "protocol": protocol, "cert_sha256": cert,
            "sha256": hashlib.sha256(content).hexdigest()}))
        self.phone, self.remote, self.bus = phone, Remote(), EventBus()
        self.bound = ("192.168.1.5:5555", "a1")
        self.companion = Companion(
            phone, lambda: phone, self.remote, phone, self.bus, phone, app=APP, phone=lambda: self.bound, vendor=folder,
            supported=True)
        self.told = []
        self.bus.on("companion_state", lambda **status: self.told.append(status))
        self.companion.start()

    @property
    def steps(self):
        """The job's steps as the interface saw them, without the repetitions."""
        seen = []
        for status in self.told:
            job = status["job"]
            entry = job and (job["step"], job["code"])
            if entry and entry != (seen or [None])[-1]:
                seen.append(entry)
        return [step if code is None else f"{step}:{code}" for step, code in seen]

    async def run(self, action, **more):
        job = await self.companion.install(action, **more)
        await asyncio.wait([job.task], timeout=5)
        assert job.task.done()
        return job

    async def lose(self):
        self.bound = (None, None)
        await self.companion.on_unbound()

    async def find_again(self):
        self.phone.there, self.bound = True, ("CABLE", "a1")
        await self.companion.on_ready("CABLE")
        if (job := self.companion._job) and job.task:
            await asyncio.wait([job.task], timeout=5)


@pytest.fixture
async def phone(tmp_path, monkeypatch):
    await settings_db.init(tmp_path / "settings.db")
    monkeypatch.setattr(module.rules, "GREETING_TIMEOUT_S", 0.2)
    return Phone()


@pytest.fixture
def pc(phone, tmp_path):
    pc = Pc(tmp_path / "vendor", phone)
    phone.on_open = pc.remote.connect
    yield pc
    assert not [command for command in phone.ran if " -d" in command], "nothing may ever allow an older version"


async def reached(job, step):
    async with asyncio.timeout(5):
        while job.step != step:
            await asyncio.sleep(0)


async def test_first_installation(pc, phone):
    assert (await pc.companion.check())["state"] == "not_installed"
    await pc.run("install")
    assert pc.steps == ["checking", "copying", "installing", "verifying", "pairing", "done"]
    assert [s["job"]["percent"] for s in pc.told if s["job"] and s["job"]["percent"]] == [20, 40, 60, 80, 100]
    status = pc.told[-1]
    assert status["state"] == "same" and status["installed"]["version_code"] == 20 and status["remote"] == "running"
    assert status["phones"] == [{"phone": PHONE, "name": "M", "model": "M", "connected": True, "line": "usb", "control": True,
                                 "moved": False, "android_id": "a1", "this_device": True}]
    assert phone.stored == "c" * 16 and phone.copied == b"", "the copy is not left behind"
    assert phone.reversed[:2] == [(28120, "CABLE"), (28121, "CABLE")], "the next port when one is taken; the cable, not Wi-Fi"
    assert "d" * 64 not in json.dumps(pc.told) and not any("d" * 64 in command for command in phone.ran)


async def test_an_update_keeps_the_pairing_and_opens_only_what_was_open(pc, phone):
    phone.app, pc.remote.pairs = (19, 5, OURS), {"a1": PHONE}
    pc.remote.connected = True
    await pc.run("update")
    assert pc.steps == ["checking", "copying", "installing", "verifying", "done"]
    assert "cut" in pc.remote.asked and "pair.begin" not in pc.remote.asked
    assert not any(command.startswith("am start") for command in phone.ran)
    phone.app, phone.door = (19, 5, OURS), {"front": True}
    await pc.run("update", by="phone")
    assert phone.ran[-2].startswith("am start -n com.opendex.phone/.MainActivity")


async def test_another_key_is_replaced_only_when_asked(pc, phone):
    phone.app = (20, 5, THEIRS)
    with pytest.raises(NotNow, match="not_allowed"):
        await pc.companion.install("install")
    await pc.run("replace")
    pm = [command for command in phone.ran if command.startswith("pm")]
    assert pm == [f"pm uninstall {APP} 2>&1; true", f"pm install -r {module.APK_ON_PHONE} 2>&1; true"]
    assert phone.app[2] == OURS


@pytest.mark.parametrize("app", [(21, 5, OURS), (30, 7, OURS)])
@pytest.mark.parametrize("action", ["install", "update", "replace"])
async def test_nothing_older_replaces_something_newer(pc, phone, app, action):
    phone.app, pc.remote.pairs = app, {"a1": PHONE}
    with pytest.raises(NotNow, match="not_allowed"):
        await pc.companion.install(action)
    assert not [command for command in phone.ran if command.startswith("pm")]


async def test_a_newer_app_that_does_not_know_this_pc_is_only_paired(pc, phone):
    phone.app = (21, 5, OURS)
    await pc.run("install")
    assert pc.steps == ["checking", "pairing", "done"] and phone.app[0] == 21
    assert not [command for command in phone.ran if command.startswith("pm")]


async def test_two_pcs_take_turns_ten_times_and_the_version_never_falls(phone, tmp_path):
    old, new = Pc(tmp_path / "old", phone, version=20), Pc(tmp_path / "new", phone, version=21, protocol=6)
    seen = []
    for _ in range(10):
        for pc in (old, new):
            phone.on_open = pc.remote.connect
            status = await pc.companion.check()
            if action := allowed(status["state"], "a1" in pc.remote.paired()):
                await pc.run(action)
            seen.append(phone.app[0])
    assert seen == sorted(seen) and seen[-1] == 21


async def test_success_that_changed_nothing_is_a_failure(pc, phone):
    phone.app, pc.remote.pairs = (19, 5, OURS), {"a1": PHONE}
    phone.verdict = ["Success"]
    real, phone._do = phone._do, None

    async def pretend(command):
        return "Success\n" if command.startswith("pm install") else await real(command)

    phone._do = pretend
    await pc.run("update")
    assert pc.steps[-1] == "failed:version_unchanged"


async def test_a_refusal_that_the_user_can_lift_keeps_the_copy(pc, phone):
    phone.more = {"brand": "Xiaomi"}
    phone.verdict = ["Failure [INSTALL_FAILED_USER_RESTRICTED: Install canceled by user]", "Success"]
    await pc.run("install")
    assert pc.steps[-1] == "blocked:user_restricted" and phone.copied
    pc.told.clear()
    await pc.run("install")
    assert "copying" not in pc.steps and pc.steps[-1] == "done"


async def test_a_refusal_without_a_way_out_is_named_and_cleaned_up(pc, phone):
    phone.verdict = "Failure [INSTALL_FAILED_OLDER_SDK]"
    await pc.run("install")
    assert pc.steps[-1] == "failed:INSTALL_FAILED_OLDER_SDK" and phone.copied == b""


async def test_no_space_says_how_much(pc, phone):
    phone.more = {"free_bytes": 1000}
    assert (await pc.companion.check())["obstacle"] == "no_space"
    job = await pc.run("install")
    assert (job.step, job.code, job.need_bytes, job.free_bytes) == ("blocked", "no_space", module.rules.NEEDED_BYTES, 1000)


async def test_a_locked_phone_is_woken_and_goes_on_when_it_is_unlocked(pc, phone):
    phone.more = {"brand": "POCO", "locked": True}
    job = await pc.companion.install("install")
    while not pc.steps[-1:] == ["blocked:locked"]:
        await asyncio.sleep(0)
    await asyncio.sleep(0.01)
    assert "input keyevent KEYCODE_WAKEUP" in phone.ran and phone.copied == b""
    phone.more["locked"] = False
    await pc.bus.emit("device_states_update", states={"phone_locked": False})
    await asyncio.wait([job.task], timeout=5)
    assert pc.steps[-1] == "done"


async def test_a_file_on_its_way_is_not_cut_off(pc, phone, monkeypatch):
    phone.app, phone.door, pc.remote.pairs = (19, 5, OURS), {"sending": True}, {"a1": PHONE}
    monkeypatch.setattr(module.rules, "WAIT_LIMIT_S", 0)
    await pc.run("update")
    assert pc.steps == ["checking", "blocked:busy"] and phone.app[0] == 19


async def test_two_requests_are_one_job(pc, phone):
    first, second = await asyncio.gather(pc.companion.install("install"), pc.companion.install("install", by="phone"))
    assert first is second
    await asyncio.wait([first.task])
    assert sum(command.startswith("pm install") for command in phone.ran) == 1


async def test_a_job_can_be_stopped_until_it_installs(pc, phone):
    job = await pc.companion.install("install")
    await reached(job, "copying")
    await pc.companion.cancel()
    assert phone.app is None and phone.copied == b"" and pc.told[-1]["job"] is None
    with pytest.raises(NotNow):
        await pc.companion.cancel()

    refused = []

    async def too_late(job=None, **_status):
        if job and job["step"] == "installing":
            with pytest.raises(NotNow):
                await pc.companion.cancel()
            refused.append(job)

    pc.bus.on("companion_state", too_late)
    await pc.run("install")
    assert refused and pc.steps[-1] == "done"


async def test_not_now_while_the_phone_is_locked_is_the_end_of_it(pc, phone):
    phone.more = {"locked": True, "brand": "POCO"}
    job = await pc.companion.install("install")
    await reached(job, "blocked")
    assert pc.told[-1]["job"]["waiting"]
    await pc.companion.cancel()
    phone.more = {}
    await pc.bus.emit("device_states_update", states={"phone_locked": False})
    assert pc.told[-1]["job"] is None and phone.app is None


async def test_a_job_that_ended_is_put_away_with_its_copy(pc, phone):
    phone.verdict = "Failure [INSTALL_FAILED_USER_RESTRICTED: Install canceled by user]"
    await pc.run("install")
    assert phone.copied and pc.told[-1]["job"]["waiting"] is False
    await pc.companion.cancel()
    assert pc.told[-1]["job"] is None and phone.copied == b""


@pytest.mark.parametrize("moment", ["copy", "pm install"])
async def test_a_cable_pulled_during_the_job(pc, phone, moment):
    """While copying nothing has changed; while installing the phone finishes alone, and only the pairing is left."""
    phone.unplug_at = moment
    await pc.run("install")
    assert pc.steps[-1] == "failed:interrupted"
    await pc.lose()
    assert pc.told[-1]["state"] == "interrupted"
    pc.told.clear()
    await pc.find_again()
    assert pc.steps[-1] == "done" and phone.app[0] == 20 and phone.stored
    assert sum(command.startswith("pm install") for command in phone.ran) == 1


async def test_the_second_loss_is_left_to_the_user(pc, phone):
    phone.unplug_at = "copy"
    await pc.run("install")
    await pc.lose()
    phone.unplug_at = "copy"
    await pc.find_again()
    await pc.lose()
    ran = len(phone.ran)
    phone.there, pc.bound = True, ("CABLE", "a1")
    await pc.companion.on_ready("CABLE")
    assert not pc.companion._job.running and len(phone.ran) == ran
    assert pc.told[-1]["state"] == "not_installed" and pc.told[-1]["job"]["code"] == "interrupted"


async def test_an_update_that_the_phone_finished_alone(pc, phone):
    phone.app, pc.remote.pairs, phone.unplug_at = (19, 5, OURS), {"a1": PHONE}, "pm install"
    await pc.run("update")
    await pc.lose()
    await pc.find_again()
    assert pc.told[-1]["state"] == "same" and pc.told[-1]["job"]["step"] == "done"


@pytest.mark.parametrize("breaks", ["phone", "pair.finish"])
async def test_half_a_pairing_leaves_nothing(pc, phone, breaks):
    if breaks == "phone":
        phone.pair_answer = {"ok": False, "code": "write_failed"}
    else:
        pc.remote.refuse = breaks
    await pc.run("install")
    assert pc.steps[-1].startswith("failed:") and phone.stored is None and pc.remote.pairs == {}
    phone.pair_answer = pc.remote.refuse = None
    pc.told.clear()
    await pc.run("install")
    assert pc.steps == ["checking", "pairing", "done"], "the app is there already"


async def test_installed_but_not_connected(pc, phone):
    phone.on_open = lambda: None
    await pc.run("install")
    assert pc.steps[-1] == "failed:no_greeting" and phone.app and phone.stored
    assert pc.told[-1]["action"] == "open", "all that is left to do"
    phone.on_open = pc.remote.connect
    phone.more = {"free_bytes": 0}
    phone.ran.clear()
    await pc.run("open")
    assert pc.steps[-1] == "done" and not any("pm " in command for command in phone.ran)


@pytest.mark.parametrize("state, again", [
    ({}, False),                                                               # an app that says nothing
    ({"phone": PHONE, "pairs": [{"pc": "p", "valid": True}]}, False),
    ({"phone": PHONE, "pairs": [{"pc": "p", "valid": False}]}, True),
    ({"phone": PHONE, "pairs": []}, True),                                     # its data was cleared
    ({"phone": "f" * 16, "pairs": [{"pc": "p", "valid": True}]}, True),        # another build of the app was paired since
])
async def test_an_app_that_does_not_know_this_pc_any_more_is_paired_anew(pc, phone, state, again):
    await pc.run("install")
    phone.door.update(state)
    pc.remote.pc = "p"
    pc.told.clear()
    await pc.run("open")
    assert ("pairing" in pc.steps) is again and pc.steps[-1] == "done"


async def test_removing(pc, phone):
    await pc.run("install")
    await settings_db.set_companion_answers("a1", {"never": True})
    status = await pc.companion.remove()
    assert status["state"] == "not_installed" and status["phones"] == [] and status["answers"]["never"] is False
    assert phone.app is None and phone.stored is None


async def test_an_app_removed_on_the_phone_ends_the_pairing(pc, phone):
    await pc.run("install")
    phone.app = None
    assert (await pc.companion.check())["state"] == "removed"
    assert pc.remote.pairs == {}
    assert (await pc.companion.check())["state"] == "not_installed"


async def test_answers_are_remembered_until_an_installation(pc, phone):
    for answer in ("card_no", "later", "later_broken", "never"):
        status = await pc.companion.answer(answer)
    later = status["answers"].pop("later_until")
    assert status["answers"] == {"card_no": True, "later_version": 20, "never": True} and later > time.time() + 86_000
    await pc.run("install")
    assert not any(pc.told[-1]["answers"].values())


async def test_update_pressed_on_the_phone(pc, phone):
    with pytest.raises(NotNow, match="need_adb"):
        await pc.companion.update_asked(PHONE)
    phone.app, pc.remote.pairs = (19, 5, OURS), {"a1": PHONE}
    job = await pc.companion.update_asked(PHONE)
    await asyncio.wait([job.task])
    assert (job.by, job.step) == ("phone", "done")


async def test_a_package_that_is_not_the_described_one_counts_as_missing(pc, tmp_path):
    apk_file = tmp_path / "vendor" / "opendex-mobile.apk"
    apk_file.write_bytes(apk(99, size=1000))
    assert await pc.companion.bundled() is None
    apk_file.unlink()
    assert await pc.companion.bundled() is None


async def test_a_package_of_another_signer_counts_as_missing(phone, tmp_path, monkeypatch):
    assert await Pc(tmp_path / "one", phone, cert=THEIRS).companion.bundled() is None
    monkeypatch.setattr(module.rules, "CERT_SHA256", "")          # before there is a key
    assert await Pc(tmp_path / "two", phone, cert="").companion.bundled() is None


async def test_elsewhere_than_on_windows_nothing_happens(phone, tmp_path):
    pc = Pc(tmp_path / "vendor", phone)
    pc.companion.supported = False
    await pc.companion.on_ready("CABLE")
    await pc.companion.on_line("a1")
    assert (await pc.companion.check())["supported"] is False and phone.ran == phone.reversed == []
    with pytest.raises(NotNow):
        await pc.companion.install("install")


async def test_the_line_is_laid_when_the_phone_is_on_a_cable_and_paired(pc, phone):
    await pc.companion.on_line("a1")
    assert phone.reversed == []
    pc.remote.pairs = {"a1": PHONE}
    await pc.companion.on_line("a1")
    assert phone.reversed == [(28120, "CABLE"), (28121, "CABLE")]
    phone.reversed.clear()
    phone.current = lambda: [DeviceInfo(serial="192.168.1.5:5555", state=DeviceState.DEVICE, android_id="a1")]
    await pc.companion.on_line("a1")
    assert phone.reversed == [], "never for a wireless serial"


async def test_a_phone_paired_by_qr_code_is_recognized_over_adb(pc, phone):
    phone.app = (20, 5, OURS)
    pc.remote.pairs = {"": PHONE}
    pc.companion._remote_status_changed()
    await asyncio.sleep(0.4)
    assert "known" not in pc.remote.asked, "the app has not said who it is"
    phone.door["phone"] = PHONE
    await pc.companion.on_ready("CABLE")
    assert pc.remote.pairs == {"a1": PHONE}
    assert phone.reversed and phone.sessions[-1] > 0, "from here on like one that was made over adb"


async def test_another_phones_qr_pairing_stays_unnamed(pc, phone):
    phone.app, phone.door["phone"] = (20, 5, OURS), "f" * 16
    pc.remote.pairs = {"": PHONE}
    await pc.companion.on_ready("CABLE")
    assert pc.remote.pairs == {"": PHONE} and phone.sessions == []


async def test_the_control_process_hears_where_the_phone_is(pc, phone):
    told = []

    async def call(work, **fields):
        told.append((work, fields))
        return {}

    pc.remote.call = call
    await pc.companion.tell_place("a1")
    assert told == [("near", {"android_id": "a1", "addrs": ["192.168.1.5", "10.1.2.3"]})]
    phone.current = lambda: []
    await pc.companion.tell_place("a1")
    assert told[-1][1]["addrs"] == [], "the phone is gone"


async def test_the_app_hears_whether_it_may_open_over_the_lock_screen(pc, phone):
    phone.app = (20, 5, OURS)
    await pc.companion.tell_app()
    assert phone.over_lock is None, "an app that is paired with nobody is asked nothing"
    await pc.run("install")
    assert phone.over_lock is False
    settings = await settings_db.get_project_settings()
    await settings_db.save_project_settings(settings.model_copy(update={"phone_over_lock": True}))
    await pc.find_again()
    assert phone.over_lock is True


async def test_the_app_shows_the_session_and_may_end_it(pc, phone, monkeypatch):
    phone.app = (20, 5, OURS)
    await pc.run("install")
    press = {"package": APP, "tag": "opendex.disconnect"}
    assert phone.sessions == [0] and not pc.companion.asks_to_disconnect(press), "no session yet"
    monkeypatch.setattr(module.rules, "TELL_EVERY_S", 0.01)
    await pc.companion.on_ready("CABLE")
    for _ in range(100):
        if len(phone.sessions) > 3:
            break
        await asyncio.sleep(0.01)
    assert phone.sessions[-1] > 0 and len(set(phone.sessions[1:])) == 1, "told again and again, always the same session"
    assert pc.companion.asks_to_disconnect(press)
    assert not pc.companion.asks_to_disconnect({**press, "package": "com.example"}), "another app may not"
    assert not pc.companion.asks_to_disconnect({**press, "tag": "opendex.live"})
    await pc.companion.end_session()
    told = list(phone.sessions)
    assert told[-1] == 0
    await asyncio.sleep(0.05)
    await pc.companion.on_unbound()
    assert phone.sessions == told, "its end is said once, and nothing after it"


async def test_the_notice_does_not_count_the_time_asleep(pc, phone, monkeypatch):
    """REGRESSION (2026-12-28): four hours after the laptop had gone to sleep the phone said "connected" for five."""
    phone.app = (20, 5, OURS)
    await pc.run("install")
    monkeypatch.setattr(module.rules, "TELL_EVERY_S", 0.01)
    now = [1_000_000.0]
    monkeypatch.setattr("time.time", lambda: now[0])
    await pc.companion.on_ready("CABLE")
    assert phone.sessions[-1] == 1_000_000
    pc.companion._asleep = True
    await pc.companion._sleeps(True)
    told = list(phone.sessions)
    assert told[-1] == 0
    await asyncio.sleep(0.05)
    assert phone.sessions == told, "a PC in modern standby runs now and then, and says nothing"
    now[0] += 4 * 3600
    pc.companion._asleep = False
    await pc.companion._sleeps(False)
    assert phone.sessions[-1] == 1_000_000 + 4 * 3600
    now[0] += 40
    await pc.companion.tell_app()
    assert phone.sessions[-1] == 1_000_000 + 4 * 3600, "the same one while the notice stands"
    now[0] += 3600                                      # asleep without a word, or the line was gone
    await pc.companion.tell_app()
    assert phone.sessions[-1] == int(now[0])
    await pc.companion.end_session()


async def test_a_development_build_is_never_replaced_by_the_release(pc):
    pc.companion._app = APP + ".dev"
    assert await pc.companion.bundled() is None


async def test_a_file_that_stays_on_the_phone_is_named_to_the_app(pc, phone):
    await pc.companion.file_left("CABLE", "/storage/emulated/0/Download/OpenDeX/a (2).jpg")
    assert phone.arrived == [], "there is no app"
    phone.app = (20, 5, OURS)
    await pc.companion.check()
    await pc.companion.file_left("CABLE", "/storage/emulated/0/Download/OpenDeX/a (2).jpg")
    assert phone.arrived == [{"name": "a (2).jpg", "uri": "content://media/external/file/42", "mime": "image/jpeg"}]


# ---------------------------------------------------------------- a file from the phone


async def test_the_phone_is_asked_for_a_file(pc, phone):
    pc.remote.pairs = {"a1": PHONE}
    assert await pc.companion.pick("image", True) == "e" * 16
    assert phone.ran == [
        f"am start -n {APP}/com.opendex.phone.files.PickActivity --es pick {'e' * 16} --es pc {'c' * 16}"
        " --es accept image --ez multiple true 2>&1"]
    picked = []
    pc.bus.on("phone_pick_result", lambda **result: picked.append(result))
    pc.remote.on_picked("e" * 16, ["C:\\a.jpg"])
    await asyncio.sleep(0.01)
    assert picked == [{"pick": "e" * 16, "paths": ["C:\\a.jpg"]}]


async def test_a_phone_without_adb_is_asked_over_its_own_line(pc, phone):
    with pytest.raises(NotNow, match="no_device"):
        await pc.companion.pick("any", False)
    pc.remote.pairs, pc.bound = {"b2": PHONE}, (None, None)
    with pytest.raises(NotNow, match="no_device"):
        await pc.companion.pick("any", False)
    pc.remote.connect()
    assert await pc.companion.pick("any", False) == "e" * 16
    assert phone.ran == []


async def test_a_phone_that_nothing_reaches(pc, phone):
    pc.remote.pairs, phone.there = {"a1": PHONE}, False
    with pytest.raises(NotNow, match="no_device"):
        await pc.companion.pick("any", False)


# ---------------------------------------------------------------- answering notifications


LISTENER = f"{APP}/com.opendex.phone.reply.ReplyListener"
ITS_PAGE = "am start -a android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS"


@pytest.fixture
def quick(monkeypatch):
    monkeypatch.setattr(module.rules, "LISTENER_TIMEOUT_S", 0.0)


async def test_notification_access_is_given_and_taken_back(pc, phone, quick):
    phone.app = (20, 5, OURS)
    assert await pc.companion.set_reply_access(True) == "done"
    assert pc.told[-1]["reply_access"] is True
    assert await pc.companion.set_reply_access(False) == "done"
    assert pc.told[-1]["reply_access"] is False
    assert phone.ran == [f"cmd notification {word}_listener {LISTENER} 2>&1; true" for word in ("allow", "disallow")]


async def test_access_that_starts_nothing_is_given_once_more(pc, phone, quick):
    phone.app, phone.starts = (20, 5, OURS), 2
    assert await pc.companion.set_reply_access(True) == "done"
    assert [command.split()[2] for command in phone.ran] == ["allow_listener", "disallow_listener", "allow_listener"]


@pytest.mark.parametrize("starts", [1, 9])
async def test_nobody_is_sent_to_a_page_where_the_access_is_already_given(pc, phone, quick, starts):
    """What OpenDeX knew was out of date: the app was just being updated when it looked."""
    phone.app, phone.more["reply_access"], phone.starts = (20, 5, OURS), True, starts
    phone.door["reply_ready"] = starts == 1
    assert await pc.companion.set_reply_access(True) == "done"
    assert ITS_PAGE not in phone.ran and pc.told[-1]["reply_access"] is True
    assert starts == 9 or not phone.ran


async def test_a_phone_that_refuses_shows_its_own_page(pc, phone, quick):
    phone.app, phone.allows = (20, 5, OURS), False
    assert await pc.companion.set_reply_access(True) == "open_on_phone"
    assert phone.ran[-1] == ITS_PAGE


async def test_no_access_without_an_app_or_during_a_job(pc, phone, quick):
    with pytest.raises(NotNow) as none:
        await pc.companion.set_reply_access(True)
    assert none.value.code == "not_installed"
    phone.app, phone.more["locked"], phone.more["brand"] = (18, 5, OURS), True, "Xiaomi"
    job = await pc.companion.install("update")
    await reached(job, "blocked")
    with pytest.raises(NotNow) as busy:
        await pc.companion.set_reply_access(True)
    assert busy.value.code == "not_allowed"
    await pc.companion.cancel()


def _tunnel(pc, phone, *, here, told=False, says="Starting service"):
    """The control process with an encrypted line, and what the phone's shell answers. Returns the commands that ran there."""
    ran = []

    async def call(work, **fields):
        pc.remote.asked.append(work)
        return {"port": 28130, "pc": "c" * 16, "addrs": ["10.0.0.2:28120"], "told": told, "here": here[0]} if fields.get("on") else {}

    async def shell(command, serial=None, **_):
        if "TunnelService" in command:
            ran.append((serial, command))
            here[0] = "Error" not in says
        return says

    pc.remote.pairs, pc.remote.call, phone.shell = {"a1": PHONE}, call, shell
    status = type(pc.remote).status.fget
    pc.companion._line_of = lambda _id: {**status(pc.remote)["phones"][0], "tunnel": 28130, "tunnel_here": here[0]}
    return ran


async def test_the_encrypted_line_is_started_over_the_adb_that_is_left(pc, phone):
    ran = _tunnel(pc, phone, here=[False])
    assert await pc.companion.open_tunnel("a1", 41234, "CABLE") == "127.0.0.1:28130"
    ((serial, command),) = ran
    assert serial == "CABLE" and "--ei port 41234" in command and "10.0.0.2:28120" in command


@pytest.mark.parametrize(("says", "code"), [("Error: Not found; no service started.", "app_old"), ("Error: other", "app_silent")])
async def test_an_app_that_cannot_carry_it(pc, phone, says, code):
    _tunnel(pc, phone, here=[False], says=says)
    with pytest.raises(NotNow) as refused:
        await pc.companion.open_tunnel("a1", 5555, "CABLE")
    assert refused.value.code == code


async def test_without_adb_the_app_is_called_from_the_background(pc, phone):
    here = [False]
    _tunnel(pc, phone, here=here)

    async def comes(_android_id, _timeout):
        here[0] = True
        return True

    pc.companion.app_comes = comes
    assert await pc.companion.open_tunnel("a1", 5555, None) == "127.0.0.1:28130"


async def test_the_control_process_hears_once_who_is_wanted(pc, phone):
    told = []

    async def call(work, **fields):
        told.append((work, fields["on"], fields["addrs"]))

    pc.remote.pairs, pc.remote.call = {"a1": PHONE}, call
    await pc.companion.want({"a1": ["192.168.1.9"]})
    await pc.companion.want({"a1": ["192.168.1.9"]})
    await pc.companion.want({})
    assert told == [("want", True, ["192.168.1.9"]), ("want", False, [])]


async def test_an_app_that_does_not_come_has_to_be_opened(pc, phone, monkeypatch):
    monkeypatch.setattr(module.rules, "APP_COMES_S", 0.01)
    _tunnel(pc, phone, here=[False])
    with pytest.raises(NotNow) as refused:
        await pc.companion.open_tunnel("a1", 5555, None)
    assert refused.value.code == "open_app"


async def test_an_app_that_was_ended_is_started_again_over_the_cable(pc, phone):
    here = [False]
    ran = _tunnel(pc, phone, here=here)
    assert not await pc.companion.renew_tunnel("a1")
    assert len(ran) == 1 and await pc.companion.renew_tunnel("a1")
    assert len(ran) == 1, "once it is there nothing is started"


async def test_the_notice_goes_when_this_pc_sleeps_and_comes_back_with_it(pc, phone, monkeypatch):
    told = []

    async def call(method, data):
        told.append(data["session"])
        return {"ok": True}

    monkeypatch.setattr(phone, "companion_call", call)
    pc.companion._session, pc.companion._session_told = 1234, time.time()
    pc.remote.pairs = {"a1": PHONE}
    now = {"phones": [], "asleep": True}
    monkeypatch.setattr(Remote, "status", property(lambda _self: now))
    for now in ({"phones": [], "asleep": True}, None, {"phones": [], "asleep": False}):
        pc.companion._remote_status_changed()
        for _ in range(100):               # a busy computer takes its time
            await asyncio.sleep(0.02)
            if len(told) == (1 if now is None or now["asleep"] else 2):
                break
        if now is None:
            assert told == [0], "a control process that has ended takes nothing back"
    assert told[0] == 0 and told[1] > 1234, "and its time begins anew: nothing was connected meanwhile"


async def test_an_added_phone_goes_by_its_number_until_adb_has_named_it(pc, phone, monkeypatch):
    here, names = [False], [""]

    async def call(work, **fields):
        pc.remote.asked.append((work, fields.get("on")))
        if work == "known":
            names[0] = fields["android_id"]
        return {"port": 28130}

    monkeypatch.setattr(type(pc.remote), "status", property(lambda _self: {"phones": [
        {"phone": PHONE, "android_id": names[0], "connected": True, "tunnel_here": here[0]}]}))
    pc.remote.call = call
    monkeypatch.setattr(module.rules, "APP_COMES_S", 0.01)
    with pytest.raises(NotNow) as refused:
        await pc.companion.open_tunnel_of(PHONE, 5555)
    assert refused.value.code == "app_silent" and pc.remote.asked[-1] == ("tunnel", False)
    here[0] = True
    assert await pc.companion.open_tunnel_of(PHONE, 5555) == "127.0.0.1:28130"
    assert pc.companion.android_id_of(PHONE) == "" == pc.companion.android_id_of("0" * 16)
    await pc.companion.name(PHONE, "a1")
    assert pc.companion.android_id_of(PHONE) == "a1"


async def test_only_a_pairing_that_is_really_gone_is_reported(pc, phone):
    gone, asked = [], []

    async def recognize(_android_id):
        asked.append(list(gone))

    pc.companion.on_unpaired, pc.companion.recognize = gone.append, recognize
    pc.remote.pairs = {"a1": PHONE, "b2": "f" * 16}
    await pc.companion._on_remote()
    pc.remote.pairs = {"a1": PHONE}                    # another phone's
    await pc.companion._on_remote()
    assert gone == []
    pc.remote.pairs, pc.remote.connected = {"": "9" * 16}, True      # the same phone, scanned again
    await pc.companion._on_remote()
    assert gone == []
    pc.remote.pairs = {"a1": PHONE}
    await pc.companion._on_remote()
    looks = len(asked)
    pc.remote.pairs = {}
    await pc.companion._on_remote()
    assert gone == ["a1"] and len(asked) == looks, "the phone may be out of reach by now"
    await pc.companion._on_remote()
    assert gone == ["a1"]


async def test_who_asks_while_the_phone_is_being_recognized_waits_for_the_answer(pc, phone):
    """An added phone was taken for another one: two asked at the same time, and the second did not wait."""
    pc.remote.pairs = {"": PHONE}
    asked, gate = pc.companion._ask_app, asyncio.Event()

    async def slow(*args, **fields):
        await gate.wait()
        return {**(await asked(*args, **fields)), "phone": PHONE}

    pc.companion._ask_app = slow
    first = asyncio.create_task(pc.companion.recognize("a1"))
    second = asyncio.create_task(pc.companion.recognize("a1"))
    await asyncio.sleep(0.01)
    assert not second.done()
    gate.set()
    await asyncio.wait_for(second, 5)
    assert pc.companion.android_id_of(PHONE) == "a1"
    await first
