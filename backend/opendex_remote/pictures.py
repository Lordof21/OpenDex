"""What the still pictures of all systems have in common."""
from __future__ import annotations

from io import BytesIO
from typing import Any

from PIL import Image

from .protocol import IMAGE_LIMIT, Rect

ICON = 96
QUALITY = 75


def packed(picture: Image.Image, form: str, **options: Any) -> bytes | None:
    """The file, or None when it is larger than what a phone takes."""
    file = BytesIO()
    picture.save(file, form, **options)
    data = file.getvalue()
    return data if len(data) < IMAGE_LIMIT - 100 else None


def small_size(part: Rect, width: int) -> tuple[int, int] | None:
    """`width` pixels wide in the same proportion, and never more than twice as high."""
    wide, high = part[2] - part[0], part[3] - part[1]
    if wide <= 0 or high <= 0:
        return None
    return width, min(2 * width, max(1, round(high * width / wide)))


def of_pixels(size: tuple[int, int], pixels: bytes, stride: int, width: int) -> bytes | None:
    """From 32 bits a pixel, blue first, as X and macOS keep them."""
    wanted = small_size((0, 0, *size), width)
    if wanted is None:
        return None
    picture = Image.frombuffer("RGB", size, pixels, "raw", "BGRX", stride, 1)
    return packed(picture.resize(wanted, Image.Resampling.BOX), "JPEG", quality=QUALITY)
