"""The API token lock (app/api/auth.py) and transport hardening (app/api/hardening.py)."""
import base64
import hmac
import os
import stat
import time

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.api import auth
from app.config import Settings
from app.main import create_app

TOKEN = os.environ["OPENDEX_API_TOKEN"]


@pytest.fixture
def client():
    c = TestClient(create_app())              # no `with`: the lifespan is not started
    c.app.state.ctx.serial = "R5C"
    return c


@pytest.fixture
def anon(client):
    client.headers.pop("Authorization", None)
    return client


# ---------------------------------------------------------------------------------------------------- the lock


def test_health_is_open_and_says_nothing_about_the_device(anon):
    res = anon.get("/api/health")
    assert res.status_code == 200 and res.json()["ok"] is True
    assert "R5C" not in res.text


@pytest.mark.parametrize("method, path", [
    ("get", "/api/settings"), ("get", "/api/devices"), ("post", "/api/device/unlock"),
    ("get", "/api/apps/icon-v2/com.a"), ("get", "/api/v1/devices"), ("get", "/api/diagnostics/log-tail"),
])
def test_every_route_needs_the_token(anon, method, path):
    res = getattr(anon, method)(path)
    assert res.status_code == 401
    assert res.headers["www-authenticate"] == "Bearer"


def test_the_challenge_proves_the_token_without_revealing_it(anon):
    token = anon.app.state.api_token
    nonce = "ab" * 16
    for path in ("/api/auth/challenge", "/api/v1/auth/challenge"):
        res = anon.get(path, params={"nonce": nonce})
        assert res.status_code == 200 and token not in res.text
        assert res.json()["proof"] == hmac.new(token.encode(), f"opendex-backend:{nonce}".encode(), "sha256").hexdigest()
    assert anon.get("/api/auth/challenge", params={"nonce": "short"}).status_code == 422


def test_a_wrong_token_is_refused(anon):
    assert anon.get("/api/devices", headers={"Authorization": f"Bearer {TOKEN[:-1]}x"}).status_code == 401
    assert anon.get("/api/devices", headers={"Authorization": f"Basic {TOKEN}"}).status_code == 401


def test_the_token_opens_the_api(client):
    assert client.get("/api/devices").status_code == 200


def test_the_token_itself_in_an_address_opens_nothing(anon):
    assert anon.get(f"/api/devices?token={TOKEN}").status_code == 401
    assert anon.post(f"/api/device/unlock?token={TOKEN}").status_code == 401
    with pytest.raises(WebSocketDisconnect):
        with anon.websocket_connect(f"/ws/events?token={TOKEN}") as ws:
            ws.receive_text()


def _soon(seconds=60):
    return int(time.time()) + seconds


@pytest.mark.parametrize("address", ["/api/devices", "/api/devices?v=3", "/api/devices?path=a+b%2Fc&v=%C3%BC"])
def test_a_signed_address_opens_itself_and_more_than_once(anon, address):
    signed = auth.sign_url(TOKEN, address, _soon())                             # <img src> loads, and loads again
    assert TOKEN not in signed
    assert [anon.get(signed).status_code for _ in range(2)] == [200, 200]


def test_a_signed_address_opens_nothing_else(anon):
    signed = auth.sign_url(TOKEN, "/api/devices?v=3", _soon())
    signature = signed.partition("sig=")[2]
    assert anon.get(f"/api/devices?v=4&sig={signature}").status_code == 401     # another query
    assert anon.get(f"/api/v1/devices?v=3&sig={signature}").status_code == 401  # another path
    assert anon.get(signed + "&w=1").status_code == 401                         # something added
    assert anon.post(auth.sign_url(TOKEN, "/api/device/unlock", _soon())).status_code == 401
    assert anon.get(auth.sign_url("x" * 40, "/api/devices", _soon())).status_code == 401
    with pytest.raises(WebSocketDisconnect):
        with anon.websocket_connect(auth.sign_url(TOKEN, "/ws/events", _soon())) as ws:
            ws.receive_text()


def test_a_signed_address_runs_out_and_its_time_cannot_be_changed(anon):
    old = auth.sign_url(TOKEN, "/api/devices", _soon(-5))
    assert anon.get(old).status_code == 401
    expires, _, signature = old.partition("sig=")[2].partition(".")
    assert anon.get(f"/api/devices?sig={int(expires) + 100}.{signature}").status_code == 401


