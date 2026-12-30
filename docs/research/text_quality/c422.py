"""4:2:2 on the same page and metric as chroma.py.  usage: python c422.py OUT_DIR"""
import sys
src = open(__file__.replace("c422.py", "chroma.py")).read()
src = src.replace('[((h, w) if pix == "yuv444p" else (h//2, w//2))]*2', '[{"yuv444p": (h, w), "yuv422p": (h, w//2)}.get(pix, (h//2, w//2))]*2')
exec(src[:src.index('# RDP-style')])
half = lambda c: (c[:, 0::2] + c[:, 1::2]) / 2
wide = lambda c: np.asarray(Image.fromarray(c.astype(np.float32), "F").resize((W, H), Image.BILINEAR))
d, mbps = hevc([(q_y(y), q_c(half(u)), q_c(half(v))) for y, u, v in yuv], W, H, 8, "yuv422p")
def cerr(o, r):
    cs = np.stack(to_yuv(o)[1:], -1); cr = np.stack(to_yuv(r)[1:], -1); return np.abs(cs-cr).sum(-1)[np.abs(cr).max(-1) > .05].mean()*255
for n, f, m in (("4:2:0", standard, main_mbps), ("4:2:2", lambda i: to_rgb(d_y(d[i][0]), wide(d_c(d[i][1])), wide(d_c(d[i][2]))), mbps)):
    print(f"{n}  {m:4.1f} Mbps | renk hatasi {np.mean([cerr(f(i), frames[i]) for i in range(5, N)]):5.1f} | RGB PSNR {np.mean([10*np.log10(1/np.mean((f(i)-frames[i])**2)) for i in range(5, N)]):5.1f}")
