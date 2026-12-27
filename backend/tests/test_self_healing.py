"""After a dropped link every window comes back with the SAME running app: no task destroyed, no process restarted, no activity
re-created when it can be avoided, and a phone adb lost is found again (device measurements 2026-12-24)."""
import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

import test_window_manager_eco_workspace as _eco
from app.config import Settings
from app.device import connection_supervisor as sup_mod
from app.device.adb import Adb
from app.schemas import DeviceInfo, DeviceState
from app.windows import scrcpy_launcher as launcher
from app.windows.handoff_manager import HandoffManager
from app.windows.scrcpy_launcher import ScrcpyServer, ScrcpySockets
from app.windows.session_reconfigure import SessionReconfigurer
from test_connection_supervisor import _FakeDeviceManager, _FakeEvents, _HealWindowManager, _link, _running

manager = _eco.manager
_patch_deep_navigator = _eco._patch_deep_navigator
_patch_settings_db_profile_save = _eco._patch_settings_db_profile_save


# ------------------------------------------------------------------ the display outlives the link

def _command(flavor: str, new_display: str | None = "900x800") -> str:
    server = ScrcpyServer(adb=MagicMock(), settings=Settings(SCRCPY_SERVER_FLAVOR=flavor), serial="S")
    return server._build_command(
        control=True, send_frame_meta=True, video=True, audio=False, max_size=0, video_bit_rate=1, max_fps=60,
        audio_codec="raw", new_display=new_display, dpi=200, audio_dup=False, flex_display=True, video_codec=None,
    )


def test_a_removed_display_never_destroys_its_apps():
    assert "vd_destroy_content=false" in _command("opendex") and "vd_destroy_content=false" in _command("upstream")


def test_only_the_patched_server_with_a_display_of_its_own_lingers():
    cmd = _command("opendex")
    assert cmd.startswith("trap '' HUP; CLASSPATH=") and f"linger_ms={launcher.DISPLAY_LINGER_MS}" in cmd
    assert "linger_ms" not in _command("upstream") and _command("upstream").startswith("CLASSPATH=")
    assert "linger_ms" not in _command("opendex", new_display=None)


class _Control:
    def __init__(self, broken=False):
        self.sent, self.broken = [], broken

    async def send(self, payload):
        if self.broken:
            raise ConnectionResetError
        self.sent.append(payload)

    async def close(self):
        pass


def _server(*, alive=True, broken=False, linger=True):
    adb = MagicMock(shell=AsyncMock(return_value=""), forward_remove=AsyncMock())
    server = ScrcpyServer(adb=adb, settings=Settings(), serial="S")
    proc = MagicMock(returncode=None if alive else 0)

    async def wait():
        proc.returncode = 0
        return 0

    proc.wait = wait
    server._process = proc
    server.display_id = "77"
    control = _Control(broken)
    server._sockets = ScrcpySockets(device_name="x", video=None, audio=None, control=control)
    if linger:
        server.features = frozenset({"display_linger"})
    return server, adb, control


@pytest.fixture(autouse=True)
def _nothing_lingers():
    launcher._LINGERING.clear()
    yield
    launcher._LINGERING.clear()


async def test_a_meant_stop_says_goodbye_and_takes_the_display_down():
    server, adb, control = _server()
    await server.stop()
    assert control.sent == [bytes([202])] and not launcher._LINGERING
    # Android knows no `wm display destroy`: the display goes with its server.
    assert not any("display destroy" in c.args[0] for c in adb.shell.await_args_list)


@pytest.mark.parametrize("how", [{"alive": False}, {"broken": True}], ids=["process-gone", "socket-broken"])
async def test_a_stop_after_a_drop_leaves_the_display_to_the_apps_until_the_heal_is_done(how):
    server, adb, _ = _server(**how)
    await server.stop()
    assert launcher._LINGERING == {server.scid}
    assert not any("display destroy" in c.args[0] for c in adb.shell.await_args_list)

    await launcher.end_lingering_servers(adb, "S")
    cmd = adb.shell.await_args.args[0]
    assert "pkill -f" in cmd and f"scid={server.scid}" not in cmd       # the pattern must not match its own shell
    assert not launcher._LINGERING


async def test_a_server_that_cannot_linger_is_never_sent_the_goodbye():
    server, _, control = _server(linger=False)
    await server.stop()
    assert control.sent == [] and not launcher._LINGERING


# ------------------------------------------------------------------ the app itself comes back