@pytest.mark.parametrize("nonsense", ["", ".", "1.", "x.y", "-1.a", "9" * 40 + ".a", "%FF.%FF", "٣.a"])
def test_a_signature_that_is_none_is_refused(anon, nonsense):
    assert anon.get(f"/api/devices?sig={nonsense}").status_code == 401


def test_websockets_need_the_token(anon):
    with pytest.raises(WebSocketDisconnect) as exc_info:
        with anon.websocket_connect("/ws/events") as ws:
            ws.receive_text()
    assert exc_info.value.code == auth.WS_UNAUTHORIZED
    with anon.websocket_connect("/ws/events", headers={"Authorization": f"Bearer {TOKEN}"}) as ws:
        ws.send_json({"type": "ping", "id": 1, "t": 5})
        assert ws.receive_json()["type"] == "pong"


def _offered(token):
    return ["opendex", "opendex.token." + base64.urlsafe_b64encode(token.encode()).decode().rstrip("=")]


def test_a_page_offers_the_token_as_a_subprotocol_and_it_is_not_echoed(anon):
    with anon.websocket_connect("/ws/events", subprotocols=_offered(TOKEN)) as ws:
        assert ws.accepted_subprotocol == "opendex"
        ws.send_json({"type": "ping", "id": 1, "t": 5})
        assert ws.receive_json()["type"] == "pong"


@pytest.mark.parametrize("offered", [_offered(TOKEN[:-1] + "x"), ["opendex"], ["opendex", "opendex.token.###"], ["opendex", "opendex.token._w"]])
def test_a_wrong_subprotocol_is_refused(anon, offered):
    with pytest.raises(WebSocketDisconnect) as exc_info:
        with anon.websocket_connect("/ws/events", subprotocols=offered) as ws:
            ws.receive_text()
    assert exc_info.value.code == auth.WS_UNAUTHORIZED


def test_a_foreign_page_is_refused_even_with_the_token(client):
    assert client.get("/api/devices", headers={"Origin": "https://evil.example"}).status_code == 403


def test_docs_are_off_in_the_product(anon):
    assert anon.get("/docs").status_code == 404
    assert anon.get("/openapi.json").status_code == 404


# ---------------------------------------------------------------------------------------------------- bootstrap


def test_bootstrap_is_off_by_default(anon):
    assert anon.get("/api/auth/bootstrap", headers={"Origin": "http://localhost:5173"}).status_code == 404


def test_bootstrap_hands_the_token_only_to_the_apps_own_pages():
    c = TestClient(create_app(Settings(TOKEN_BOOTSTRAP=True)))
    c.headers.pop("Authorization", None)
    assert c.get("/api/auth/bootstrap").status_code == 403                      # no Origin: not a browser page
    assert c.get("/api/auth/bootstrap", headers={"Origin": "https://evil.example"}).status_code == 403
    res = c.get("/api/auth/bootstrap", headers={"Origin": "http://localhost"})
    assert res.status_code == 200 and res.json() == {"token": TOKEN}
    assert res.headers["cache-control"] == "no-store"


# ---------------------------------------------------------------------------------------------------- transport


def test_oversized_bodies_are_refused_before_a_route_sees_them(client):
    big = b'{"pad": "' + b"x" * 2_100_000 + b'"}'
    res = client.put("/api/settings", content=big, headers={"Content-Type": "application/json"})
    assert res.status_code == 413


def test_a_chunked_body_without_a_length_is_refused(client):
    res = client.post("/api/device/unlock", content=iter([b"{}"]), headers={"Transfer-Encoding": "chunked"})
    assert res.status_code == 411


def test_security_headers_on_every_response(anon):
    res = anon.get("/api/health")
    assert res.headers["x-content-type-options"] == "nosniff"
    assert res.headers["referrer-policy"] == "no-referrer"
    assert res.headers["x-frame-options"] == "DENY"
    assert res.headers["cache-control"] == "no-store"


def test_refusals_carry_the_security_headers_too(client, anon):
    """The answers the OUTER layers give (401 auth, 403 origin guard, 413 body limit, 411 chunked) are responses like any
    other: a notification or a token must not survive in a cache because the request happened to be refused."""
    refusals = {
        "401": anon.get("/api/devices/state"),
        "403": anon.get("/api/health", headers={"Origin": "https://evil.example"}),
        "413": client.put("/api/settings", content=b"{" + b" " * 2_100_000 + b"}", headers={"Content-Type": "application/json"}),
        "411": client.post("/api/device/unlock", content=iter([b"{}"]), headers={"Transfer-Encoding": "chunked"}),
    }
    for status, res in refusals.items():
        assert res.status_code == int(status), (status, res.status_code)
        assert res.headers["x-content-type-options"] == "nosniff", status
        assert res.headers["cache-control"] == "no-store", status
        assert res.headers["x-frame-options"] == "DENY", status


