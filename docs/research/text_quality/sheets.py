"""Stage pictures (H.265): actual size and 5x zoom.  usage: python sheets.py OUT_DIR  (next to quality.py)"""
import sys, numpy as np
from PIL import Image, ImageDraw, ImageFont
src = open(__file__.replace("sheets.py", "quality.py")).read()
exec(src[:src.index('one, two, four, onehalf =')])
one, two, four = render(1, N), render(2, N), render(4, N)
d1, _ = codec(one, 8); d2, _ = codec(two, 16)
last = lambda fr: fr[-1]
tiles = {
  "A) referans (ideal)": last(four).resize((W, H), Image.BOX),
  "B) bugun 1:1, filtre kapali": last(d1),
  "C) bugun 1:1, adaptive (varsayilan)": img(app_adaptive(arr(last(d1)))),
  "D) telefon 2x, PC kutu filtre": last(d2).resize((W, H), Image.BOX),
  "E) telefon 2x, PC lanczos": last(d2).resize((W, H), Image.LANCZOS),
}
try: font = ImageFont.load_default(size=18)
except TypeError: font = ImageFont.load_default()
def sheet(names, box, zoom, cols, path):
    tw, th = (box[2]-box[0])*zoom, (box[3]-box[1])*zoom
    out = Image.new("RGB", (tw*cols + 12*(cols-1), (th+30)*((len(names)+cols-1)//cols)), (40, 40, 40))
    d = ImageDraw.Draw(out)
    for i, n in enumerate(names):
        x, y = (i % cols)*(tw+12), (i//cols)*(th+30)
        d.text((x+6, y+5), n, fill="white", font=font)
        out.paste(tiles[n].crop(box).resize((tw, th), Image.NEAREST), (x, y+30))
    out.save(path)
k = list(tiles)
sheet(k, (0, 30, 360, 250), 1, 3, f"{OUT}/1_gercek_boyut.png")
sheet([k[0], k[1], k[4]], (0, 62, 150, 150), 6, 1, f"{OUT}/2_bugun_vs_2x.png")
sheet([k[1], k[2], k[3], k[4]], (0, 122, 130, 196), 6, 2, f"{OUT}/3_filtre_ve_kucultme.png")
ref = arr(tiles[k[0]])
for n in k[1:]: print(n, "|", measure([arr(tiles[n])]*2, [ref]*2).rsplit("|", 1)[0])
