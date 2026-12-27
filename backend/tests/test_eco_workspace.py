import logging
import asyncio

import logging
import pytest

from app.windows.eco_workspace import ANCHOR_MARKER, EcoWorkspaceManager


class _FakeVideoMeta:
    width = 1920
    height = 1080


class _FakeSockets:
    video_meta = _FakeVideoMeta()
    control = object()  # a real server always opens its control socket


class _FakeScrcpyServer:
    def __init__(self, *_a, **_kw):
        self.display_id = "9"
        self.daemon = _kw.get("daemon")
        self.is_alive = True
        self.sockets = _FakeSockets()
        self.stopped = False

    async def push_server(self):
        pass

    async def start_forward(self):
        pass

    async def spawn(self, **_kw):
        pass

    async def connect_sockets(self, **_kw):
        return self.sockets

    async def wait_for_display_id(self, **_kwargs):
        return self.display_id

    async def stop(self, **_kw):
        self.stopped = True


import re

class _FakeAdb:
    def __init__(self, dumpsys_bounds="120, 60 - 1560, 960"):
        self.shell_calls = []
        self._dumpsys_bounds = dumpsys_bounds
        self._fixed_bounds = dumpsys_bounds != "120, 60 - 1560, 960"

    async def shell(self, cmd, *, serial, timeout_s=3.0):
        self.shell_calls.append(cmd)
        if not self._fixed_bounds:
            m = re.search(r"task resize \S+ (\d+) (\d+) (\d+) (\d+)", cmd)
            if m:
                l, t, r, b = m.groups()
                self._dumpsys_bounds = f"{l}, {t} - {r}, {b}"
            m_launch = re.search(r"--activity-launch-bounds (\d+),(\d+),(\d+),(\d+)", cmd)
            if m_launch:
                l, t, r, b = m_launch.groups()
                self._dumpsys_bounds = f"{l}, {t} - {r}, {b}"
        if cmd.startswith("dumpsys activity activities"):
            return f"bounds=Rect({self._dumpsys_bounds})"
        return ""

    async def run(self, *_a, **_kw):
        return ""


class _FakeEvents:
    def __init__(self):
        self.emitted = []

    async def emit(self, type, **payload):
        self.emitted.append((type, payload))


class _FakePumpTracker:
    """`start_video_pump` gerçek imzada `-> None` döner ve session.pump_task'ı
    KENDİSİ atar (session_reconfigure.py) — burada aynı sözleşmeyi taklit
    ediyoruz, ayrıca kaç kez ve hangi session için çağrıldığını sayıyoruz ki
    "sadece anchor'a bir kez, gerçek üyelere hiç" iddiası test edilebilsin."""

    def __init__(self):
        self.calls = []

    def __call__(self, session):
        self.calls.append(session.state.window_id)
        session.pump_task = asyncio.ensure_future(asyncio.sleep(3600))


class _FakeSettings:
    ECO_WORKSPACE_DISPLAY_W = 1920
    ECO_WORKSPACE_DISPLAY_H = 1080
    ECO_WORKSPACE_DPI = 160
    DEFAULT_VIDEO_BIT_RATE = 8_000_000
    DEFAULT_MAX_FPS = 60


@pytest.fixture(autouse=True)
def _patch_scrcpy_server(monkeypatch):
    import app.windows.eco_workspace as mod
    monkeypatch.setattr(mod.manager, "ScrcpyServer", _FakeScrcpyServer)


@pytest.fixture(autouse=True)
def _patch_navigator(monkeypatch):
    import app.device.deep_navigator as nav

    async def _fake_find_task(adb, pkg, display_id=None, serial=None):
        return "task-eco-1"

    async def _fake_resolve_activity(adb, serial, pkg, **_):
        return f"{pkg}/.MainActivity"

    monkeypatch.setattr(nav, "find_task_id_for_package", _fake_find_task)
    monkeypatch.setattr("app.device.android_shell.resolve_package_component", _fake_resolve_activity)


