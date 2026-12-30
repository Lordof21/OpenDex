# loss against the 1x source itself (not the supersampled ideal): colour-format loss and codec loss alone
exec(open(__file__.replace("own.py", "loss.py")).read().split("def row(")[0].replace('__file__.replace("loss.py", "quality.py")', repr(__file__.replace("own.py", "quality.py"))).replace("one, two, four = render(1, N), render(2, N), render(4, N)\nref = [arr(f.resize((W, H), Image.BOX)) for f in four]", "one = render(1, N)"))
src1 = [arr(f) for f in one]
def vs(label, frames, extra=""):
    a = [arr(f) for f in frames]
    y = np.mean([10*np.log10(1/max(np.mean((x@LUMA - s@LUMA)**2), 1e-12)) for x, s in zip(a[10:], src1[10:])])
    c = []
    for x, s in zip(a[10:], src1[10:]):
        cx, cs = x - (x@LUMA)[..., None], s - (s@LUMA)[..., None]
        c.append(np.abs(cx-cs)[np.abs(cs).max(-1) > .08].mean()*255)
    print(f"{label:28s} parlaklik PSNR {y:5.1f} dB | renkli yazida renk hatasi {np.mean(c):5.1f}/255 {extra}")
vs("yalniz 4:2:0", [yuv420_only(f) for f in one])
for CODEC in ("h264", "h265"):
    for m in (2, 8, 32):
        d, u = codec(one, m); vs(f"{CODEC} tavan {m}M", d, f"| kullanilan {u:.1f} Mbps")
