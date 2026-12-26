"""The codec of a stream follows what this computer can decode (app/windows/codec_choice.py)."""
import pytest

from app.windows import codec_choice as cc


@pytest.fixture(autouse=True)
def fresh():
    cc.reset()
    yield
    cc.reset()


def test_before_the_interface_has_spoken_nothing_changes():
    assert [cc.resolve(c) for c in ("auto", None, "h264", "av1")] == ["h265", "h265", "h264", "av1"]


def test_auto_is_the_best_that_decodes_and_a_choice_that_does_not_is_replaced():
    assert cc.set_decodable(["h264", "av1"]) is True
    assert [cc.resolve(c) for c in ("auto", "h265", "av1")] == ["h264", "h264", "av1"]
    assert cc.set_decodable(["h264", "av1"]) is False


def test_an_empty_or_unknown_list_is_ignored():
    assert cc.set_decodable([]) is False and cc.set_decodable(["vp9"]) is False
    assert cc.resolve("auto") == "h265"


# ---------------------------------------------------------------- what the phone encodes


LISTING = """[server] INFO: Device: [samsung] samsung SM-A155F (Android 14)
[server] INFO: List of video encoders:
    --video-codec=h264 --video-encoder=c2.mtk.avc.encoder             (hw) [vendor]
    --video-codec=h264 --video-encoder=OMX.google.h264.encoder        (sw) (alias for c2.android.avc.encoder)
    --video-codec=h265 --video-encoder=c2.android.hevc.encoder        (sw)
"""


def test_the_phones_own_list_is_read():
    from app.device.capability_probe import parse_video_encoders

    assert parse_video_encoders(LISTING) == {"h264": "hw", "h265": "sw"}
    old = "    --video-codec=h264 --video-encoder=OMX.google.h264.encoder\n    --video-codec=h265 --video-encoder=OMX.qcom.video.encoder.hevc\n"
    assert parse_video_encoders(old) == {"h264": "sw", "h265": "hw"}
    assert parse_video_encoders("Aborted") == {}


def test_auto_takes_a_codec_that_the_phone_encodes_in_hardware():
    assert cc.set_encoders({"h264": "hw", "h265": "sw"}) is True
    assert cc.resolve("auto") == "h264"
    assert cc.resolve("h265") == "h265"               # the user's own choice stands: the phone can, slowly
    assert cc.resolve("av1") == "h264"                # it cannot at all
    cc.set_encoders({"h264": "hw", "h265": "hw"})
    assert cc.resolve("auto") == "h265"


def test_both_sides_count():
    cc.set_encoders({"h264": "sw", "h265": "hw"})
    cc.set_decodable(["h264"])                        # this computer decodes nothing else
    assert cc.resolve("auto") == "h264"


def test_an_unknown_phone_changes_nothing():
    assert cc.set_encoders(None) is False and cc.set_encoders({}) is False
    assert cc.resolve("auto") == "h265"


async def test_the_phone_is_asked_once_and_with_a_file_of_its_own(tmp_path):
    from app.config import Settings
    from app.device.capability_probe import CapabilityProbe
    from app.schemas import DeviceProfile
    from app.storage import settings_db

    await settings_db.init(tmp_path / "s.db")
    asked = []

    class _Adb:
        async def push(self, local, remote, serial=None): ...

        async def shell(self, command, serial=None, timeout_s=20.0):
            asked.append(command)
            return LISTING

    probe = CapabilityProbe(_Adb(), None, Settings())
    profile = DeviceProfile(android_id="a", encoder_limit=8, android_api=34)
    assert await probe.probe_video_encoders("SER", profile) == {"h264": "hw", "h265": "sw"}
    assert "list_encoders=true" in asked[0] and "opendex-scrcpy-server.jar" not in asked[0]
    again = await settings_db.get_device_profile("a")
    assert await probe.probe_video_encoders("SER", again) == {"h264": "hw", "h265": "sw"} and len(asked) == 1