@pytest.fixture(autouse=True)
def _patch_settings_db(monkeypatch):
    import app.storage.settings_db as db

    async def _noop_save(*_a, **_kw):
        pass

    monkeypatch.setattr(db, "save_device_profile", _noop_save)


@pytest.mark.asyncio
async def test_open_in_workspace_shares_one_stream_and_pumps_only_the_anchor():
    adb = _FakeAdb()
    events = _FakeEvents()
    sessions = {}
    pump = _FakePumpTracker()
    mgr = EcoWorkspaceManager(
        adb, settings=_FakeSettings(), events=events, sessions=sessions,
        serial_getter=lambda: "SERIAL1", profile_getter=lambda: None,
        start_video_pump=pump,
    )

    ws_url_1, w1, h1, bounds1 = await mgr.open_in_workspace("com.app.one", "win-1")
    ws_url_2, w2, h2, bounds2 = await mgr.open_in_workspace("com.app.two", "win-2")

    assert ws_url_1 == ws_url_2  # ikisi de AYNI paylaşımlı akışa bağlı
    assert "win-1" not in ws_url_1 and "win-2" not in ws_url_1  # gerçek üye id'si DEĞİL, sabit anchor
    assert mgr.member_count == 2
    # Pump SADECE bir kez, SADECE anchor session için çağrıldı — win-1/win-2
    # için asla.
    assert len(pump.calls) == 1
    assert pump.calls[0] not in ("win-1", "win-2")
    assert any(
        t == "workspace_task_added"
        and p.get("window_id") == "win-1"
        and p.get("package") == "com.app.one"
        and p.get("bounds") == [120, 60, 1560, 960]
        for t, p in events.emitted
    )
    # Anchor, WindowManager'ın PAYLAŞTIĞI sözlükte yaşıyor (WS routing için
    # zorunlu) ama özel bir işaretle (window_manager.list_windows() bunu
    # filtreler) — win-1/win-2 için hiçbir session BURADA yok, onlar
    # WindowManager'ın kendi tarafında oluşturuluyor.
    anchor_entries = [s for s in sessions.values() if s.state.workspace_id == ANCHOR_MARKER]
    assert len(anchor_entries) == 1


@pytest.mark.asyncio
async def test_remove_last_task_tears_down_shared_display_and_cancels_anchor_pump():
    adb = _FakeAdb()
    events = _FakeEvents()
    sessions = {}
    pump = _FakePumpTracker()
    mgr = EcoWorkspaceManager(
        adb, settings=_FakeSettings(), events=events, sessions=sessions,
        serial_getter=lambda: "SERIAL1", profile_getter=lambda: None,
        start_video_pump=pump,
    )
    await mgr.open_in_workspace("com.app.one", "win-1")
    server_before = mgr.server
    await mgr.remove_task("win-1")

    assert mgr.member_count == 0
    assert mgr.server is None
    assert server_before.stopped is True
    assert sessions == {}  # anchor da temizlendi, ghost session kalmadı


@pytest.mark.asyncio
async def test_removing_first_member_does_not_change_shared_ws_url_for_the_other():
    """İlk açılan üye ('owner' değil artık) ayrılsa bile kalan üyenin wsUrl'i
    DEĞİŞMEZ — çünkü hiçbir gerçek üyeye değil, sabit bir anchor'a bağlı."""
    adb = _FakeAdb()
    events = _FakeEvents()
    sessions = {}
    pump = _FakePumpTracker()
    mgr = EcoWorkspaceManager(
        adb, settings=_FakeSettings(), events=events, sessions=sessions,
        serial_getter=lambda: "SERIAL1", profile_getter=lambda: None,
        start_video_pump=pump,
    )
    ws_url_1, *_ = await mgr.open_in_workspace("com.app.one", "win-1")
    await mgr.open_in_workspace("com.app.two", "win-2")
    await mgr.remove_task("win-1")

    assert mgr.member_count == 1
    assert mgr.server is not None  # workspace hâlâ ayakta — üye kaldı
    assert mgr._ws_url() == ws_url_1  # AYNI anchor, hiç değişmedi
    assert len(pump.calls) == 1  # pump hâlâ sadece bir kez çağrılmış — yeniden başlatılmadı


