"""Whatever a phone sends, the remote control answers with one of its own problems, and a file's name stays a name."""
import asyncio
import json
import unicodedata

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from opendex_remote.files import LONGEST_NAME, safe_name
from opendex_remote.protocol import _ASKED, _FIELDS, HEAD_SIZE, Beat, Motion, Problem, Touch, check, decode_json, read_frame

ANY = settings(max_examples=300, deadline=None)
VALUES = st.recursive(
    st.none() | st.booleans() | st.integers() | st.floats() | st.text(max_size=30),
    lambda inner: st.lists(inner, max_size=4) | st.dictionaries(st.text(max_size=12), inner, max_size=4), max_leaves=12,
)


def _or_problem(ask):
    try:
        return ask()
    except Problem:
        return None


async def _frame(data, channel):
    reader = asyncio.StreamReader()
    reader.feed_data(data)
    reader.feed_eof()
    return await read_frame(reader, channel)


@pytest.mark.parametrize("channel", [None, "control", "file"])
@ANY
@given(st.binary(max_size=200) | st.builds(lambda kind, body: bytes([kind]) + len(body).to_bytes(4, "big") + body, st.integers(0, 40), st.binary(max_size=120)))
def test_any_bytes_as_a_frame(channel, data):
    frame = _or_problem(lambda: asyncio.run(_frame(data, channel)))
    if frame is not None:
        kind, body = frame
        assert data.startswith(bytes([kind]) + len(body).to_bytes(HEAD_SIZE - 1, "big") + body)


@ANY
@given(st.binary(max_size=80) | VALUES.map(lambda value: json.dumps(value).encode()))
def test_any_bytes_as_a_message(body):
    message = _or_problem(lambda: decode_json(body))
    assert message is None or isinstance(message["t"], str)


@pytest.mark.parametrize("channel, fields", [("control", _FIELDS), ("host", _ASKED)])
@ANY
@given(st.data())
def test_any_values_in_a_known_message(channel, fields, data):
    name = data.draw(st.sampled_from(sorted(fields)))
    message = {"t": name} | data.draw(st.dictionaries(st.sampled_from(sorted(fields[name]) or ["x"]), VALUES, max_size=8))
    clean = _or_problem(lambda: check(message, channel))
    assert clean is None or set(clean) <= {"t", *fields[name]}


@pytest.mark.parametrize("read", [Motion.read, Touch.read, Beat.read])
@ANY
@given(st.binary(max_size=140))
def test_any_bytes_as_a_movement(read, body):
    _or_problem(lambda: read(body))


@ANY
@given(st.text(max_size=400) | st.text(alphabet="CONPRNAUXLT19.:/\\ \u202e\x00ü", max_size=40))
def test_any_name_of_a_file(name):
    safe = safe_name(name)
    assert safe and len(safe) <= LONGEST_NAME
    assert not set(safe) & set('<>:"/\\|?*') and not safe.endswith((".", " "))
    assert not any(unicodedata.category(char) in ("Cc", "Cs") or char in "\u202e\u2066" for char in safe)
