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