@pytest.mark.asyncio
async def test_attach_existing_task_coerces_freeform_windowing_mode():
    # Real-device regression: docked tasks visually covered one another
    # instead of appearing as their own bounded freeform windows —
    # move_task_to_display alone never changes windowing mode, so a task
    # docked in from its own dedicated (fullscreen) VD stayed fullscreen-
    # styled on the shared VD. attach_existing_task must re-issue
    # `am start --windowingMode 5` after the move to coerce it, exactly
    # like open_in_workspace already does for fresh launches.
    adb = _FakeAdb()
    events = _FakeEvents()
    sessions = {}
    pump = _FakePumpTracker()
    mgr = EcoWorkspaceManager(
        adb, settings=_FakeSettings(), events=events, sessions=sessions,
        serial_getter=lambda: "SERIAL1", profile_getter=lambda: None,
        start_video_pump=pump,
    )

    await mgr.attach_existing_task("com.app.b", "win-b", "task-42", bounds=(20, 20, 600, 500))

    freeform_calls = [c for c in adb.shell_calls if c.startswith("am start") and "--windowingMode 5" in c]
    assert len(freeform_calls) == 1
    assert "--display 9" in freeform_calls[0]
    assert "-n com.app.b/.MainActivity" in freeform_calls[0]
    # Still placed at the requested bounds afterward (no daemon here: the shell's `task resize`).
    assert any(c.endswith("task resize task-42 20 20 600 500") for c in adb.shell_calls)
    assert mgr.get_task("win-b").bounds == (20, 20, 600, 500)
    # The nonexistent `cmd activity task windowing-mode` ("unknown command" on AOSP) is never sent any more.
    assert not any("task windowing-mode" in c for c in adb.shell_calls)


class _WindowingDaemon:
    """The daemon's task primitives: a task's requested windowing mode and box, as the WindowContainerTransaction leaves
    them, and get_task_geometry reading them back."""

    is_connected = True

    def __init__(self, mode, box=(0, 0, 1220, 2712), capabilities=("get_task_geometry", "set_task_windowing_bounds")):
        self.daemon_capabilities = set(capabilities)
        self.mode, self.box, self.calls = mode, box, []

    def supports(self, capability):
        return capability in self.daemon_capabilities

    async def set_task_windowing(self, task_id, mode, clear_bounds=False, bounds=None):
        self.calls.append((str(task_id), mode, tuple(bounds) if bounds else None))
        self.mode = mode
        if bounds:
            self.box = tuple(bounds)
        return True

    async def get_task_geometry(self, task_id):
        return {"mode": self.mode, "bounds": list(self.box), "display": 9}


@pytest.mark.asyncio
async def test_a_task_back_from_the_phone_returns_as_a_freeform_window_not_fullscreen(monkeypatch):
    """Field bug: Workspace (freeform) → phone (fullscreen) → back = stuck FULLSCREEN in the Workspace. On the phone the
    task's requested mode is pinned to fullscreen (WCT); Android keeps it across the move, `am start --windowingMode 5`
    does not change an existing task, and the `cmd activity task windowing-mode` the return path sent does not exist.
    The return now sets freeform AND the window's box in one transaction, and verifies it."""
    from app.device import daemon_registry

    daemon = _WindowingDaemon(mode=1)  # fullscreen, as the phone left it
    monkeypatch.setattr(daemon_registry, "_client", daemon)
    adb = _FakeAdb()
    mgr = EcoWorkspaceManager(
        adb, settings=_FakeSettings(), events=_FakeEvents(), sessions={},
        serial_getter=lambda: "SERIAL1", profile_getter=lambda: None,
        start_video_pump=_FakePumpTracker(), daemon_client_getter=lambda: daemon,
    )

    await mgr.attach_existing_task("com.app.b", "win-b", "42", bounds=(20, 20, 600, 500))

    assert daemon.calls[0] == ("42", 5, (20, 20, 600, 500))  # mode + box together
    assert daemon.mode == 5
    # the box rode in the transaction; the only shell resizes are the 1 px out-and-back that makes HyperOS scale it
    resizes = [c for c in adb.shell_calls if c.startswith("cmd activity task resize 42 ")]
    assert resizes == ["cmd activity task resize 42 20 20 601 500", "cmd activity task resize 42 20 20 600 500"]