def _reconfigurer(monkeypatch, tasks):
    """`tasks`: what find_task_id_for_package answers, call by call."""
    import app.device.deep_navigator as nav
    import app.windows.session_reconfigure as mod

    calls = SimpleNamespace(move=AsyncMock(), front=AsyncMock())
    monkeypatch.setattr(nav, "find_task_id_for_package", AsyncMock(side_effect=list(tasks)))
    monkeypatch.setattr(mod, "move_task_to_display", calls.move)
    monkeypatch.setattr(mod.android_shell, "bring_task_to_front", calls.front)
    me = SimpleNamespace(_adb=MagicMock(), _daemon_client_getter=lambda: None)
    session = SimpleNamespace(
        state=SimpleNamespace(window_id="w", package="com.app.a", display_id="5", handoff_to_phone=False),
        server=SimpleNamespace(wait_for_display_id=AsyncMock(return_value="9")),
    )
    control = _Control()
    return me, session, SimpleNamespace(control=control), control, calls


async def test_the_living_task_is_moved_and_nothing_is_started(monkeypatch):
    me, session, sockets, control, calls = _reconfigurer(monkeypatch, ["41", "41"])
    await SessionReconfigurer._put_app_back(me, session, sockets, "S")
    assert calls.move.await_args.args[1:] == ("41", "9") and calls.front.await_count == 1
    assert control.sent == [] and session.state.display_id == "9"


async def test_the_new_display_ignores_the_direction_before_the_app_comes(monkeypatch):
    """YouTube, held upright on the phone, turned the new display inside a wide window: the setting had gone with the old one."""
    me, session, sockets, _, calls = _reconfigurer(monkeypatch, ["41", "41"])
    order = []
    me._adb.shell = AsyncMock(side_effect=lambda command, **_: order.append(command))
    calls.move.side_effect = lambda *_, **__: order.append("move")
    await SessionReconfigurer._put_app_back(me, session, sockets, "S")
    assert order == ["wm set-ignore-orientation-request -d 9 true", "move"]


@pytest.mark.parametrize("tasks", [[None], ["41", None]], ids=["no-task", "move-did-not-land"])
async def test_the_app_is_started_only_when_no_task_can_be_brought_back(monkeypatch, tasks):
    me, session, sockets, control, _ = _reconfigurer(monkeypatch, tasks)
    await SessionReconfigurer._put_app_back(me, session, sockets, "S")
    assert len(control.sent) == 1 and control.sent[0][0] == 16      # START_APP


# ------------------------------------------------------------------ Workspace members

async def test_a_member_whose_return_failed_is_reported_and_brought_back_next_time(manager, monkeypatch):
    a = await manager.open_window_in_workspace("com.app.a")
    manager._eco_workspace.server.stopped = True
    real = manager._teleporter.phone_to_workspace
    monkeypatch.setattr(manager._teleporter, "phone_to_workspace", AsyncMock(side_effect=RuntimeError("link gone again")))
    assert await manager.heal_links() == 1                              # used to be 0: forgotten on the phone

    monkeypatch.setattr(manager._teleporter, "phone_to_workspace", real)
    assert await manager.heal_links() == 0
    assert not manager._eco_workspace.get_task(a.window_id).parked


async def test_an_app_its_dead_display_dropped_on_the_phone_is_not_a_handoff(manager, monkeypatch):
    """Device 2026-12-24 18:53: the phone reported YouTube on its screen before the heal got the lock, and it stayed there."""
    a = await manager.open_window_in_workspace("com.app.a")
    to_phone = AsyncMock()
    monkeypatch.setattr(manager._teleporter, "workspace_to_phone", to_phone)
    manager._eco_workspace.server.stopped = True
    await manager._eco_member_on_phone_locked(a.window_id)
    assert to_phone.await_count == 0

    manager._eco_workspace.server.stopped = False
    await manager._eco_member_on_phone_locked(a.window_id)              # a living Workspace: it IS the user
    assert to_phone.await_count == 1


async def test_handoff_detection_is_off_while_the_heal_still_waits_for_the_lock(manager):
    await manager._lock.acquire()
    heal = asyncio.create_task(manager.heal_links())
    try:
        await asyncio.sleep(0.02)
        assert manager._handoff.paused
    finally:
        manager._lock.release()
    await heal
    assert not manager._handoff.paused


