"""The codec of a stream follows what this computer can decode (app/windows/codec_choice.py)."""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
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


# ---------------------------------------------------------------- what the interface is told


@pytest.fixture
def report():
    from app.windows import codec_report, encoder_rescue

    codec_report.reset()
    encoder_rescue.forget()
    told = []
    codec_report.tell = told.append
    yield codec_report, told
    codec_report.reset()
    encoder_rescue.forget()


def test_the_report_names_the_phones_encoders_and_what_each_choice_comes_to(report):
    codec_report, _ = report
    cc.set_decodable(["h265", "h264", "av1"])
    cc.set_encoders({"h264": "hw", "h265": "hw"})     # a phone without an AV1 encoder; that it plays AV1 does not count
    codec_report.phone("known")
    assert codec_report.snapshot() == {
        "phone": "known", "encoders": {"h264": "hw", "h265": "hw"}, "decodable": ["h265", "h264", "av1"],
        "used": {"auto": "h265", "h265": "h265", "h264": "h264", "av1": "h265"},
    }


def test_nothing_is_held_against_a_codec_before_the_phone_has_said(report):
    codec_report, _ = report
    for says in ("none", "asking", "silent"):
        codec_report.phone(says)
        shot = codec_report.snapshot()
        assert (shot["phone"], shot["encoders"], shot["decodable"]) == (says, None, None)
        assert shot["used"] == {"auto": "h265", "h265": "h265", "h264": "h264", "av1": "av1"}


def test_the_interface_is_told_once_per_change(report):
    codec_report, told = report
    codec_report.phone("asking")
    codec_report.phone("asking")
    cc.set_encoders({"h264": "hw"})
    codec_report.phone("known")
    codec_report.changed()
    assert [t["phone"] for t in told] == ["asking", "known"]
    assert told[-1]["used"]["auto"] == "h264"


def test_an_encoder_that_took_the_server_down_is_gone_from_the_report(report):
    from app.windows import encoder_rescue as er

    codec_report, _ = report
    cc.set_encoders({"h264": "hw", "h265": "hw"})
    codec_report.phone("known")
    er.set_known([er.Encoder("h264", "OMX.Exynos.AVC", "hw"), er.Encoder("h264", "c2.android.avc", "sw"), er.Encoder("h265", "OMX.Exynos.HEVC", "hw")])
    er.strike("h265", None)
    shot = codec_report.snapshot()
    assert shot["encoders"] == {"h264": "hw"} and shot["used"]["auto"] == "h264"
    er.strike("h264", None)
    assert codec_report.snapshot()["encoders"] == {"h264": "sw"}


def _manager(answer):
    from app.schemas import DeviceProfile
    from app.windows.window_manager import WindowManager

    manager = WindowManager.__new__(WindowManager)
    manager._profile = DeviceProfile(android_id="a", encoder_limit=8, android_api=36)
    manager.applied = 0

    class _Probe:
        async def probe_video_encoders(self, serial, profile):
            return answer() if callable(answer) else answer

    async def _apply():
        manager.applied += 1

    manager._probe, manager.apply_quality_settings = _Probe(), _apply
    return manager


async def test_a_phone_that_does_not_answer_is_reported_as_silent_and_blocks_nothing(report):
    codec_report, _ = report
    codec_report.phone("asking")
    manager = _manager(None)
    await manager._ask_video_encoders("SER", manager._profile)
    assert codec_report.snapshot()["phone"] == "silent" and manager.applied == 0


async def test_an_answer_that_comes_after_the_phone_was_disconnected_is_dropped(report):
    codec_report, _ = report
    codec_report.phone("asking")

    def _leaves():
        codec_report.phone("none")
        return {"h264": "sw"}

    manager = _manager(_leaves)
    await manager._ask_video_encoders("SER", manager._profile)
    assert codec_report.snapshot()["phone"] == "none" and cc.resolve("auto") == "h265"


def test_the_report_can_be_read(report, tmp_db):
    client = TestClient(create_app())
    body = client.get("/api/v1/system/codecs").json()
    assert set(body) == {"phone", "encoders", "decodable", "used"}
    assert client.post("/api/v1/system/decodable", json={"codecs": ["h264"]}).json()["auto"] == "h264"
    assert client.get("/api/v1/system/codecs").json()["decodable"] == ["h264"]
