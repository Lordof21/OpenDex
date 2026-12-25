"""The PC's half of docs/PHONE_APP_PROTOCOL.md, against the examples both phone halves read too."""
import asyncio
import hashlib
import hmac
import json
import re
from pathlib import Path

import pytest

from opendex_remote import protocol
from opendex_remote.protocol import Beat, Motion, Problem, Touch

DOCS = Path(__file__).resolve().parents[3] / "docs"
EXAMPLES = json.loads((DOCS / "phone_app_vectors.json").read_text(encoding="utf-8"))
UP = [example for example in EXAMPLES["vectors"] if example["dir"] == "up"]
DOWN = [example for example in EXAMPLES["vectors"] if example["dir"] == "down"]
SAID = [example for example in UP if "json" in example and "error" not in example]
BUILT = [example for example in DOWN if "hex" in example and "error" not in example]


def read(data: bytes, channel: str | None = "control", ends: bool = True):
    async def run():
        reader = asyncio.StreamReader()
        reader.feed_data(data)
        if ends:
            reader.feed_eof()
        return await asyncio.wait_for(protocol.read_frame(reader, channel), 1)

    return asyncio.run(run())


def understand(kind: int, body: bytes):
    """What a session does with a frame, in the words of the examples."""
    if kind == protocol.JSON:
        return protocol.check(protocol.decode_json(body))
    if kind == protocol.MOTION:
        return {"type": "motion", **Motion.read(body)._asdict()}
    if kind == protocol.TOUCH:
        touch = Touch.read(body)
        fingers = [finger._asdict() for finger in touch.fingers]
        return {"type": "touch", **touch._asdict(), "fingers": fingers}
    if kind == protocol.BEAT:
        return {"type": "beat", **Beat.read(body)._asdict()}
    return {"type": "chunk" if kind == protocol.FILE_CHUNK else "end", "data": body.hex()}


OPTIONAL = {("file.offer", "pick"), ("ping", "at"), ("ping", "heard")}


def outcome(example: dict):
    if "hex" in example:
        data = bytes.fromhex(example["hex"])
    else:
        data = protocol.encode_json(example["json"])
    try:
        frame = read(data, None if example.get("greeting") else example["channel"])
        return "end" if frame is None else understand(*frame) or "ignored"
    except Problem as problem:
        return problem.code


@pytest.mark.parametrize("example", UP, ids=lambda example: example["name"])
def test_what_the_phone_sends(example):
    assert outcome(example) == example.get("error", example.get("expect", example.get("json")))


@pytest.mark.parametrize("example", SAID, ids=lambda example: example["name"])
def test_a_field_that_is_missing_or_of_another_type_drops_the_message(example):
    message = example.get("expect", example["json"])
    for name in message.keys() - {"t"}:
        without = {key: value for key, value in message.items() if key != name}
        if (message["t"], name) in OPTIONAL:
            assert protocol.check(without) == without
        else:
            with pytest.raises(Problem, match="bad_message"):
                protocol.check(without)
        for wrong in ({}, None, [[]], 0.5):
            with pytest.raises(Problem, match="bad_message"):
                protocol.check({**message, name: wrong})


@pytest.mark.parametrize("example", BUILT, ids=lambda example: example["name"])
def test_the_binary_bodies_the_pc_builds(example):
    fields = dict(example["expect"])
    kind = fields.pop("type")
    if kind != "cursor":
        fields["data"] = bytes.fromhex(fields["data"])
    built = {
        "cursor": protocol.cursor,
        "video_config": lambda data, **rest: protocol.video_config(header=data, **rest),
        "video_frame": lambda time, **rest: protocol.video_frame(time_us=time, **rest),
        "image": lambda format, **rest: protocol.image(picture_format=format, **rest),
    }[kind](**fields)
    assert built.hex() == example["hex"]


@pytest.mark.parametrize("example", EXAMPLES["proofs"])
def test_proofs(example):
    given, key = example["proof"], bytes.fromhex(example["key"])
    said = {name: example[name] for name in ("role", "theirs", "ours", "port", "channel")}
    assert protocol.proof(key=key, **said) == given
    assert protocol.verify(given, key=key, **said)
    assert not protocol.verify("", key=key, **said)
    assert not protocol.verify(given, key=bytes(32), **said)
    for other in ({"role": "host"}, {"port": 28122}, {"channel": "file"}, {"theirs": said["ours"]}):
        assert not protocol.verify(given, key=key, **{**said, **other}), other