@pytest.mark.asyncio
async def test_an_older_daemon_sets_the_mode_and_the_shell_places_the_box(monkeypatch):
    from app.device import daemon_registry

    daemon = _WindowingDaemon(mode=1, capabilities=("get_task_geometry",))  # no set_task_windowing_bounds
    monkeypatch.setattr(daemon_registry, "_client", daemon)
    adb = _FakeAdb()
    mgr = EcoWorkspaceManager(
        adb, settings=_FakeSettings(), events=_FakeEvents(), sessions={},
        serial_getter=lambda: "SERIAL1", profile_getter=lambda: None,
        start_video_pump=_FakePumpTracker(), daemon_client_getter=lambda: daemon,
    )

    await mgr.attach_existing_task("com.app.b", "win-b", "42", bounds=(20, 20, 600, 500))

    assert daemon.calls[0] == ("42", 5, None)
    assert any(c.endswith("task resize 42 20 20 600 500") for c in adb.shell_calls)


def _workspace_with(daemon, monkeypatch):
    from app.device import daemon_registry

    monkeypatch.setattr(daemon_registry, "_client", daemon)
    adb = _FakeAdb()
    mgr = EcoWorkspaceManager(
        adb, settings=_FakeSettings(), events=_FakeEvents(), sessions={},
        serial_getter=lambda: "SERIAL1", profile_getter=lambda: None,
        start_video_pump=_FakePumpTracker(), daemon_client_getter=lambda: daemon,
    )
    return mgr, adb


def _fresh_launch_finds(monkeypatch, task_id="42"):
    import app.device.deep_navigator as nav

    async def _found(adb, pkg, display_id=None, serial=None):
        return task_id

    monkeypatch.setattr(nav, "find_task_id_for_package", _found)


@pytest.mark.asyncio
async def test_a_fresh_launch_that_already_is_freeform_gets_no_extra_windowing_command(monkeypatch):
    """open_in_workspace: the launched task is read back once; when `--windowingMode 5` took, nothing is sent."""
    _fresh_launch_finds(monkeypatch)
    daemon = _WindowingDaemon(mode=5, box=(20, 20, 600, 500))
    mgr, adb = _workspace_with(daemon, monkeypatch)

    await mgr.open_in_workspace("com.app.b", "win-b", bounds=(20, 20, 600, 500))

    assert daemon.calls == []
    assert not any("task windowing-mode" in c for c in adb.shell_calls)


@pytest.mark.asyncio
async def test_a_fresh_launch_that_came_up_fullscreen_is_made_freeform_at_its_box(monkeypatch):
    """Field log 2026-10-28: `am start --windowingMode 5` on the shared VD left the task FULLSCREEN at (0,0,VD size); the arrival
    guard fixed it ~2 s later with the wrong box. The launch itself now sets freeform + the window's box in one transaction."""
    _fresh_launch_finds(monkeypatch)
    daemon = _WindowingDaemon(mode=1, box=(0, 0, 1920, 1080))
    mgr, _adb = _workspace_with(daemon, monkeypatch)

    await mgr.open_in_workspace("com.app.b", "win-b", bounds=(20, 20, 600, 500))

    assert daemon.calls and daemon.calls[0][:2] == ("42", 5)
    assert daemon.mode == 5 and daemon.calls[0][2] == (20, 20, 600, 500)


