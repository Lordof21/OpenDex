"""Gated repair when the PC knows where the phone takes its colour samples.  usage: python siting.py OUT_DIR"""
import sys
g = open(__file__.replace("siting.py", "gate.py")).read()
exec(g[:g.index('for lo, hi in')].replace('__file__.replace("gate.py",', '(__file__.replace("siting.py", "gate.py")).replace("gate.py",').replace('repr(__file__.replace("gate.py", "chroma.py"))', 'repr(__file__.replace("siting.py", "chroma.py"))'))
def up_at(c, dx, dy):                                    # sample (i, j) sits at full-resolution (2j+dx, 2i+dy)
    h, w = c.shape
    fy = np.clip((np.arange(H) - dy) / 2, 0, h-1); fx = np.clip((np.arange(W) - dx) / 2, 0, w-1)
    y0, x0 = np.floor(fy).astype(int), np.floor(fx).astype(int); y1, x1 = np.minimum(y0+1, h-1), np.minimum(x0+1, w-1)
    ty, tx = (fy-y0)[:, None], (fx-x0)[None, :]
    return ((c[y0][:, x0]*(1-tx) + c[y0][:, x1]*tx)*(1-ty) + (c[y1][:, x0]*(1-tx) + c[y1][:, x1]*tx)*ty).astype(np.float32)
AT = {"orta (2x2 ortalama)": (.5, .5), "sol (MPEG-2 tipi)": (0, .5), "sol ust (tek ornek)": (0, 0)}
for content, im in (("yazi", text), ("fotograf benzeri", photo)):
    for sname, sample in SITING.items():
        y_, u, v = to_yuv(im); cu, cv = sample(u), sample(v); dx, dy = AT[sname]
        up = lambda c, dx=dx, dy=dy: up_at(c, dx, dy)
        down = sample
        print(f"{content:17s} {sname:22s} bugun {err(to_rgb(y_, up(cu), up(cv)), im):5.1f} | konumu bilen kapili onarim {err(gated(y_, cu, cv, .1, .4), im):5.1f}")
