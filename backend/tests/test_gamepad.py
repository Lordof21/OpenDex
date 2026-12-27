"""The controller that the phone sees (app/input/gamepad.py) and its way through /ws/input."""
import struct

import pytest
from starlette.testclient import TestClient

from app.input import gamepad
from app.input.gamepad import PadState, report

from .test_ws_input import _CaptureControl, _FakeSession, _make_app


def _fields(state: PadState):
    return struct.unpack("<HHHHHHHB", report(state))


def test_at_rest_everything_is_in_the_middle():
    assert _fields(PadState()) == (0x8000, 0x8000, 0x8000, 0x8000, 0, 0, 0, 0)
    assert len(report(PadState())) == 15


def test_sticks_and_triggers_reach_their_ends_and_no_further():
    assert _fields(PadState(x=-5, y=5, rx=-1, ry=1, lt=9, rt=-9))[:6] == (1, 0xFFFF, 1, 0xFFFF, 0x7FFF, 0)


@pytest.mark.parametrize("button, bit", [(0, 0x01), (1, 0x02), (2, 0x08), (3, 0x10), (4, 0x40), (5, 0x80), (8, 0x400), (9, 0x800), (10, 0x2000), (11, 0x4000), (16, 0x1000)])
def test_each_standard_button_is_the_xbox_button_android_expects(button, bit):
    assert _fields(PadState(buttons=1 << button))[6] == bit


def test_triggers_are_axes_not_buttons():
    assert _fields(PadState(buttons=1 << 6 | 1 << 7))[6] == 0


@pytest.mark.parametrize("pressed, hat", [((12,), 1), ((12, 15), 2), ((15,), 3), ((15, 13), 4), ((13,), 5), ((13, 14), 6), ((14,), 7), ((14, 12), 8), ((12, 13), 0), ((14, 15), 0)])
def test_the_direction_pad_is_a_hat_that_opposite_directions_leave_at_rest(pressed, hat):
    assert _fields(PadState(buttons=sum(1 << n for n in pressed)))[7] == hat


def test_the_create_message_is_laid_out_as_the_server_reads_it():
    raw = gamepad.serialize_create()
    kind, pad_id, vendor, product, name_len = struct.unpack_from("!BHHHB", raw)
    name = raw[8:8 + name_len]
    (size,) = struct.unpack_from("!H", raw, 8 + name_len)
    descriptor = raw[10 + name_len:]
    assert (kind, pad_id, vendor, product) == (12, 3, 0x045E, 0x028E)
    assert name.startswith(b"Microsoft") and size == len(descriptor)
    assert descriptor[:4] == b"\x05\x01\x09\x05" and descriptor[-2:] == b"\xc0\xc0"


def test_the_descriptor_describes_exactly_the_report():
    """Size × count of every input item, added up, is the 15 bytes that are sent (the hat's 4 bits are padded by the kernel)."""
    bits, size, count, at = 0, 0, 0, 0
    raw = gamepad._DESCRIPTOR
    while at < len(raw):
        head = raw[at]
        length = (0, 1, 2, 4)[head & 3]
        value = int.from_bytes(raw[at + 1:at + 1 + length], "little")
        at += 1 + length
        if head & 0xFC == 0x74:
            size = value
        elif head & 0xFC == 0x94:
            count = value
        elif head & 0xFC == 0x80:
            bits += size * count
    assert (bits + 7) // 8 == 15


class _Server:
    def __init__(self, android=17, allowed=True):
        self.android_release, self.allowed, self.asked = android, allowed, 0

    async def may_open_uhid(self):
        self.asked += 1
        return self.allowed


def _play(server, *messages, answers=1):
    control = _CaptureControl()
    session = _FakeSession(control)
    session.server = server
    got = []
    with TestClient(_make_app({"w": session})).websocket_connect("/ws/input/w") as ws:
        for message in messages:
            ws.send_json(message)
        got = [ws.receive_json() for _ in range(answers)]
        ws.close()
    return [p[0] for p in control.sent], got, control


def test_the_first_state_makes_the_pad_and_the_end_of_the_line_takes_it_away():
    kinds, answers, _ = _play(_Server(), {"type": "pad", "b": 1}, {"type": "pad", "b": 1}, {"type": "pad", "b": 0})
    assert kinds == [12, 13, 13, 14]              # the state that did not change is not sent again
    assert answers == [{"pad": "ready"}]


def test_losing_the_focus_lets_go_of_everything_and_keeps_the_pad():
    kinds, _, control = _play(_Server(), {"type": "pad", "b": 1, "x": 1}, {"type": "release_all"}, {"type": "pad", "b": 2})
    assert kinds == [12, 13, 13, 13, 14]
    assert control.sent[2][5:] == report(PadState())


def test_a_phone_that_forbids_it_is_never_sent_a_pad():
    """The server would end on the refused /dev/uhid, and the window with it."""
    kinds, answers, _ = _play(_Server(allowed=False), {"type": "pad", "b": 1}, {"type": "pad", "b": 0}, {"type": "pad_off"})
    assert kinds == [] and answers == [{"pad": "denied"}]


def test_before_android_15_the_pad_would_go_to_the_phones_own_screen():
    server = _Server(android=14)
    kinds, answers, _ = _play(server, {"type": "pad", "b": 1})
    assert kinds == [] and answers == [{"pad": "old_android"}] and server.asked == 0


async def test_a_rebuilt_window_gets_its_pad_again():
    pad, first, second = gamepad.Gamepad(), _CaptureControl(), _CaptureControl()
    session = _FakeSession(first)
    session.server = _Server()
    await pad.update(session, PadState(buttons=1))
    session.control = second
    await pad.update(session, PadState(buttons=1))
    assert [p[0] for p in second.sent] == [12, 13]


def test_nonsense_is_dropped_and_the_line_stays_open():
    kinds, _, _ = _play(_Server(), {"type": "pad", "x": "left"}, {"type": "pad", "b": 1})
    assert kinds == [12, 13, 14]
