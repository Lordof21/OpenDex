"""The backend's side of the clipboard off Windows (app/clipboard/shell_pc.py) against a stand-in for the desktop shell."""
import json
import socket
import sys
import threading

import pytest

if sys.platform == "win32":
    pytest.skip("Unix sockets; Windows has its own clipboard code", allow_module_level=True)

from app.clipboard import shell_pc


class Shell:
    def __init__(self, path):
        self.held, self.kind, self.count, self.private = b"", "none", 1, False
        self.server = socket.socket(socket.AF_UNIX)
        self.server.bind(str(path))
        self.server.listen()
        threading.Thread(target=self.run, daemon=True).start()

    def run(self):
        while True:
            try:
                peer, _ = self.server.accept()
            except OSError:
                return
            stream = peer.makefile("rwb")
            while line := stream.readline():
                ask = json.loads(line)
                body = stream.read(ask["len"])
                if ask["op"] == "sequence":
                    head, data = {"value": self.count}, b""
                elif ask["op"] == "read":
                    head, data = {"kind": self.kind, "private": self.private}, self.held
                else:
                    self.held, self.kind, self.count = body, ask["op"].removeprefix("write_"), self.count + 1
                    head, data = {}, b""
                stream.write(json.dumps({"ok": True, "len": len(data), **head}).encode() + b"\n" + data)
                stream.flush()


@pytest.fixture
def link(tmp_path, monkeypatch):
    monkeypatch.setattr(shell_pc, "_link", shell_pc._Link(tmp_path / "s.sock"))
    monkeypatch.setattr(shell_pc, "_last_sequence", 0)
    return tmp_path / "s.sock"


def test_text_and_pictures_round_trip(link):
    Shell(link)
    before = shell_pc.sequence()
    shell_pc.write_text("Merhaba ğüşİ\r\nikinci")
    got = shell_pc.read()
    assert (got.kind, got.data.decode()) == ("text", "Merhaba ğüşİ\nikinci") and shell_pc.sequence() == before + 1
    shell_pc.write_image(b"\x89PNG" + bytes(200_000))
    assert shell_pc.read().kind == "image" and len(shell_pc.read().data) == 200_004


def test_without_a_shell_the_clipboard_is_empty_and_still(link):
    assert shell_pc.sequence() == 0 and shell_pc.read().kind == "none"
    with pytest.raises(OSError):
        shell_pc.write_text("x")
