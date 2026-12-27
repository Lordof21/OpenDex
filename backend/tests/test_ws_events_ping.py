"""/ws/events ping→pong: arayüz HUD'ındaki RTT'nin GERÇEK ölçümü için (HTTP gidiş-dönüşü
olmadan, açık olay soketi üzerinden). İstemci `t` damgasını yollar, backend AYNEN geri
yansıtır; süreyi istemci kendi saatiyle ölçer — backend saatine güvenilmez."""
from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import create_app


def _client() -> TestClient:
    # `with` YOK: lifespan (cihaz keşfi, mdns…) başlatılmaz.
    return TestClient(create_app())


def test_ping_is_echoed_back_with_id_and_timestamp_untouched():
    with _client().websocket_connect("/ws/events") as ws:
        ws.send_json({"type": "ping", "id": 41, "t": 12345.678})
        reply = ws.receive_json()
    assert reply == {"type": "pong", "id": 41, "t": 12345.678}


def test_pings_are_answered_in_order_and_do_not_disturb_other_messages():
    with _client().websocket_connect("/ws/events") as ws:
        for i in range(3):
            ws.send_json({"type": "ping", "id": i, "t": float(i)})
        ids = [ws.receive_json()["id"] for _ in range(3)]
    assert ids == [0, 1, 2]


def test_a_ping_without_id_still_gets_a_pong():
    with _client().websocket_connect("/ws/events") as ws:
        ws.send_json({"type": "ping"})
        reply = ws.receive_json()
    assert reply["type"] == "pong" and reply["id"] is None


def test_a_broken_message_does_not_cost_the_connection():
    with _client().websocket_connect("/ws/events") as ws:
        ws.send_text("{not json")
        ws.send_text("[1, 2]")
        ws.send_json({"type": "ping", "id": 7})
        assert ws.receive_json()["id"] == 7


def test_the_page_hears_whether_the_phone_took_a_switch(monkeypatch):
    """The quick way said nothing: the switch on the page stayed where it was not."""
    from unittest.mock import AsyncMock

    from app.device import quick_controls

    app = create_app()
    app.state.ctx.serial = "SER"
    monkeypatch.setattr(quick_controls, "set_hardware_state", AsyncMock(side_effect=[False, True]))
    with TestClient(app).websocket_connect("/ws/events") as ws:
        for done in (False, True):
            ws.send_json({"type": "set_hardware_state", "key": "wifi", "value": True})
            assert ws.receive_json() == {"type": "hardware_state_ack", "key": "wifi", "value": True, "ok": done}
