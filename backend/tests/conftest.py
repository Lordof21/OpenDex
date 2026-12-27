import asyncio
import os
import sys
import tempfile
from pathlib import Path

import pytest

BACKEND_ROOT = Path(__file__).resolve().parent.parent
TESTS_ROOT = Path(__file__).resolve().parent
if str(TESTS_ROOT) not in sys.path:
    sys.path.insert(0, str(TESTS_ROOT))
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

# Starlette's TestClient sends `Host: testserver`; the origin guard only answers loopback names in production.
os.environ.setdefault("OPENDEX_ALLOWED_HOSTS", '["127.0.0.1", "::1", "localhost", "testserver"]')
# A fixed API token for the suite (never the developer's ~/.opendex/api-token); TestClient presents it by default.
TEST_API_TOKEN = "test-token-" + "0123456789abcdef" * 2
os.environ.setdefault("OPENDEX_API_TOKEN", TEST_API_TOKEN)
# "auto" would pick the patched scrcpy-server once vendor/ has it and change every spawned command line; the suite
# stays on today's behaviour, and the flavor tests (test_opendex_server.py) ask for what they test explicitly.
os.environ.setdefault("OPENDEX_SCRCPY_SERVER_FLAVOR", "upstream")
# The suite never asks GitHub for releases (the update checker has its own tests with a fake transport) and never writes the
# developer's ~/.opendex/update-state.json.
os.environ.setdefault("OPENDEX_UPDATE_CHECK", "0")
os.environ.setdefault("OPENDEX_UPDATE_STATE_FILE", str(Path(tempfile.mkdtemp(prefix="opendex-tests-upd-")) / "update-state.json"))
# create_app() creates the daemon key file on first use; the suite must not leave one in the developer's home.
os.environ.setdefault(
    "OPENDEX_DAEMON_TOKEN_FILE", str(Path(tempfile.mkdtemp(prefix="opendex-tests-")) / "daemon-token")
)

from app.config import Settings  # noqa: E402
from app.storage import settings_db  # noqa: E402

# No test talks to a real adb: on a developer's PC it is there (and so is their phone), on a runner it is not. What starts it gets the
# answer of a PC without one. A test that wants an adb puts its own fake over `create_subprocess_exec`.
_create_subprocess_exec = asyncio.create_subprocess_exec


async def _no_adb(*command, **kwargs):
    if Path(str(command[0])).stem.lower() == "adb":
        raise FileNotFoundError("adb (tests start none, see conftest.py)")
    return await _create_subprocess_exec(*command, **kwargs)


asyncio.create_subprocess_exec = _no_adb

# Tests must be hermetic regardless of a developer's local backend/.env (e.g.
# OPENDEX_ENABLE_FLEX_DISPLAY=true, set for manual real-device testing) —
# every bare Settings() constructed across this suite is meant to get the
# documented, code-level defaults, never whatever a contributor happens to
# have on disk locally. pydantic-settings resolves env_file relative to CWD,
# and pytest's CWD is this same backend/ directory, so without this a local
# .env silently changes what "default Settings()" means inside every test.
Settings.model_config["env_file"] = None


@pytest.fixture
async def tmp_db(tmp_path):
    await settings_db.init(tmp_path / "settings.db")
    yield


@pytest.fixture(autouse=True)
def _no_settings_db_outlives_its_test():
    """`settings_db.init` sets a module-global path. A test that initialised a database must not leave it behind for the
    NEXT test (which would then read — and write — another test's rows, e.g. the Workspace's remembered placements)."""
    yield
    settings_db._db_path = None


@pytest.fixture(autouse=True)
def _no_site_answer_outlives_its_test():
    """A browser site's measured "does the other identity get another page?" answer is kept per site (cdp_refresh.variants._site_variants):
    one test's measurement must not decide the next test's tab."""
    from app.windows import cdp_refresh

    cdp_refresh.variants._site_variants.clear()
    yield
    cdp_refresh.variants._site_variants.clear()


@pytest.fixture(autouse=True)
def _no_tab_watcher_outlives_its_test():
    """A browser's tab watcher is registered per package in a module-global (cdp_refresh.common._active_watchers) and keeps reconnecting until it
    is stopped. One a test started and left behind belongs to that test's event loop, which is closed by now: the next test in the same
    worker that stops every watcher (`close_all` -> `release_all_browser_watchers`) then failed with "Event loop is closed" — a different
    test each run, depending on how the workers were filled."""
    from app.windows import cdp_refresh

    yield
    cdp_refresh.common._active_watchers.clear()
    cdp_refresh.common._closing_watchers.clear()


@pytest.fixture(autouse=True)
def _no_background_workspace_arrival_check(monkeypatch):
    """A task that joins the Workspace is re-checked a second or two later by a background task (WindowManager.
    _guard_workspace_arrival). Tests that do not exercise it must not leave a sleeping task behind; the ones that do set
    `WORKSPACE_ARRIVAL_CHECKS_S` themselves."""
    from app.windows.window_manager import WindowManager

    monkeypatch.setattr(WindowManager, "WORKSPACE_ARRIVAL_CHECKS_S", ())


@pytest.fixture(autouse=True)
def _test_client_presents_the_api_token(monkeypatch):
    """Every /api and /ws call needs the bearer token (app/api/auth.py). Tests exercise routes, not the lock — the
    client sends it by default; tests of the lock itself drop it with `client.headers.pop("Authorization")`."""
    from starlette.testclient import TestClient

    original_init = TestClient.__init__

    def init_with_token(self, *args, **kwargs):
        headers = dict(kwargs.pop("headers", None) or {})
        if not any(k.lower() == "authorization" for k in headers):
            headers["Authorization"] = f"Bearer {os.environ['OPENDEX_API_TOKEN']}"
        original_init(self, *args, headers=headers, **kwargs)

    monkeypatch.setattr(TestClient, "__init__", init_with_token)