async def test_a_member_seen_on_the_phone_during_a_hold_is_left_alone():
    seen = []
    session = SimpleNamespace(state=SimpleNamespace(package="com.app.a", workspace_id="eco", handoff_to_phone=False, window_id="w"))
    handoff = HandoffManager(MagicMock(), MagicMock(), MagicMock(), {}, serial_getter=lambda: "S", unfreeze_locked=AsyncMock(),
                             on_eco_member_on_phone=seen.append)
    handoff.hold("heal")
    await handoff._observe(session, on_phone=True, on_vd=False, serial="S", source="display0")
    assert seen == []
    handoff.release("heal")
    await handoff._observe(session, on_phone=True, on_vd=False, serial="S", source="display0")
    assert seen == ["w"]


async def test_the_workspace_guard_repairs_nothing_on_a_dead_display(manager):
    a = await manager.open_window_in_workspace("com.app.a")
    manager._eco_workspace.server.stopped = True
    assert (await manager._eco_workspace.verify_member(a.window_id)).status == "absent"


# ------------------------------------------------------------------ the supervisor

async def test_a_heal_is_let_go_when_the_link_drops_again_under_it():
    class Hanging(_HealWindowManager):
        async def heal_links(self):
            self.calls += 1
            if self.calls == 1:
                await asyncio.sleep(60)
            return 0

    wm = Hanging()
    sup, dev, _ = await _running(wm)
    dev.devices = _link(2)
    await asyncio.sleep(0.2)
    dev.devices = _link(3)
    sup.devices_changed()
    await asyncio.sleep(1.8)
    await sup.stop()
    assert wm.calls == 2 and not sup._heal_pending


def _lost(monkeypatch, *, on_usb=True, devices=(), serial="USB1"):
    monkeypatch.setattr(sup_mod, "phone_on_usb", lambda _s: on_usb)
    dev = _FakeDeviceManager(list(devices))
    dev.current = lambda: dev.devices
    dev.restart_adb_server = AsyncMock()
    sup = sup_mod.ConnectionSupervisor(dev, _FakeEvents(), Settings())
    sup._serial, sup._lost_at = serial, 100.0
    return sup, dev.restart_adb_server


async def test_adb_is_restarted_for_a_phone_the_pc_still_sees_a_few_times_at_most(monkeypatch):
    sup, restart = _lost(monkeypatch)
    await sup._repair_adb(None, 100.0 + sup_mod.ADB_REPAIR_AFTER_S[0] - 0.1)
    assert restart.await_count == 0
    for _ in range(9):
        await sup._repair_adb(None, 10_000.0)
    assert restart.await_count == len(sup_mod.ADB_REPAIR_AFTER_S)


@pytest.mark.parametrize("case", [
    {"on_usb": False}, {"on_usb": None}, {"serial": "192.168.1.5:5555"},
    {"devices": [DeviceInfo(serial="OTHER", state=DeviceState.DEVICE)]},
], ids=["unplugged", "unknown", "wireless", "another-phone-works"])
async def test_adb_is_left_alone_when_a_restart_cannot_help(monkeypatch, case):
    sup, restart = _lost(monkeypatch, **case)
    await sup._repair_adb(None, 10_000.0)
    assert restart.await_count == 0


async def test_a_phone_waiting_for_the_users_permission_is_not_adbs_fault(monkeypatch):
    sup, restart = _lost(monkeypatch)
    await sup._repair_adb(DeviceInfo(serial="USB1", state=DeviceState.UNAUTHORIZED), 10_000.0)
    assert restart.await_count == 0


# ------------------------------------------------------------------ one starter for the adb server

async def test_a_burst_of_commands_after_the_server_died_starts_it_once(monkeypatch):
    adb = Adb()
    ran = []

    async def command(name):
        ran.append(name)
        await asyncio.sleep(0.01)

    monkeypatch.setattr(adb, "_server_command", command)
    await adb._ensure_server()
    assert ran == []                    # nobody doubts it: no process
    adb.doubt_server()
    await asyncio.gather(*(adb._ensure_server() for _ in range(8)))
    assert ran == ["start-server"]


async def test_commands_wait_out_a_restart_instead_of_starting_a_second_server(monkeypatch):
    adb = Adb()
    ran = []

    async def command(name):
        ran.append(name)
        await asyncio.sleep(0.01)

    monkeypatch.setattr(adb, "_server_command", command)
    restart = asyncio.create_task(adb.restart_server())
    await asyncio.sleep(0)
    await adb._ensure_server()
    assert ran == ["kill-server", "start-server"] and restart.done()
