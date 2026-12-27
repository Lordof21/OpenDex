"""How a window's scrcpy server is spawned — ONE definition for opening, unfreezing and transport migration.

Those three paths each carried the same "phone mirror vs. app on its own virtual display" spawn block (with the mirror
bitrate floor as a magic number) and computed "is flex display on?" in three different ways.
"""
from __future__ import annotations

import contextlib
from typing import Any
from collections.abc import Awaitable, Callable

from ..config import Settings
from ..storage import settings_db
from . import codec_report, encoder_rescue
from .mirror_packages import is_mirror_package
from .scrcpy_launcher import ScrcpySockets, serialize_start_app

# The phone mirror streams the full physical screen (display 0): below this it smears on scrolling text.
MIRROR_MIN_BITRATE = 24_000_000


def resolution_aware_bitrate(width: int, height: int, fps: int, configured_bitrate: int, settings: Settings) -> int:
    """A FLOOR, not the actual value: ``max(configured_bitrate, w*h*fps*bpp)``.

    ``video_bit_rate`` used to be a single, resolution-agnostic project
    setting — opening a small windowed panel and later growing it (dynamic
    bucket growth, or dynamic_fit continuously enlarging the request) never
    re-examined it, so the SAME bitrate budget that looked fine small kept
    getting reused at a much larger target — visible blocking/softness
    ("kalite düşüyor"), worst on screen content (sharp text/UI edges compress
    far worse than camera video). Never LOWERS what the user explicitly
    configured for a small target — only raises an under-provisioned one for
    a large target. See Settings.MIN_BITS_PER_PIXEL_PER_FRAME's docstring for
    how the floor constant itself was chosen.
    """
    floor = int(width * height * max(fps, 1) * settings.MIN_BITS_PER_PIXEL_PER_FRAME)
    return max(configured_bitrate, floor)


async def user_stream_quality(settings: Any, width: int, height: int) -> tuple[int, int, str]:
    """(max_fps, video_bit_rate, codec) of the user's settings for a `width`x`height` display — what a window gets when
    opened, for the displays built elsewhere (the shared Workspace display, a member taken out of it). The build's
    defaults when the settings cannot be read."""
    try:
        project = await settings_db.get_project_settings()
        return (project.max_fps,
                resolution_aware_bitrate(width, height, project.max_fps, project.video_bit_rate, settings),
                project.video_codec)
    except Exception:  # noqa: BLE001
        return settings.DEFAULT_MAX_FPS, settings.DEFAULT_VIDEO_BIT_RATE, "auto"


def flex_display_enabled(project: Any, settings: Any) -> bool:
    """Flex (resizable) virtual displays: the user's project setting or the build-wide default. `project` may be None
    (settings DB unreadable) — then only the default counts."""
    return bool(project is not None and project.enable_flex_display) or bool(settings.ENABLE_FLEX_DISPLAY)


async def spawn_window_server(
    server: Any,
    *,
    package: str,
    project: Any,
    settings: Any,
    display_w: int,
    display_h: int,
    dpi: int | None,
    max_size: int,
    video_bit_rate: int,
    max_fps: int,
) -> None:
    """Spawns `server` for a window of `package`: the phone mirror captures display 0 (no virtual display, bitrate
    floor); any other app gets its own virtual display at `display_w`x`display_h`/`dpi`."""
    codec = project.video_codec if project is not None else "auto"
    if is_mirror_package(package):
        await server.spawn(
            new_display=None,
            max_size=0,
            video_bit_rate=max(video_bit_rate, MIRROR_MIN_BITRATE),
            max_fps=max_fps,
            control=True,
            send_frame_meta=True,
            video_codec=codec,
        )
    else:
        await server.spawn(
            new_display=f"{display_w}x{display_h}",
            dpi=dpi,
            max_size=max_size,
            video_bit_rate=video_bit_rate,
            max_fps=max_fps,
            control=True,
            send_frame_meta=True,
            flex_display=flex_display_enabled(project, settings),
            video_codec=codec,
        )


async def bring_up_server(
    server: Any, spawn: Callable[[], Awaitable[None]], *, start_app: str | None = None,
) -> ScrcpySockets:
    """push -> forward -> `spawn()` -> video+control sockets -> START_APP(`start_app`): the one bring-up sequence of
    every scrcpy server (open, unfreeze, transport migration, popout, the shared Workspace display). Any failure
    stops the half-started server before re-raising — it would otherwise hold a hardware encoder slot until the
    orphan reaper noticed it. An encoder that ended the server's process is not asked again: the next one is (encoder_rescue)."""
    while True:
        try:
            return await _bring_up(server, spawn, start_app)
        except encoder_rescue.EncoderDied as exc:
            if not await strike_encoder(server, exc.codec, exc.name):
                raise
            server.renew()


async def strike_encoder(server: Any, codec: str, name: str | None) -> bool:
    """This encoder ended ``server``'s process. True when the phone has another one to try."""
    if not encoder_rescue.known():
        with contextlib.suppress(Exception):
            encoder_rescue.set_known(encoder_rescue.parse(await server.list_video_encoders()))
    another = encoder_rescue.strike(codec, name)
    codec_report.changed()
    return another


async def _bring_up(server: Any, spawn: Callable[[], Awaitable[None]], start_app: str | None) -> ScrcpySockets:
    try:
        await server.push_server()
        await server.start_forward()
        await spawn()
        sockets = await server.connect_sockets(video=True, audio=False, control=True)
        if sockets.control is None:
            raise RuntimeError("scrcpy control socket missing after connect")
        if start_app:
            with contextlib.suppress(Exception):
                await sockets.control.send(serialize_start_app(start_app))
        return sockets
    except BaseException:
        with contextlib.suppress(Exception):
            await server.stop()
        raise
