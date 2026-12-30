"""Tries to break the PC-only colour repair of chroma.py (no codec here: its loss is small and would only hide the effect).
usage: python stress.py OUT_DIR"""
import sys
src = open(__file__.replace("stress.py", "chroma.py")).read()
exec(src[:src.index('yuv = [to_yuv(f)')])                # page, renderer, colour maths
exec(src[src.index('def box3'):src.index('def standard')])
text = frames[-1]
x, y = np.meshgrid(np.linspace(0, 1, W), np.linspace(0, 1, H)); rng = np.random.default_rng(1)
def smooth(seed, cell):
    r = np.random.default_rng(seed).random((H//cell, W//cell, 3)).astype(np.float32)
    return np.asarray(Image.fromarray((r*255).astype(np.uint8)).resize((W, H), Image.BICUBIC), np.float32)/255
photo = np.clip(smooth(2, 24)*.7 + smooth(3, 4)*.3 + rng.normal(0, .02, (H, W, 1)), 0, 1).astype(np.float32)
SITING = {                                                # how the phone takes one colour sample from 2x2 pixels
    "orta (2x2 ortalama)": down,
    "sol (MPEG-2 tipi)":   lambda c: (c[0::2, 0::2] + c[1::2, 0::2]) / 2,
    "sol ust (tek ornek)": lambda c: c[0::2, 0::2],
}
def run(img_, sample, mode, eps=1e-4):
    y_, u, v = to_yuv(img_); cu, cv = sample(u), sample(v)
    plain = to_rgb(y_, up(cu), up(cv))
    if mode == "bugun": out = plain
    elif mode == "duzlem": out = to_rgb(y_, guided(y_, cu, down(y_), eps), guided(y_, cv, down(y_), eps))
    else:                                                 # from the browser's RGB, two back-projection steps first
        yy, uu, vv = to_yuv(plain); est = []
        for c in (uu, vv):
            c0 = down(c); c1 = c0
            for _ in range(2): c1 = c1 + (c0 - down(up(c1)))
            est.append(guided(yy, c1, down(yy), eps))
        out = to_rgb(yy, *est)
    cs = np.stack(to_yuv(out)[1:], -1); cr = np.stack(to_yuv(img_)[1:], -1)
    return np.abs(cs-cr).sum(-1)[np.abs(cr).max(-1) > .05].mean()*255, 10*np.log10(1/np.mean((out-img_)**2))
for content, im in (("yazi", text), ("fotograf benzeri", photo)):
    for sname, sample in SITING.items():
        res = [run(im, sample, m) for m in ("bugun", "duzlem", "rgb")]
        print(f"{content:17s} {sname:22s} renk hatasi: bugun {res[0][0]:5.1f} | duzlemden {res[1][0]:5.1f} | RGB'den {res[2][0]:5.1f}"
              f"   RGB PSNR: {res[0][1]:4.1f} / {res[1][1]:4.1f} / {res[2][1]:4.1f}")