@pytest.mark.asyncio
async def test_a_task_running_on_another_display_is_moved_in_as_a_freeform_window(monkeypatch):
    """The app was already running elsewhere (on the phone, fullscreen): its task is moved here and keeps the mode it
    requested there — open_in_workspace sets freeform at the window's box."""
    import app.device.deep_navigator as nav

    async def _only_elsewhere(adb, pkg, display_id=None, serial=None):
        return None if display_id is not None else "42"

    monkeypatch.setattr(nav, "find_task_id_for_package", _only_elsewhere)
    daemon = _WindowingDaemon(mode=1)
    mgr, _adb = _workspace_with(daemon, monkeypatch)

    await mgr.open_in_workspace("com.app.b", "win-b", bounds=(20, 20, 600, 500))

    assert daemon.calls and daemon.calls[0][:2] == ("42", 5)
    assert daemon.mode == 5


class _LaunchingDaemon(_WindowingDaemon):
    """A daemon that can start a task with launch bounds (`start_freeform`) and move one in by WindowContainerTransaction."""

    def __init__(self, mode=5, box=(0, 0, 1220, 2712)):
        super().__init__(mode, box, capabilities=("get_task_geometry", "set_task_windowing_bounds", "start_freeform", "move_task_wct"))
        self.starts, self.moves = [], []

    async def start_freeform(self, display_id, bounds, component):
        self.starts.append((str(display_id), tuple(bounds), component))
        self.mode, self.box = 5, tuple(bounds)
        return True

    async def move_task_wct(self, task_id, display_id, mode=1, clear_bounds=False, bounds=None, density=0):
        self.moves.append((str(task_id), str(display_id), mode, tuple(bounds) if bounds else None))
        self.mode = mode
        if bounds:
            self.box = tuple(bounds)
        return True


@pytest.mark.asyncio
async def test_a_fresh_launch_starts_through_the_daemon_with_its_box(monkeypatch):
    """Device 2026-10-29: HyperOS remembers an app's launch windowing mode ONLY when it is fullscreen (never freeform), and a
    start without launch bounds takes that record over `--windowingMode 5` — an app once fullscreen on the Workspace display
    came up fullscreen on every open. HyperOS's `am` cannot pass launch bounds; the daemon starts it with them."""
    _fresh_launch_finds(monkeypatch)
    daemon = _LaunchingDaemon()
    mgr, adb = _workspace_with(daemon, monkeypatch)

    await mgr.open_in_workspace("com.app.b", "win-b", bounds=(20, 20, 600, 500))

    assert daemon.starts == [("9", (20, 20, 600, 500), "com.app.b/.MainActivity")]
    assert not any(c.startswith("am start") for c in adb.shell_calls)
    assert daemon.calls == []  # it came up freeform at its box: nothing to correct


@pytest.mark.asyncio
async def test_a_docked_task_is_moved_in_as_freeform_at_its_box_and_then_rescaled(monkeypatch):
    """Moved as fullscreen (the old mode=1), the task was visible fullscreen on the freeform Workspace display for a moment —
    exactly what HyperOS writes into the app's remembered launch mode: the move now makes it freeform at its box. HyperOS
    applies its 0.7 freeform scale only when the box changes, and a task moved in at its box stayed drawn at 1.0 (device
    2026-10-29): one pixel out and back follows."""
    daemon = _LaunchingDaemon(mode=1)
    mgr, adb = _workspace_with(daemon, monkeypatch)

    await mgr.attach_existing_task("com.app.b", "win-b", "42", bounds=(20, 20, 600, 500))

    assert daemon.moves == [("42", "9", 5, (20, 20, 600, 500))]
    resizes = [c for c in adb.shell_calls if c.startswith("cmd activity task resize 42 ")]
    assert resizes[-2:] == ["cmd activity task resize 42 20 20 601 500", "cmd activity task resize 42 20 20 600 500"]


def _member_with_box(mgr, box=(200, 100, 1500, 900)):
    from app.windows.eco_workspace.geometry import WorkspaceTask

    mgr._tasks["win-p"] = WorkspaceTask(window_id="win-p", package="com.android.vending", task_id="42", bounds=box,
                                        render_scale=(0.7, 0.7))
    mgr.BOX_HOLD_DELAYS_S = (0.0,)


