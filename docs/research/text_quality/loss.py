"""1:1 loss budget: which stage of the path costs how much picture quality (same page and metrics as quality.py).
usage: python loss.py OUT_DIR   (run next to quality.py)"""
import subprocess, sys, numpy as np
from PIL import Image
src = open(__file__.replace("loss.py", "quality.py")).read()
exec(src[:src.index('one, two, four, onehalf =')])          # page, renderer, codec, metrics

one, two, four = render(1, N), render(2, N), render(4, N)
ref = [arr(f.resize((W, H), Image.BOX)) for f in four]
def yuv420_only(f):                                          # colour conversion + chroma subsampling, no codec
    w, h = f.size
    def ff(data, a, b, vf): return subprocess.run(["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", a, "-s", f"{w}x{h}", "-i", "-",
        "-vf", vf, "-f", "rawvideo", "-pix_fmt", b, "-"], input=data, capture_output=True, check=True).stdout
    yuv = ff(f.tobytes(), "rgb24", "yuv420p", "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int")
    return Image.frombytes("RGB", (w, h), ff(yuv, "yuv420p", "rgb24", "scale=in_color_matrix=bt709:in_range=tv:flags=accurate_rnd+full_chroma_int"))
def colour_err(shown, ref):                                  # mean colour-difference error where the picture is coloured text
    out = []
    for s, r in zip(shown, ref):
        cs, cr = s - (s @ LUMA)[..., None], r - (r @ LUMA)[..., None]
        mask = np.abs(cr).max(-1) > .08
        out.append(np.abs(cs - cr)[mask].mean() * 255)
    return float(np.mean(out))
def row(label, frames, mbps=None):
    a = [arr(f) for f in frames]
    print(f"{label:42s}{'' if mbps is None else f' {mbps:5.2f} Mbps':12s} | {measure(a[10:], ref[10:])} | renk hatasi {colour_err(a[10:], ref[10:]):5.2f}", flush=True)

row("1:1 kaynak (kayipsiz)", one)
row("1:1 yalniz 4:2:0 (kodlayici yok)", [yuv420_only(f) for f in one])
for c in ("h264", "h265"):
    CODEC = c
    for mbps in (2, 4, 8, 16, 32):
        d, u = codec(one, mbps); row(f"1:1 {c} tavan {mbps}M", d, u)
    for mbps in (8, 16, 32):
        d, u = codec(two, mbps); row(f"2x->1x {c} tavan {mbps}M (lanczos)", [x.resize((W, H), Image.LANCZOS) for x in d], u)
