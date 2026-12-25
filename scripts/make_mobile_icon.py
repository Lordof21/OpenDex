"""The phone app's icon from the same 2048 px source as make_app_icon.py: Android puts its own shape around it, so the mark
stays inside the safe circle and its lines are made stronger, because a launcher draws it at some 30 dp.
Usage: python scripts/make_mobile_icon.py docs/brand/opendex-logo-source.jpg mobile/assets"""
import pathlib
import sys

import cv2
import numpy as np
from PIL import Image

SIZE = 1024
INK = (0x21, 0x1D, 0x19)       # docs/brand/BRAND.md: the dark ground, and the cream on it
CREAM = (0xEB, 0xE7, 0xE2)
SHARE = {"adaptive": 0.45, "legacy": 0.72, "mark": 0.98}   # of the canvas; Android's safe circle is 0.61, and the mark has corners
STRONGER = 3                   # px of the source on each side of a line; more would fill the double line of the phone

source, out = sys.argv[1], pathlib.Path(sys.argv[2])
grey = np.asarray(Image.open(source).convert("L")).astype(np.float32)
alpha = np.clip((244.0 - grey) / (244.0 - 37.0), 0.0, 1.0)
alpha[alpha < 0.12] = 0.0      # JPEG haze around the mark
kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * STRONGER + 1,) * 2)
alpha = cv2.dilate(np.pad(alpha, STRONGER), kernel)
rows, columns = np.where(alpha > 0.5)
mark = Image.fromarray((alpha[rows.min():rows.max() + 1, columns.min():columns.max() + 1] * 255).round().astype(np.uint8))


def drawn(share: float, ink: tuple[int, int, int], size: int = SIZE) -> Image.Image:
    scale = size * share / max(mark.size)
    small = mark.resize([round(side * scale) for side in mark.size], Image.LANCZOS)
    mask = Image.new("L", (size, size))
    mask.paste(small, ((size - small.width) // 2, (size - small.height) // 2))
    image = Image.new("RGBA", (size, size), (*ink, 0))
    image.putalpha(mask)
    return image


out.mkdir(parents=True, exist_ok=True)
drawn(SHARE["adaptive"], CREAM).save(out / "icon-front.png", optimize=True)
whole = Image.new("RGBA", (SIZE, SIZE), (*INK, 255))
whole.alpha_composite(drawn(SHARE["legacy"], CREAM))
whole.convert("RGB").save(out / "icon.png", optimize=True)
drawn(SHARE["mark"], (255, 255, 255), 384).save(out / "mark.png", optimize=True)   # in the app, which gives it its colour