# ---------------------------------------------------------------------------------------------------- token store


def test_the_token_file_is_created_private_and_reused(tmp_path):
    settings = Settings(API_TOKEN=None, API_TOKEN_FILE=tmp_path / "api-token")
    token, source = auth.load_or_create_token(settings)
    assert source == "generated" and len(token) >= auth.MIN_TOKEN_LEN
    if os.name != "nt":
        assert stat.S_IMODE(os.stat(tmp_path / "api-token").st_mode) == 0o600
    assert auth.load_or_create_token(settings) == (token, "file")


def test_a_configured_token_wins_and_must_be_long_enough(tmp_path):
    assert auth.load_or_create_token(Settings(API_TOKEN="k" * 40, API_TOKEN_FILE=tmp_path / "t")) == ("k" * 40, "env")
    with pytest.raises(ValueError):
        auth.load_or_create_token(Settings(API_TOKEN="short", API_TOKEN_FILE=tmp_path / "t"))


def test_a_short_token_never_becomes_a_lock():
    with pytest.raises(ValueError):
        auth.ApiAuthMiddleware(lambda *a: None, token="short")


# ---------------------------------------------------------------------------------------------------- bind policy


@pytest.mark.parametrize("host", ["127.0.0.1", "localhost", "::1"])
def test_loopback_binds_are_always_allowed(host):
    auth.check_bind_policy(Settings(HTTP_HOST=host), "generated")


@pytest.mark.parametrize("settings, source", [
    (Settings(HTTP_HOST="0.0.0.0"), "env"),                                       # no opt-in
    (Settings(HTTP_HOST="192.168.1.5", ALLOW_REMOTE=True), "file"),               # opt-in but no explicit token
    (Settings(HTTP_HOST="0.0.0.0", ALLOW_REMOTE=True), "generated"),
])
def test_remote_binds_need_an_explicit_token_and_an_explicit_opt_in(settings, source):
    with pytest.raises(auth.RemoteBindRefused):
        auth.check_bind_policy(settings, source)
    auth.check_bind_policy(Settings(HTTP_HOST="0.0.0.0", ALLOW_REMOTE=True), "env")


def test_create_app_refuses_a_remote_bind_without_the_opt_in():
    with pytest.raises(auth.RemoteBindRefused):
        create_app(Settings(HTTP_HOST="0.0.0.0"))


# ---------------------------------------------------------------- an adb failure nobody caught is a 503, not a 500 + traceback
@pytest.mark.parametrize("stderr, expected", [
    ("adb.exe: device offline", "çevrimdışı"),
    ("adb.exe: device unauthorized.", "izin vermedi"),
    ("adb.exe: no devices/emulators found", "bulunamadı"),
    ("adb.exe: something odd", "adb komutu başarısız"),
])
def test_an_uncaught_adb_error_is_a_503_with_a_readable_sentence(client, stderr, expected):
    from unittest.mock import AsyncMock
    from app.device.adb import AdbError

    client.app.state.ctx.app_registry.list_launcher_apps = AsyncMock(side_effect=AdbError(["shell", "x"], 1, stderr))
    r = client.get("/api/apps")
    assert r.status_code == 503
    assert r.json()["code"].startswith("adb_") and expected in r.json()["detail"]


# ------------------------------------------------------------------------------------- who knocked (rejection log)
def test_the_rejection_log_names_the_page_and_the_program_but_never_the_token(anon, caplog):
    secret = "not-the-token-but-looks-like-one-" + "x" * 20
    with caplog.at_level("WARNING", logger="app.api.auth"):
        res = anon.get(
            "/api/notifications",
            headers={"Origin": "http://localhost:5173", "Referer": "http://localhost:5173/dashboard", "User-Agent": "Mozilla/5.0 Chrome/131", "Authorization": f"Bearer {secret}"},
        )
    assert res.status_code == 401
    line = next(r.getMessage() for r in caplog.records if "reddedildi" in r.getMessage())
    assert "origin=http://localhost:5173" in line and "referer=http://localhost:5173/dashboard" in line
    assert "ua=Mozilla/5.0 Chrome/131" in line and "peer=" in line
    assert secret not in line
