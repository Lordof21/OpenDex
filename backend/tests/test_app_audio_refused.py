"""The phone REFUSES an app's capture (GitHub issue #2: a Galaxy S21 FE on Android 16 answers "AudioRecord not initialized").

Every attempt registers and unregisters an audio policy on the phone, and that restarts the app's AudioTrack: the router must not
ask again at every window event, and it must not leave the PC silent when this phone never starts a capture at all."""
import asyncio
import time

from test_app_audio_router import _Harness, _prefs, settle  # noqa: F401 — _prefs: the harness's own autouse fixture

REFUSED = "capture_failed: IllegalStateException: AudioRecord not initialized"


def _asked(h, package):
    return sum(1 for p, route in h.daemon.calls if p == package and route != "phone")


async def _until(condition, timeout=2.0):
    end = time.monotonic() + timeout
    while not condition():
        assert time.monotonic() < end, "timed out"
        await asyncio.sleep(0.005)


async def test_a_refused_capture_is_not_tried_again_at_every_window_event():
    h = _Harness()
    await h.per_app()
    h.daemon.fail["com.music"] = REFUSED
    await h.open("w1", "com.music")
    for i in range(10):                              # windows open and close, focus moves, a handoff starts …
        await h.open(f"x{i}", f"com.other{i}")
    assert _asked(h, "com.music") == 1
    assert h.bus.states("com.music")[-1]["error"] == REFUSED
    await h.router.shutdown()


async def test_a_busy_audio_server_gets_its_second_chance():
    h = _Harness()
    h.router.REFUSED_RETRY_S = (0.02, 0.02)
    await h.per_app()
    h.daemon.fail["com.music"] = REFUSED
    await h.open("w1", "com.music")
    h.daemon.fail.clear()                            # the last session let go of the input
    await _until(lambda: (h.bus.states("com.music") or [{}])[-1].get("live_route") == "pc")
    assert h.router.mode == "per_app" and _asked(h, "com.music") == 2
    await h.router.shutdown()


async def test_a_phone_that_refuses_every_capture_gets_the_single_stream():
    h = _Harness()
    h.router.REFUSED_RETRY_S = (0.02, 0.02)
    await h.per_app()
    h.daemon.fail["com.music"] = REFUSED
    await h.open("w1", "com.music")
    await _until(lambda: h.router.mode == "legacy")
    h.resume.assert_awaited_once()                   # the session stream plays on the PC
    assert _asked(h, "com.music") == 3

    await h.bus.emit("device_daemon_connected")      # a reconnect does not start the same round again
    await settle(h.router)
    assert h.router.mode == "legacy" and _asked(h, "com.music") == 3

    await h.router.on_device_unbound()               # another phone starts from the beginning
    h.daemon.fail.clear()
    await h.per_app()
    await h.router.shutdown()


async def test_one_refused_app_among_others_keeps_the_others_per_app():
    h = _Harness()
    h.router.REFUSED_RETRY_S = (0.02, 0.02)
    await h.per_app()
    await h.open("w1", "com.works")
    h.daemon.fail["com.music"] = REFUSED
    await h.open("w2", "com.music")
    await _until(lambda: _asked(h, "com.music") == 3)
    await asyncio.sleep(0.05)
    assert h.router.mode == "per_app" and _asked(h, "com.music") == 3
    await h.router.set_prefs("com.music", route="pc")        # the user asks: one more try, now
    assert _asked(h, "com.music") == 4
    await h.router.shutdown()
