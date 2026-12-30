"""The repair with a confidence gate: where colour does NOT follow brightness (photos) keep the plain picture.
usage: python gate.py OUT_DIR"""
import sys
src = open(__file__.replace("gate.py", "stress.py")).read()
exec(src[:src.index('def run(')].replace('__file__.replace("stress.py", "chroma.py")', repr(__file__.replace("gate.py", "chroma.py"))))

def fit(clow, ylow, eps=1e-4):
    my, mc = box3(ylow), box3(clow)
    var_y, var_c, cov = box3(ylow*ylow)-my*my, box3(clow*clow)-mc*mc, box3(ylow*clow)-my*mc
    a = cov / (var_y + eps)
    unexplained = np.maximum(var_c - a*cov, 0) / (var_c + 1e-6)          # 0 = colour is a line in brightness, 1 = unrelated
    return a, mc - a*my, unexplained
def gated(y, cu, cv, lo, hi):
    yl = down(y); au, bu, ru = fit(cu, yl); av, bv, rv = fit(cv, yl)
    trust = np.clip((hi - box3(np.maximum(ru, rv))) / (hi - lo), 0, 1)
    trust = up(trust)
    out = []
    for c, a, b in ((cu, au, bu), (cv, av, bv)):
        plain = up(c); fixed = up(box3(a))*y + up(box3(b))
        out.append(plain + trust*(fixed - plain))
    return to_rgb(y, *out)
def err(out, ref):
    cs = np.stack(to_yuv(out)[1:], -1); cr = np.stack(to_yuv(ref)[1:], -1)
    return np.abs(cs-cr).sum(-1)[np.abs(cr).max(-1) > .05].mean()*255
for lo, hi in ((.02, .10), (.05, .25), (.10, .40)):
    print(f"--- kapi: aciklanamayan pay < {lo} tam onarim, > {hi} hic")
    for content, im in (("yazi", text), ("fotograf benzeri", photo)):
        for sname, sample in SITING.items():
            y_, u, v = to_yuv(im); cu, cv = sample(u), sample(v)
            print(f"{content:17s} {sname:22s} bugun {err(to_rgb(y_, up(cu), up(cv)), im):5.1f} | kapili onarim {err(gated(y_, cu, cv, lo, hi), im):5.1f}")
