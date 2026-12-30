"""Text quality at 1:1: what the PC could do with the decoded frame, and what supersampling on the phone would change.
Text is rendered by headless Chromium (grayscale AA; NOT Android's renderer), encoded 4:2:0 BT.709 (x265, or x264), decoded, post-processed.
usage: python quality.py OUT_DIR [h265|h264]   (CHROMIUM=/path to override Playwright's browser; needs numpy, Pillow, playwright, ffmpeg)"""
import os, subprocess, sys, tempfile
import numpy as np
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
W = H = 600; FPS = 30; N = 45; STEP = 3   # scroll: CSS px per frame at 1x

LINES = ["Ayarlar  Bildirimler  Ekran ve parlaklik", "Toplanti saat 14:30'da basliyor, gecikme.",
         "Il1| O0 rn m  cl d  vv w  5S 8B  @#%&", "The quick brown fox jumps over the lazy dog."]
def html():
    rows = []
    for i in range(30):
        size = [11, 12, 14, 16][i % 4]
        colour = ["#111", "#111", "#c62828", "#1565c0", "#666"][i % 5]
        rows.append(f'<div style="font-size:{size}px;color:{colour};line-height:{size+9}px;white-space:nowrap">{LINES[i % 4]}</div>')
    dark = '<div style="background:#121212;color:#e0e0e0;font-size:13px;padding:6px 0">Koyu tema: ince yazi kenarlari 0123456789</div>'
    return f'<body style="margin:0;background:#fafafa;font-family:sans-serif"><div id=p style="padding:8px">{dark}{"".join(rows)}</div></body>'

def render(scale, frames):
    """frames scrolled screenshots at device scale `scale` (same layout = VD size and DPI both multiplied)."""
    out = []
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get("CHROMIUM") or None)
        page = b.new_page(viewport={"width": W, "height": H}, device_scale_factor=scale)
        page.set_content(html())
        for i in range(frames):
            page.evaluate(f"document.getElementById('p').style.transform='translateY({-i*STEP}px)'")
            path = f"{OUT}/_f.png"; page.screenshot(path=path)
            out.append(Image.open(path).convert("RGB"))
        b.close()
    os.remove(f"{OUT}/_f.png")
    return out

CODEC = sys.argv[2] if len(sys.argv) > 2 else "h265"

def codec(frames, mbps, pix="yuv420p"):
    """Through the codec as a live encoder would (no B frames, no lookahead, capped rate)."""
    w, h = frames[0].size
    raw = b"".join(f.tobytes() for f in frames)
    with tempfile.TemporaryDirectory() as d:
        subprocess.run(["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(FPS), "-i", "-",
            "-vf", f"scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format={pix}",
            *(["-c:v", "libx265", "-x265-params", "log-level=error:bframes=0"] if CODEC == "h265" else ["-c:v", "libx264"]),
            "-preset", "veryfast", "-tune", "zerolatency", "-b:v", f"{mbps}M", "-maxrate", f"{mbps}M", "-bufsize", f"{mbps/8}M",
            "-g", "3600", "-colorspace", "bt709", f"{d}/a.mp4"], input=raw, check=True)
        back = subprocess.run(["ffmpeg", "-v", "error", "-i", f"{d}/a.mp4",
            "-vf", "scale=in_color_matrix=bt709:in_range=tv:flags=accurate_rnd+full_chroma_int,format=rgb24", "-f", "rawvideo", "-"],
            capture_output=True, check=True).stdout
        size = os.path.getsize(f"{d}/a.mp4")
    n = w * h * 3
    return [Image.frombytes("RGB", (w, h), back[i*n:(i+1)*n]) for i in range(len(frames))], size * 8 / (len(frames) / FPS) / 1e6

arr = lambda im: np.asarray(im, np.float32) / 255
img = lambda a: Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8))
LUMA = np.array([.2126, .7152, .0722], np.float32)

def neighbours(a):
    p = np.pad(a, ((1, 1), (1, 1)) + ((0, 0),) * (a.ndim - 2), mode="edge")
    return p[:-2, 1:-1], p[2:, 1:-1], p[1:-1, :-2], p[1:-1, 2:], p

def app_adaptive(a):                    # SharpenFilters.jsx #dex-sharpen-adaptive
    n, s, w, e, _ = neighbours(a); return np.clip(1.72 * a - .18 * (n + s + w + e), 0, 1)
def app_ultra(a):                       # #dex-sharpen-ultra + contrast(1.04)
    n, s, w, e, p = neighbours(a)
    d = p[:-2, :-2] + p[:-2, 2:] + p[2:, :-2] + p[2:, 2:]
    c = np.clip(3.0 * a - .35 * (n + s + w + e) - .15 * d, 0, 1)
    return np.clip((c - .5) * 1.04 + .5, 0, 1)
def cas(a, sharpness=.5):               # AMD FidelityFX CAS idea (no upscaling): the weight shrinks where contrast is already high
    n, s, w, e, _ = neighbours(a)
    lo = np.minimum.reduce([a, n, s, w, e]); hi = np.maximum.reduce([a, n, s, w, e])
    amp = np.sqrt(np.clip(np.minimum(lo, 1 - hi) / np.maximum(hi, 1e-4), 0, 1))
    k = -amp / (8 - 3 * sharpness)
    return np.clip((a + k * (n + s + w + e)) / (1 + 4 * k), 0, 1)
