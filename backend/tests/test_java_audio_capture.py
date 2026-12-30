"""Per-app audio on a phone that refuses the record (GitHub issue #2), with the daemon's OWN classes.

AudioRouter, SystemContext, ShellContext and MixRecorder are compiled as they are and run on this computer against the real framework
classes; java/test/capture/fakes stands in for the parts that are native on a phone. The pretended recorder works out who is asking as
AOSP does (Android 13 to 16) and refuses anybody but the shell, as Android 16 does.

Needs a JDK and the framework jar (compile and run time), which is not in the repository:
    curl -LO https://repo1.maven.org/maven2/org/robolectric/android-all/16-robolectric-13921718/android-all-16-robolectric-13921718.jar
    OPENDEX_ANDROID_ALL=<that file> python -m pytest tests/test_java_audio_capture.py
"""
import os
import shutil
import subprocess
from pathlib import Path

import pytest

JAVA = Path(__file__).resolve().parent.parent / "java"
FRAMEWORK = os.environ.get("OPENDEX_ANDROID_ALL", "")

pytestmark = pytest.mark.skipif(
    shutil.which("javac") is None or shutil.which("java") is None or not Path(FRAMEWORK).is_file(),
    reason="no JDK, or OPENDEX_ANDROID_ALL does not name the framework jar",
)


def _javac(out, classpath, sources):
    out.mkdir()
    done = subprocess.run(
        ["javac", "-nowarn", "-encoding", "UTF-8", "-cp", os.pathsep.join(map(str, classpath)), "-d", str(out), *map(str, sources)],
        capture_output=True, text=True,
    )
    assert done.returncode == 0, done.stderr
    return out


@pytest.fixture(scope="module")
def capture(tmp_path_factory):
    build = tmp_path_factory.mktemp("java-capture")
    stubs = _javac(build / "stubs", [FRAMEWORK], (JAVA / "stubs").rglob("*.java"))
    ours = _javac(build / "ours", [stubs, FRAMEWORK], (JAVA / "src").rglob("*.java"))
    fakes = _javac(build / "fakes", [ours, FRAMEWORK], (JAVA / "test" / "capture").rglob("*.java"))

    def run(*settings, harness="AudioCaptureHarness"):
        classpath = os.pathsep.join(map(str, (fakes, ours, FRAMEWORK)))      # the fakes first: they hide the native classes
        phone = [s for s in settings if s.startswith("-D")]
        out = subprocess.run(["java", *phone, "-cp", classpath, f"com.opendex.tools.{harness}", *(s for s in settings if s not in phone)],
                             capture_output=True, text=True, timeout=60)
        line = next((ln for ln in out.stdout.splitlines() if ln.startswith("RESULT ")), None)
        assert line is not None, out.stdout + out.stderr
        return line

    return run


def test_the_shell_asks_as_the_shell_and_the_app_is_heard(capture):
    line = capture()
    assert "heard=true error=- tried=[sink/com.android.shell/ok]" in line
    assert "left_open=0 policies=1/1" in line


def test_an_input_that_the_last_capture_still_holds_is_tried_once_more(capture):
    assert "heard=true error=- tried=[sink/com.android.shell/refused, sink/com.android.shell/ok]" in capture("busy=1")


@pytest.mark.parametrize("phone", ["only_with_context=1", "no_sink=1"])
def test_a_phone_that_refuses_the_frameworks_way_gets_the_record_with_a_context(capture, phone):
    line = capture(phone)
    assert "heard=true error=-" in line and "context/com.android.shell/ok]" in line
    assert "left_open=0 policies=1/1" in line


def test_a_record_of_the_microphone_is_never_accepted(capture):
    """Source 1 is MIC: a phone that hands that out must give silence and an error, not the room."""
    line = capture("only_with_context=1", "built_source=1")
    assert "heard=false" in line and "context: wrong source 1" in line
    assert "left_open=0 policies=1/1" in line


def test_a_phone_that_refuses_every_way_says_why_and_is_left_clean(capture):
    line = capture("busy=99")
    assert "heard=false" in line and "error=sink: not initialized; sink_again: not initialized; context: " in line
    assert "left_open=0 policies=1/1" in line            # no record held, the policy released: the app is audible on the phone


@pytest.mark.parametrize("before", [[], ["gone"], ["no_descriptor"], ["gone", "no_descriptor", "gone"]])
def test_one_bad_connection_does_not_end_the_audio_channel(capture, before):
    """The accept loop used to end with the first exception: no app was heard again until the daemon was started anew."""
    assert capture(*before, harness="AudioChannelHarness") == "RESULT heard=true"


def test_notification_listener_uses_modern_sdk_without_mutating_system_context(capture):
    assert capture("-Dfake.sdk=37", harness="NotificationContextHarness") == (
        "RESULT target=37 system=0 package=android sdk=37"
    )
