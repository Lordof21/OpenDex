"""All colour paths side by side, one run, one metric, H.265.  usage: python compare.py OUT_DIR"""
import sys
src = open(__file__.replace("compare.py", "chroma.py")).read()
src = src.replace('[((h, w) if pix == "yuv444p" else (h//2, w//2))]*2', '[{"yuv444p": (h, w), "yuv422p": (h, w//2)}.get(pix, (h//2, w//2))]*2')
exec(src[:src.index('HOSTILE =')])
g = open(__file__.replace("compare.py", "gate.py")).read()
exec(g[g.index('def fit('):g.index('for lo, hi in')])
half = lambda c: (c[:, 0::2] + c[:, 1::2]) / 2
wide = lambda c: np.asarray(Image.fromarray(c.astype(np.float32), "F").resize((W, H), Image.BILINEAR))
d422, _ = hevc([(q_y(y), q_c(half(u)), q_c(half(v))) for y, u, v in yuv], W, H, 8, "yuv422p")
def cerr(o, r):
    cs = np.stack(to_yuv(o)[1:], -1); cr = np.stack(to_yuv(r)[1:], -1); return np.abs(cs-cr).sum(-1)[np.abs(cr).max(-1) > .05].mean()*255
MODES = [("4:2:0 (bugun)", standard),
         ("4:2:2", lambda i: to_rgb(d_y(d422[i][0]), wide(d_c(d422[i][1])), wide(d_c(d422[i][2])))),
         ("4:2:0 + PC onarimi", lambda i: gated(d_y(main[i][0]), d_c(main[i][1]), d_c(main[i][2]), .1, .4)),
         ("4:2:0 + ek renk karesi (RDP tarzi)", extra),
         ("4:4:4", full)]
errs = {n: np.mean([cerr(f(i), frames[i]) for i in range(5, N)]) for n, f in MODES}
for n, e in errs.items(): print(f"{n:36s} {e:5.1f}")
period = sum(int(r.split("line-height:")[1].split("px")[0]) for r in BLOCK); off = (period - (N-1)*STEP) % period
box = (0, off, 110, off+188)
font, big = ImageFont.load_default(size=22), ImageFont.load_default(size=28)
tiles = [("kaynak", "hata 0", frames[-1])] + [(n, f"renk hatasi {errs[n]:.1f}", f(N-1)) for n, f in MODES]
cw, ch = 550, 940
sheet = Image.new("RGB", (cw*3+24, (ch+70)*2), (40, 40, 40)); d = ImageDraw.Draw(sheet)
for k, (n, note, a) in enumerate(tiles):
    x, y = (k % 3)*(cw+12), (k//3)*(ch+70)
    d.text((x+8, y+6), n, fill="white", font=font); d.text((x+8, y+34), note, fill=(255, 210, 80), font=big)
    sheet.paste(Image.fromarray((a*255+.5).astype(np.uint8)).crop(box).resize((cw, ch), Image.NEAREST), (x, y+70))
sheet.save(f"{OUT}/renk_yollari.png")
