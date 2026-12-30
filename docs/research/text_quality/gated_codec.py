"""Gated PC-only repair on really H.265-coded planes (centre siting), with a picture.  usage: python gated_codec.py OUT_DIR"""
import sys
src = open(__file__.replace("gated_codec.py", "chroma.py")).read()
exec(src[:src.index('# RDP-style')])
g = open(__file__.replace("gated_codec.py", "gate.py")).read()
exec(g[g.index('def fit('):g.index('for lo, hi in')])
def fixed(i):
    y, u, v = main[i]; return gated(d_y(y), d_c(u), d_c(v), .1, .4)
def cerr(o, r): 
    cs = np.stack(to_yuv(o)[1:], -1); cr = np.stack(to_yuv(r)[1:], -1); return np.abs(cs-cr).sum(-1)[np.abs(cr).max(-1) > .05].mean()*255
for n, f in (("bugun 4:2:0", standard), ("kapili PC onarimi", fixed)):
    print(f"{n:22s} renk hatasi {np.mean([cerr(f(i), frames[i]) for i in range(5, N)]):5.1f} | RGB PSNR {np.mean([10*np.log10(1/np.mean((f(i)-frames[i])**2)) for i in range(5, N)]):5.1f}")
period = sum(int(r.split("line-height:")[1].split("px")[0]) for r in BLOCK); off = (period - (N-1)*STEP) % period
box = (0, off, 120, off+190); font = ImageFont.load_default(size=18)
sheet = Image.new("RGB", (600*3+24, 980), (40, 40, 40)); d = ImageDraw.Draw(sheet)
for k, (n, a) in enumerate((("kaynak", frames[-1]), ("bugun", standard(N-1)), ("PC onarimi (kapili)", fixed(N-1)))):
    d.text((k*612+6, 5), n, fill="white", font=font)
    sheet.paste(Image.fromarray((a*255+.5).astype(np.uint8)).crop(box).resize((600, 950), Image.NEAREST), (k*612, 30))
sheet.save(f"{OUT}/renk_onarimi.png")
