"""Shared API dependencies and modern FastAPI Annotated Dependency Injection."""
from __future__ import annotations

from typing import Annotated, Any

from fastapi import Depends, HTTPException, Request


class ApiProblem(HTTPException):
    """An error the user reads. `code` is what the UI words in its own language (frontend/src/lib/errorMessages.js);
    `detail` is the Turkish sentence — the log line, and what a Turkish UI shows. `reason`: technical text to fill in."""

    def __init__(self, status_code: int, code: str, detail: str, *, reason: str | None = None) -> None:
        super().__init__(status_code=status_code, detail=detail)
        self.code = code
        self.reason = reason


def no_device(detail: str = "Cihaz bağlı değil.") -> ApiProblem:
    return ApiProblem(409, "no_device", detail)


def get_ctx(request: Request):
    """Retrieves the singleton AppContext from request/app state."""
    ctx = getattr(request.state, "ctx", None) or getattr(request.app.state, "ctx", None)
    if ctx is None:
        raise HTTPException(status_code=500, detail="AppContext not initialized on app.state.")
    return ctx


def get_active_serial(request: Request) -> str:
    """Returns the currently active device serial or raises 409 if no device is connected."""
    ctx = get_ctx(request)
    if not ctx.serial:
        raise no_device()
    return ctx.serial


AppContextDep = Annotated[Any, Depends(get_ctx)]
# The bound device's serial as a parameter, or 409 — for a route that only needs the guard: dependencies=[RequireDevice].
ActiveSerialDep = Annotated[str, Depends(get_active_serial)]
RequireDevice = Depends(get_active_serial)