@pytest.mark.asyncio
async def test_a_member_the_system_moved_right_after_the_start_is_put_back_into_its_frame(monkeypatch):
    """Device 2026-10-29: HyperOS turned Play Store (asks for portrait) into its own portrait box ~0.3 s after the start
    (FREEFORM_ORIENTATION_CHANGED), after the box was read back — the app was drawn past the Workspace's bottom edge while
    its frame stayed at the remembered box. The box is given again; a resize afterwards holds."""
    daemon = _WindowingDaemon(mode=5, box=(347, 130, 1567, 2082))
    mgr, adb = _workspace_with(daemon, monkeypatch)
    _member_with_box(mgr)

    await mgr._hold_box_after_start("SERIAL1", "win-p", logging.getLogger("test"))

    assert any(c.startswith("cmd activity task resize 42 200 100 ") for c in adb.shell_calls)
    assert mgr.get_task("win-p").bounds == (200, 100, 1500, 900)  # the frame keeps its box


@pytest.mark.asyncio
async def test_a_member_still_in_its_box_or_resized_by_the_user_is_left_alone(monkeypatch):
    daemon = _WindowingDaemon(mode=5, box=(200, 100, 2057, 1243))  # the box at 0.7, as placed
    mgr, adb = _workspace_with(daemon, monkeypatch)
    _member_with_box(mgr)
    await mgr._hold_box_after_start("SERIAL1", "win-p", logging.getLogger("test"))
    assert not any("task resize" in c for c in adb.shell_calls)

    daemon.box = (347, 130, 1567, 2082)
    mgr.BOX_HOLD_DELAYS_S = (0.05,)
    hold = asyncio.create_task(mgr._hold_box_after_start("SERIAL1", "win-p", logging.getLogger("test")))
    await asyncio.sleep(0)
    mgr._resize_epoch["win-p"] = mgr._resize_epoch.get("win-p", 0) + 1  # the user resized meanwhile: the box is theirs
    await hold
    assert not any("task resize" in c for c in adb.shell_calls)


@pytest.mark.asyncio
async def test_launch_bounds_probe_caches_result_on_device_profile():
    adb = _FakeAdb(dumpsys_bounds="120, 60 - 1560, 960")
    events = _FakeEvents()
    pump = _FakePumpTracker()

    class _FakeProfile:
        android_id = "AID1"
        supports_launch_bounds = None
        freeform_scale = None

    profile = _FakeProfile()
    mgr = EcoWorkspaceManager(
        adb, settings=_FakeSettings(), events=events, sessions={},
        serial_getter=lambda: "SERIAL1", profile_getter=lambda: profile,
        start_video_pump=pump,
    )

    await mgr.open_in_workspace("com.app.one", "win-1")

    assert profile.supports_launch_bounds is True
    assert any("--activity-launch-bounds" in c for c in adb.shell_calls)
    assert not any(c.startswith("am task resize") for c in adb.shell_calls)  # bounds flag başarılı, fallback tetiklenmedi


@pytest.mark.asyncio
async def test_launch_bounds_unsupported_falls_back_to_task_resize():
    # dumpsys bounds istenenle uyuşmuyor -> probe False döner -> fallback devreye girer
    adb = _FakeAdb(dumpsys_bounds="0, 0 - 100, 100")
    events = _FakeEvents()
    pump = _FakePumpTracker()

    class _FakeProfile:
        android_id = "AID1"
        supports_launch_bounds = None
        freeform_scale = None

    profile = _FakeProfile()
    mgr = EcoWorkspaceManager(
        adb, settings=_FakeSettings(), events=events, sessions={},
        serial_getter=lambda: "SERIAL1", profile_getter=lambda: profile,
        start_video_pump=pump,
    )

    await mgr.open_in_workspace("com.app.one", "win-1")

    assert profile.supports_launch_bounds is False
    assert any(c.startswith("am task resize") for c in adb.shell_calls)


