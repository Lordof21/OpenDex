"""Encoder limit probe + cache behavior (query, don't guess)."""
from app.config import Settings
from app.device.capability_probe import CapabilityProbe, parse_concurrent_instances
from app.device.adb import AdbError

SAMPLE_XML = """
<MediaCodecs>
  <MediaCodec name="c2.qti.avc.encoder" type="video/avc">
    <Limit name="concurrent-instances" max="13" />
  </MediaCodec>
  <MediaCodec name="c2.qti.hevc.encoder" type="video/hevc">
    <Limit name="concurrent-instances" max="6" />
  </MediaCodec>
</MediaCodecs>
"""


class TestXmlParsing:
    def test_reads_avc_limit(self):
        assert parse_concurrent_instances(SAMPLE_XML, "video/avc") == 13

    def test_ignores_other_codecs(self):
        assert parse_concurrent_instances(SAMPLE_XML, "video/hevc") == 6

    def test_missing_codec_returns_none(self):
        assert parse_concurrent_instances(SAMPLE_XML, "video/av01") is None

    def test_garbage_returns_none(self):
        assert parse_concurrent_instances("<xml>nothing here</xml>") is None


class _StubAdb:
    def __init__(self, xml: str | None):
        self._xml = xml
        self.shell_calls = 0

    async def shell(self, cmd: str, serial=None, timeout_s=20.0) -> str:
        self.shell_calls += 1
        if self._xml is None:
            raise AdbError([cmd], 1, "No such file")
        return self._xml


class _StubDevices:
    async def get_android_version(self, serial: str) -> int:
        return 34


def _probe(adb) -> CapabilityProbe:
    return CapabilityProbe(adb, _StubDevices(), Settings(FALLBACK_ENCODER_LIMIT=2))


async def test_probe_reads_oem_published_value():
    probe = _probe(_StubAdb(SAMPLE_XML))
    assert await probe.probe_encoder_limit("SER") == 13


async def test_probe_falls_back_when_oem_hides_the_value():
    probe = _probe(_StubAdb(None))
    assert await probe.probe_encoder_limit("SER") == 2


async def test_probe_runs_once_then_serves_from_cache(tmp_db):
    adb = _StubAdb(SAMPLE_XML)
    probe = _probe(adb)

    first = await probe.get_or_probe("SER", "android-123")
    calls_after_probe = adb.shell_calls
    second = await probe.get_or_probe("SER", "android-123")

    assert first.encoder_limit == second.encoder_limit == 13
    assert adb.shell_calls == calls_after_probe  # no re-probe for a known device
    assert first.android_api == 34


# ---------------------------------------------------------------- what is known about a phone is not lost at its next connection


async def _known(**fields):
    from app.schemas import DeviceProfile
    from app.storage import settings_db

    await settings_db.save_device_profile("android-123", DeviceProfile(android_id="android-123", android_api=34, **fields))


async def test_a_measured_encoder_limit_survives_the_next_connection(tmp_db):
    """The stress test found 5; the phone's own file says 13."""
    await _known(encoder_limit=5, encoder_limit_verified=True)
    profile = await _probe(_StubAdb(SAMPLE_XML)).get_or_probe("SER", "android-123")
    assert (profile.encoder_limit, profile.encoder_limit_verified) == (5, True)


async def test_a_low_estimate_is_asked_again_and_the_rest_stays(tmp_db):
    await _known(encoder_limit=4, keyboard_layout_configured=True, freeform_scale=0.7, supports_launch_bounds=False)
    profile = await _probe(_StubAdb(SAMPLE_XML)).get_or_probe("SER", "android-123")
    assert profile.encoder_limit == 13
    assert (profile.keyboard_layout_configured, profile.freeform_scale, profile.supports_launch_bounds) == (True, 0.7, False)


async def test_one_late_resize_does_not_take_the_smooth_resize_away_for_good(tmp_db):
    await _known(encoder_limit=16, flex_display_supported=False)
    profile = await _probe(_StubAdb(SAMPLE_XML)).get_or_probe("SER", "android-123")
    assert profile.flex_display_supported is None                 # untried again, on this connection


async def test_a_confirmed_smooth_resize_stays_confirmed(tmp_db):
    await _known(encoder_limit=16, flex_display_supported=True)
    assert (await _probe(_StubAdb(SAMPLE_XML)).get_or_probe("SER", "android-123")).flex_display_supported is True
