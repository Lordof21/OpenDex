"""Tells the phone where the pointer is on the picture. The picture itself has none: it would come
as late as the picture does, and every movement would be a frame."""
from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import TYPE_CHECKING, NamedTuple

from . import protocol
from .protocol import Rect

if TYPE_CHECKING:
    from .desk import Desk
    from .line_tcp import Channel

STEP_S = 1 / 60
WHOLE = 65_535

# Windows' own cursors, by the numbers of LoadCursor, as the protocol calls them.
SHAPES = {
    32_512: 0, 32_649: 1, 32_513: 2, 32_644: 3, 32_645: 4, 32_642: 5, 32_643: 6, 32_646: 7,
    32_514: 8, 32_650: 8, 32_648: 9,
}
OTHER = 255


class PointerNow(NamedTuple):
    x: int
    y: int
    shape: int
    is_shown: bool


def on_picture(pointer: PointerNow, rect: Rect) -> tuple[int, int, int, bool]:
    """Its place as a share of the picture; hidden where the picture does not reach."""
    left, top, right, bottom = rect
    inside = left <= pointer.x < right and top <= pointer.y < bottom
    if not inside:
        return 0, 0, pointer.shape, False
    return (
        round((pointer.x - left + 0.5) * WHOLE / (right - left)),
        round((pointer.y - top + 0.5) * WHOLE / (bottom - top)),
        pointer.shape, pointer.is_shown,
    )


async def follow_pointer(
    desk: Desk, control: Channel, picture: Callable[[], Rect | None],
) -> None:
    """Sixty times a second, but only what has changed is told."""
    told, number = None, 0
    while True:
        await asyncio.sleep(STEP_S)
        rect, pointer = picture(), desk.pointer()
        if rect is None or pointer is None:
            continue
        now = on_picture(pointer, rect)
        if now != told:
            told = now
            number = (number + 1) % 2**32
            control.wave(protocol.cursor(number, *now))