@pytest.mark.asyncio
async def test_the_shared_display_server_writes_its_first_density_through_the_daemon():
    """The shared display's server gets the daemon like a window's does."""
    daemon = type("Daemon", (), {"is_connected": False})()  # disconnected: every call falls back to adb
    mgr = EcoWorkspaceManager(
        _FakeAdb(), settings=_FakeSettings(), events=_FakeEvents(), sessions={},
        serial_getter=lambda: "SERIAL1", profile_getter=lambda: None,
        start_video_pump=_FakePumpTracker(), daemon_client_getter=lambda: daemon,
    )

    await mgr.open_in_workspace("com.app.one", "win-1")

    assert mgr.server.daemon is daemon


@pytest.mark.asyncio
async def test_an_am_that_does_not_know_launch_bounds_is_remembered_and_the_start_repeated_without_it():
    """HyperOS / Android 16 (field log 2026-10-27): `am start … --activity-launch-bounds` fails WHOLE with "Unknown option" on
    every dock, a Java stack trace in the terminal each time. Once is enough: the profile remembers it, the start is repeated
    without the flag."""
    class _RejectingAdb(_FakeAdb):
        async def shell(self, cmd, *, serial, timeout_s=3.0):
            if "--activity-launch-bounds" in cmd:
                self.shell_calls.append(cmd)
                raise RuntimeError("java.lang.IllegalArgumentException: Unknown option: --activity-launch-bounds")
            return await super().shell(cmd, serial=serial, timeout_s=timeout_s)

    class _FakeProfile:
        android_id = "AID1"
        supports_launch_bounds = None
        freeform_scale = None

    adb, profile = _RejectingAdb(), _FakeProfile()
    mgr = EcoWorkspaceManager(
        adb, settings=_FakeSettings(), events=_FakeEvents(), sessions={},
        serial_getter=lambda: "SERIAL1", profile_getter=lambda: profile, start_video_pump=_FakePumpTracker(),
    )
    mgr._display_id = "42"
    log = logging.getLogger("test")

    assert await mgr._start_freeform("SERIAL1", "com.app/.Main", (0, 0, 100, 100), log) is False
    assert profile.supports_launch_bounds is False
    starts = [c for c in adb.shell_calls if c.startswith("am start")]
    assert len(starts) == 2 and "--activity-launch-bounds" not in starts[1]


@pytest.mark.asyncio
@pytest.mark.parametrize(("box", "corrected"), [((200, 100, 1115, 1000), True), ((200, 0, 2200, 900), False)])
async def test_a_member_booked_with_a_wrong_stored_scale_is_measured_again_once_it_has_drawn(monkeypatch, box, corrected):
    """Device 2026-12-27: 0.93 (a SurfaceView's scale) was stored as the device's; read back before the app had a surface, every
    window kept it and came out a quarter smaller than its frame. A task too big for the display is shrunk further: no evidence."""
    from app.windows import surfaceflinger_probe
    from app.windows.surfaceflinger_probe import TaskGeometry

    async def drawn_at_70(*_a, **_k):
        return TaskGeometry(render_bounds=box, logical_bounds=box, scale_x=0.7, scale_y=0.7)

    mgr, adb = _workspace_with(_WindowingDaemon(mode=5, box=box), monkeypatch)
    monkeypatch.setattr(surfaceflinger_probe, "probe_omni_geometry", drawn_at_70)
    _member_with_box(mgr, box=(200, 100, 1054, 940))
    mgr.get_task("win-p").render_scale = (0.9333, 0.9333)
    mgr._vd_w, mgr._vd_h = 1920, 1080
    mgr.BOX_HOLD_DELAYS_S, mgr.SCALE_CHECK_FROM_S = (0.0,), 0.0

    await mgr._hold_box_after_start("SERIAL1", "win-p", logging.getLogger("test"))

    assert (mgr.get_task("win-p").render_scale == (0.7, 0.7)) is corrected
    assert mgr.get_task("win-p").bounds == (200, 100, 1054, 940)
    if corrected:
        assert "cmd activity task resize 42 200 100 1420 1300" in adb.shell_calls      # the frame's box, at the true scale
