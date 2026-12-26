"""The phone's screen off while its picture is shown on the PC, with the daemon's own classes (see test_java_audio_capture.py for what it needs)."""
from test_java_audio_capture import capture, pytestmark  # noqa: F401


def test_the_panel_goes_dark_and_the_display_behind_it_keeps_running(capture):  # noqa: F811
    """requestDisplayPower stops the display itself: the mirror froze on its last picture (scrcpy #5530, NectarLink #683)."""
    line = capture(harness="ScreenOffHarness")
    assert "off=panel display=true panels={panel11=0, panel22=0}" in line
    assert "on: display=true panels={panel11=2, panel22=2}" in line


def test_android_14_is_not_put_to_sleep_instead(capture):  # noqa: F811
    """Android 14 has no requestDisplayPower and hides the tokens: "screen off" ended as the sleep key, which locks the phone."""
    assert "off=panel display=true" in capture("-Dfake.no_display_power=true", harness="ScreenOffHarness")


def test_a_phone_that_keeps_its_panels_to_itself_still_goes_dark_and_comes_back(capture):  # noqa: F811
    line = capture("-Dfake.panel_refused=true", harness="ScreenOffHarness")
    assert "off=display_manager display=false" in line and "on: display=true" in line
