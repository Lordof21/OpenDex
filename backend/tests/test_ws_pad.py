"""/ws/pad: the page says where the pointer is, the pad's fingers land there."""
from types import SimpleNamespace
from unittest.mock import AsyncMock

from fastapi import FastAPI
from starlette.testclient import TestClient

from app.api.websockets import ws_router
from app.input.pad_hand import PadAim


class _Control:
    def __init__(self):
        self.sent = []

    async def send(self, payload):
        self.sent.append(payload)


def test_from_the_page_to_the_app():
    control = _Control()
    claims = []
    session = SimpleNamespace(control=control, display_w=1000, display_h=700, target_display_w=1000, dpi=200)
    app = FastAPI()
    app.include_router(ws_router)
    app.state.ctx = ctx = SimpleNamespace(
        window_manager=SimpleNamespace(get_session=lambda window: session if window == "w" else None),
        pad_aim=PadAim(), event_bus=SimpleNamespace(emit=AsyncMock()),
        three_fingers=SimpleNamespace(claim=lambda owner, phones: claims.append(set(phones))))
    with TestClient(app) as client, client.websocket_connect("/ws/pad") as pad:
        assert pad.receive_json() == {"aimed": False}
        with client.websocket_connect("/ws/input/w") as page:
            page.send_json({"type": "aim", "x": 400, "y": 300, "s": 1})
            assert pad.receive_json() == {"aimed": True}
            pad.send_json({"t": "scroll", "g": 1, "x": 0, "y": "nonsense"})
            pad.send_json({"t": "scroll", "g": 2, "x": 0, "y": -2})
            pad.send_json({"t": "act", "act": "smaller"})
            pad.send_json({"t": "act", "act": "format"})
            pad.send_json({"t": "own", "phones": ["a1"]})
            pad.send_json({"t": "end"})
            page.send_json({"type": "aim_off"})
            assert pad.receive_json() == {"aimed": False}
            session.control = None                     # being rebuilt: where the pointer is stays news
            for kind, aimed in (("aim", True), ("aim_off", False)):
                page.send_json({"type": kind, "x": 400, "y": 300, "s": 1})
                assert pad.receive_json() == {"aimed": aimed}
            session.control = control
            page.send_json({"type": "pinch", "g": 1, "x": 400, "y": 300, "s": 1, "log": 0.3})
        # The page has gone in the middle of a pinch: its fingers go too.
    assert [payload[1] for payload in control.sent].count(0) == [payload[1] for payload in control.sent].count(1) == 3
    ctx.event_bus.emit.assert_awaited_once_with("pad_shortcut", window_id="w", act="smaller")
    assert claims == [{"a1"}, set()], "and with the line the claim ends"