def luma_clamped(a, amount=.6):         # sharpen brightness only; never go past the neighbours' range (no halo, no colour fringe)
    y = a @ LUMA
    n, s, w, e, _ = neighbours(y)
    new = y + amount * (y - (n + s + w + e) / 4)
    new = np.clip(new, np.minimum.reduce([y, n, s, w, e]), np.maximum.reduce([y, n, s, w, e]))
    return np.clip(a + (new - y)[..., None], 0, 1)

POST = {"off (duz)": lambda a: a, "bugunku adaptive": app_adaptive, "bugunku ultra": app_ultra, "CAS 0.5": cas, "luma+kirpma 0.6": luma_clamped}

def measure(shown, ref):
    """PSNR of brightness; edge acutance relative to the reference; halo = how far pixels leave the reference's 3x3 range;
    flicker = frame-to-frame change of the error while scrolling (what reads as shimmering)."""
    psnr, edge, halo, errs = [], [], [], []
    for s, r in zip(shown, ref):
        ys, yr = s @ LUMA, r @ LUMA
        psnr.append(10 * np.log10(1 / np.mean((ys - yr) ** 2)))
        edge.append(np.abs(np.diff(ys, axis=1)).sum() / np.abs(np.diff(yr, axis=1)).sum())
        _, _, _, _, p = neighbours(yr)
        stack = np.stack([p[i:i+yr.shape[0], j:j+yr.shape[1]] for i in range(3) for j in range(3)])
        over = np.maximum(ys - stack.max(0), 0) + np.maximum(stack.min(0) - ys, 0)
        halo.append((over > 8/255).mean() * 100)
        errs.append(ys - yr)
    flick = np.mean([np.abs(errs[i] - errs[i-1]).mean() for i in range(1, len(errs))]) * 255
    return f"PSNR {np.mean(psnr):5.2f} dB | kenar {np.mean(edge):4.2f}x | hale %{np.mean(halo):5.2f} | titreme {flick:5.2f}"

one, two, four, onehalf = render(1, N), render(2, N), render(4, N), render(1.5, N)
ref = [arr(f.resize((W, H), Image.BOX)) for f in four]           # "ideal" antialiasing for a 600x600 screen
crops = {}
def report(label, frames, mbps_used, post):
    shown = [post(f) for f in frames]
    print(f"{label:34s} {mbps_used:5.2f} Mbps | {measure(shown[10:], ref[10:])}")
    return shown[-1]

print("--- 1:1 (telefon 600x600 yolluyor), 8 Mbps tavan")
dec, used = codec(one, 8)
for name, post in POST.items():
    crops[name] = report(f"1:1 {name}", [arr(f) for f in dec], used, post)
print("--- kaynak (kodlamasiz) ve 4:4:4")
report("1:1 kodlamasiz", [arr(f) for f in one], 0, lambda a: a)
dec444, u = codec(one, 8, "yuv444p"); report("1:1 4:4:4 duz (telefon yapamaz)", [arr(f) for f in dec444], u, lambda a: a)
print("--- ust ornekleme: telefon buyuk yollar, PC kucultur")
for s, frames in ((1.5, onehalf), (2, two)):
    for mbps in (8, 16):
        d, u = codec(frames, mbps)
        for fname, f in (("bilinear", Image.BILINEAR), ("lanczos", Image.LANCZOS)):
            small = [arr(x.resize((W, H), f)) for x in d]
            c = report(f"{s}x {fname} {mbps}M", small, u, lambda a: a)
            if mbps == 16 and fname == "lanczos": crops[f"{s}x lanczos 16M"] = c
            if s == 2 and mbps == 16 and fname == "lanczos":
                crops["2x + CAS 0.3"] = report("2x lanczos 16M + CAS 0.3", small, u, lambda a: cas(a, .3))
print("--- dusuk bitrate (hizli hareket / Wi-Fi), 1:1")
dec, used = codec(one, 2)
for name in ("off (duz)", "bugunku adaptive", "CAS 0.5", "luma+kirpma 0.6"):
    report(f"1:1 2M {name}", [arr(f) for f in dec], used, POST[name])

# comparison sheet: the same crop of the last frame, enlarged 4x with no smoothing
tiles = {"referans (ideal)": ref[-1], **crops}
box = (0, 60, 190, 190); Z = 4
tw, th = (box[2] - box[0]) * Z, (box[3] - box[1]) * Z
sheet = Image.new("RGB", (tw * 3 + 20, (th + 26) * ((len(tiles) + 2) // 3)), "white")
draw = ImageDraw.Draw(sheet)
for i, (name, a) in enumerate(tiles.items()):
    x, y = (i % 3) * (tw + 10), (i // 3) * (th + 26)
    draw.text((x + 4, y + 6), name, fill="black")
    sheet.paste(img(a).crop(box).resize((tw, th), Image.NEAREST), (x, y + 26))
sheet.save(f"{OUT}/karsilastirma.png")