def test_the_pairing_example_is_what_the_document_describes():
    pairing = EXAMPLES["pairing"]

    def mac(word: str) -> bytes:
        text = f"{word}|{pairing['phone']}|{pairing['pc']}"
        return hmac.digest(bytes.fromhex(pairing["code"]), text.encode(), hashlib.sha256)

    assert mac("pair").hex() == pairing["code_proof"]
    assert f"{int.from_bytes(mac('check')[:4], 'big') % 10_000:04d}" == pairing["digits"]


def test_a_nonce_is_32_hex_digits_and_never_the_same():
    nonces = {protocol.nonce() for _ in range(100)}
    assert len(nonces) == 100 and all(re.fullmatch("[0-9a-f]{32}", nonce) for nonce in nonces)


@pytest.mark.parametrize(
    ("header", "channel"),
    [
        ("0100010001", "control"), ("0100000801", None), ("ffffffffff", "control"),
        ("2000020001", "file"), ("0100000005", "video"),
    ],
)
def test_a_length_is_refused_before_its_body_is_awaited(header, channel):
    with pytest.raises(Problem, match="bad_frame"):
        read(bytes.fromhex(header), channel, ends=False)


def test_the_largest_json_passes():
    for limit, channel in ((protocol.JSON_LIMIT, "control"), (protocol.GREETING_JSON_LIMIT, None)):
        body = b'{"t":"ping","pad":"' + b"x" * (limit - 21) + b'"}'
        assert len(body) == limit
        assert read(protocol.encode(protocol.JSON, body), channel) == (protocol.JSON, body)


def test_the_pc_never_sends_what_the_phone_would_refuse():
    for build in (
        lambda: protocol.encode_json({"t": "windows", "items": "x" * protocol.JSON_LIMIT}),
        lambda: protocol.video_frame(1, 1, 1, True, (0, 0, 1, 1), bytes(protocol.VIDEO_LIMIT)),
        lambda: protocol.image("win:w1", "jpeg", bytes(protocol.IMAGE_LIMIT)),
        lambda: protocol.image("w" * 65, "jpeg", b"x"),
    ):
        with pytest.raises(Problem, match="bad_frame"):
            build()


def test_a_window_title_with_half_a_surrogate_pair_can_still_be_sent():
    _, body = read(protocol.encode_json({"t": "windows", "title": "a\ud83db"}))
    assert protocol.decode_json(body)["title"] == "a?b"


def test_a_line_that_breaks_reads_as_its_end():
    async def run():
        reader = asyncio.StreamReader()
        reader.set_exception(ConnectionResetError())
        return await protocol.read_frame(reader, "control")

    assert asyncio.run(run()) is None


def test_a_problem_has_a_shared_name():
    assert Problem("busy").code == "busy"
    with pytest.raises(ValueError):
        Problem("tired")


def test_constants_and_names_are_the_shared_ones():
    for name, value in EXAMPLES["constants"].items():
        size = name in ("json", "greeting_json", "video", "image", "file")
        ours = getattr(protocol, f"{name.upper()}_LIMIT" if size else name.upper())
        assert (list(ours) if isinstance(ours, tuple) else ours) == value, name
    assert sorted(protocol.CODES) == sorted(EXAMPLES["codes"])
    assert set(protocol.KEY_NAMES) == set(EXAMPLES["keys"])


def test_the_document_lists_the_same_messages_and_constants():
    text = (DOCS / "PHONE_APP_PROTOCOL.md").read_text(encoding="utf-8")

    def first_cells(after: str, before: str) -> list[list[str]]:
        section = text.split(after)[1].split(before)[0]
        rows = re.findall(r"^\| (`.*?) \|(.*)$", section, flags=re.MULTILINE)
        return [[*re.findall(r"`([^`]+)`", names), cells] for names, cells in rows]

    documented = {row[0] for row in first_cells("### Phone → PC", "### PC → phone")}
    assert documented == protocol._FIELDS.keys() - {"hello", "auth"}
    assert documented | {"hello", "auth"} == {e["json"]["t"] for e in SAID}, "a good example each"
    from_pc = {row[0] for row in first_cells("### PC → phone", "### Order")}
    assert from_pc <= {e["json"]["t"] for e in DOWN if "json" in e and "error" not in e}
    for *names, cells in first_cells("## Constants", "## Never"):
        written = re.findall(r"\d[\d,]*\d|\d", cells.split("|")[0])
        shared = [EXAMPLES["constants"][name] for name in names]
        if isinstance(shared[0], int):
            assert [int(number.replace(",", "")) for number in written] == shared, names
