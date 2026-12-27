"""Diagnostics: log categories, the browser's log lines, the log tail and per-window stream health."""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, Literal

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field

from app import logging_config
from app.api.deps import AppContextDep
from app.device import setup_checks

log = logging.getLogger(__name__)

router = APIRouter(prefix="/diagnostics", tags=["diagnostics"])


# ───────────────────────────────────────────────────────── log altyapısı (Faz 0)
client_log = logging.getLogger("app.client")


class LogLevelRequest(BaseModel):
    trace: list[str] = Field(default_factory=list, max_length=32)


@router.get("/log-level")
async def get_log_level():
    """Etkin izleme kategorileri, seçilebilecekler ve dosya logunun yolu."""
    path = logging_config.current_log_file()
    return {
        "trace": logging_config.get_trace(),
        "available": sorted(logging_config.TRACE_CATEGORIES),
        "log_file": str(path) if path else None,
    }


@router.post("/log-level")
async def set_log_level(body: LogLevelRequest):
    """Çalışırken terminalde izlenecek akışları değiştirir (boş liste = terminal yalnızca WARNING+)."""
    applied, unknown = logging_config.set_trace(body.trace)
    logging.getLogger("app.main").info("İzleme modu değişti: %s", ",".join(applied) or "kapalı")
    return {"trace": applied, "unknown": unknown}


class ClientLogEntry(BaseModel):
    cat: str = Field(default="app", max_length=32)
    event: str = Field(max_length=160)
    level: Literal["debug", "info", "warn", "error"] = "info"
    op_id: str | None = Field(default=None, max_length=32)
    t: float | None = None
    data: dict[str, Any] | None = None


class ClientLogBatch(BaseModel):
    entries: list[ClientLogEntry] = Field(max_length=200)


_CLIENT_LEVELS = {"debug": logging.DEBUG, "info": logging.INFO, "warn": logging.WARNING, "error": logging.ERROR}


def _one_line(text: str, limit: int) -> str:
    """Log satırı enjeksiyonunu (yeni satır/kontrol karakteri) önler ve uzunluğu sınırlar."""
    cleaned = "".join(" " if (ch in "\r\n\t" or ord(ch) < 32) else ch for ch in text)
    return cleaned[:limit]


@router.post("/client-log")
async def post_client_log(body: ClientLogBatch):
    """Tarayıcı olaylarını backend dosya loguna yazar: 'butona bastım → istek gitti → cevap geldi' tek zaman çizelgesinde."""
    for entry in body.entries:
        payload = ""
        if entry.data:
            payload = " " + _one_line(json.dumps(entry.data, ensure_ascii=False, default=str), 600)
        with logging_config.op_scope(entry.op_id):
            client_log.log(
                _CLIENT_LEVELS[entry.level],
                "[FE:%s] %s%s", _one_line(entry.cat, 32), _one_line(entry.event, 160), payload,
            )
    return {"ok": True, "n": len(body.entries)}


@router.get("/log-tail")
async def get_log_tail(lines: int = Query(default=300, ge=1, le=2000)):
    """Güncel log dosyasının son satırları — 'Logları kopyala' bunu tarayıcı logu ile birleştirir."""
    path = logging_config.current_log_file()
    return {
        "file": path.name if path else None,
        "lines": await asyncio.to_thread(logging_config.tail_log, lines),
    }


@router.get("/streams")
async def get_stream_health(ctx: AppContextDep):
    """Yayın sağlığı: pencere başına kuyruk derinliği ve zincir-koruma sayaçları (resync/skip_ahead).
    Sayaçlar artıyorsa istemci gerçekten yetişemiyor demektir — bozuk resim dönemlerinin kanıtı."""
    return {"streams": ctx.broadcasters.stats()}


class SetupCheck(BaseModel):
    id: str
    state: Literal["ok", "warn", "fail"]
    value: str | None = None


class SetupReport(BaseModel):
    version: str
    system: str
    phone: str
    link: str


class SetupChecks(BaseModel):
    checks: list[SetupCheck]
    report: SetupReport


@router.get("/checks", response_model=SetupChecks)
async def setup_checks_endpoint(ctx: AppContextDep):
    """"Why doesn't it work?": read-only checks and the facts a bug report asks for (no serial, address or name)."""
    return await setup_checks.run(ctx)
