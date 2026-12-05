"""Is there a newer OpenDeX? — the Güncellemeler app's calls (frontend/src/updates/).

OpenDeX only informs: nothing here downloads or installs anything. Every answer is the same snapshot (`GET /updates`); the
one-shot calls return the snapshot they leave behind."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.api.deps import AppContextDep

router = APIRouter()


class SkipRequest(BaseModel):
    version: str = Field(..., min_length=1, max_length=64)


@router.get("/updates")
async def get_updates(ctx: AppContextDep) -> dict[str, Any]:
    """{current, install: {kind: msi|portable|dev, location}, phase: idle|checking, status: unknown|uptodate|available,
    latest, newer[], current_release, recent[] (each {version, tag, name, published_at, prerelease, security, notes_md, html_url,
    size}), skipped_version, latest_skipped, last_checked_at, last_ok_at, next_check_at, error: {code, detail, retry_at, at}|null,
    auto_check, channel, policy_disabled, updated_from, dev_fake_current, releases_url}. In memory — nothing is asked
    of GitHub here. `error` never erases the last good answer."""
    return await ctx.updates.snapshot()


@router.post("/updates/check")
async def check_updates(ctx: AppContextDep) -> dict[str, Any]:
    """"Şimdi denetle": asks GitHub for the release list (≤ ~30 s) and returns the snapshot. Works when the automatic check is
    off; refused (`error.code` = disabled_by_policy) only when OPENDEX_UPDATE_CHECK=0. Within 5 s of the last attempt the answer
    comes from memory."""
    return await ctx.updates.check(manual=True)


@router.post("/updates/skip")
async def skip_update(body: SkipRequest, ctx: AppContextDep) -> dict[str, Any]:
    """"Hatırlatma": that version is no longer announced (a newer one still is). "Hatırlat" is simply not calling this: the new-version
    dialog asks again at the next launch."""
    return await ctx.updates.skip(body.version)


@router.post("/updates/unskip")
async def unskip_update(ctx: AppContextDep) -> dict[str, Any]:
    """Takes the skip back."""
    return await ctx.updates.unskip()


@router.post("/updates/acknowledge")
async def acknowledge_update(ctx: AppContextDep) -> dict[str, Any]:
    """The "güncellendi" toast was shown: `updated_from` goes back to null."""
    return await ctx.updates.acknowledge_update()
