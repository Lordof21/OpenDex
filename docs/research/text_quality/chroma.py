"""1:1 colour text: what an RDP-AVC444-style extra frame would give, and what a PC-only reconstruction gives.
Reference = the 1x source itself.  usage: python chroma.py OUT_DIR   (needs numpy, Pillow, playwright, ffmpeg with libx265)"""
import os, subprocess, sys, tempfile
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
W = H = 600; N = 30; STEP = 3

def row(text, fg, bg="#fafafa", size=14):
    return f'<div style="font-size:{size}px;color:{fg};background:{bg};line-height:{size+10}px;padding:0 8px;white-space:nowrap">{text}</div>'
T = "Ayarlar Bildirimler 14:30 Il1| O0 rn m kirmizi mavi yesil"
BLOCK = [row(T, "#c62828"), row(T, "#1565c0"), row(T, "#2e7d32", size=12), row(T, "#111"), row(T, "#666", size=12),
         row(T, "#fff", "#1565c0"), row(T, "#e53935", "#121212"), row(T, "#d32f2f", "#1976d2")]   # last: hostile, similar brightness
HTML = f'<body style="margin:0;background:#fafafa;font-family:sans-serif"><div id=p>{"".join(BLOCK * 6)}</div></body>'

frames = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROMIUM") or None)
    page = b.new_page(viewport={"width": W, "height": H}); page.set_content(HTML)
    for i in range(N):
        page.evaluate(f"document.getElementById('p').style.transform='translateY({-i*STEP}px)'")
        page.screenshot(path=f"{OUT}/_f.png")
        frames.append(np.asarray(Image.open(f"{OUT}/_f.png").convert("RGB"), np.float32) / 255)
    b.close()
os.remove(f"{OUT}/_f.png")

KR, KB = .2126, .0722                                   # BT.709
def to_yuv(a):
    y = KR*a[..., 0] + (1-KR-KB)*a[..., 1] + KB*a[..., 2]
    return y, (a[..., 2]-y)/(2*(1-KB)), (a[..., 0]-y)/(2*(1-KR))
def to_rgb(y, u, v):
    r = y + 2*(1-KR)*v; bl = y + 2*(1-KB)*u
    return np.clip(np.stack([r, (y-KR*r-KB*bl)/(1-KR-KB), bl], -1), 0, 1)
q_y = lambda y: (16 + 219*y + .5).clip(0, 255).astype(np.uint8)
q_c = lambda c: (128 + 224*c + .5).clip(0, 255).astype(np.uint8)
d_y = lambda y: (y.astype(np.float32)-16)/219
d_c = lambda c: (c.astype(np.float32)-128)/224
down = lambda c: (c[0::2, 0::2] + c[1::2, 0::2] + c[0::2, 1::2] + c[1::2, 1::2]) / 4
up = lambda c: np.asarray(Image.fromarray(c.astype(np.float32), "F").resize((c.shape[1]*2, c.shape[0]*2), Image.BILINEAR))

def hevc(planes, w, h, mbps, pix):
    """planes: list per frame of (Y,U,V) uint8 -> decoded same, and the bit rate used."""
    raw = b"".join(x.tobytes() for f in planes for x in f)
    with tempfile.TemporaryDirectory() as d:
        subprocess.run(["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", pix, "-s", f"{w}x{h}", "-r", "30", "-i", "-", "-c:v", "libx265",
            "-x265-params", "log-level=error:bframes=0", "-preset", "veryfast", "-tune", "zerolatency", "-b:v", f"{mbps}M",
            "-maxrate", f"{mbps}M", "-bufsize", f"{mbps/8}M", "-g", "3600", f"{d}/a.mp4"], input=raw, check=True)
        out = subprocess.run(["ffmpeg", "-v", "error", "-i", f"{d}/a.mp4", "-f", "rawvideo", "-pix_fmt", pix, "-"], capture_output=True, check=True).stdout
        size = os.path.getsize(f"{d}/a.mp4")
    shapes = [(h, w)] + [((h, w) if pix == "yuv444p" else (h//2, w//2))]*2
    res, at = [], 0
    for _ in planes:
        f = []
        for s in shapes:
            f.append(np.frombuffer(out, np.uint8, s[0]*s[1], at).reshape(s)); at += s[0]*s[1]
        res.append(f)
    return res, size*8/(len(planes)/30)/1e6

yuv = [to_yuv(f) for f in frames]
main, main_mbps = hevc([(q_y(y), q_c(down(u)), q_c(down(v))) for y, u, v in yuv], W, H, 8, "yuv420p")

def box3(a):
    p = np.pad(a, 1, mode="edge")
    return sum(p[i:i+a.shape[0], j:j+a.shape[1]] for i in range(3) for j in range(3)) / 9
def guided(y, clow, ylow, eps):
    """colour follows brightness inside a small window: c = a*y + b, fitted on the small planes, applied to the full one."""
    my, mc = box3(ylow), box3(clow)
    a = (box3(ylow*clow) - my*mc) / (box3(ylow*ylow) - my*my + eps)
    return up(box3(a))*y + up(box3(mc - a*my))

def standard(i):
    y, u, v = main[i]; return to_rgb(d_y(y), up(d_c(u)), up(d_c(v)))
def pc_planes(i):                                        # PC only, from the decoder's planes
    y, u, v = main[i]; y = d_y(y); yl = down(y)
    return to_rgb(y, guided(y, d_c(u), yl, 1e-4), guided(y, d_c(v), yl, 1e-4))
def pc_rgb(i):                                           # PC only, from the RGB a browser shader gets
    y, u, v = to_yuv(standard(i)); yl = down(y)
    return to_rgb(y, guided(y, down(u), yl, 1e-4), guided(y, down(v), yl, 1e-4))

# RDP-style: a second picture carries the colour that 4:2:0 threw away, through the same 4:2:0 encoder (here: full U and V as grey)
gray = np.full((H, W//2), 128, np.uint8)
aux, aux_mbps = hevc([(np.vstack([q_c(u), q_c(v)]), gray, gray) for _, u, v in yuv], W, 2*H, 8, "yuv420p")
def extra(i):
    return to_rgb(d_y(main[i][0]), d_c(aux[i][0][:H]), d_c(aux[i][0][H:]))
t444, t444_mbps = hevc([(q_y(y), q_c(u), q_c(v)) for y, u, v in yuv], W, H, 8, "yuv444p")
def full(i):
    y, u, v = t444[i]; return to_rgb(d_y(y), d_c(u), d_c(v))

HOSTILE = np.zeros((H, W), bool)
period = sum(int(r.split("line-height:")[1].split("px")[0]) for r in BLOCK)
def measure(fn):
    err, hard, psnr = [], [], []
    for i in range(5, N):
        out, ref = fn(i), frames[i]
        cs = np.stack(to_yuv(out)[1:], -1); cr = np.stack(to_yuv(ref)[1:], -1)
        e = np.abs(cs - cr).sum(-1) * 255
        ys = (np.arange(H) + i*STEP) % period
        hostile = (ys >= period - int(BLOCK[-1].split("line-height:")[1].split("px")[0]))[:, None] & np.ones((1, W), bool)
        coloured = np.abs(cr).max(-1) > .05
        err.append(e[coloured & ~hostile].mean()); hard.append(e[coloured & hostile].mean())
        psnr.append(10*np.log10(1/np.mean((out - ref)**2)))
    return np.mean(err), np.mean(hard), np.mean(psnr)

MODES = [("bugun: 4:2:0", standard, main_mbps), ("PC onarimi (duzlemlerden)", pc_planes, main_mbps),
         ("PC onarimi (tarayicinin RGB'sinden)", pc_rgb, main_mbps), ("RDP tarzi: ek renk karesi", extra, main_mbps + aux_mbps),
         ("gercek 4:4:4 kodlayici (telefonda yok)", full, t444_mbps)]
for name, fn, mbps in MODES:
    e, h, p = measure(fn)
    print(f"{name:42s} {mbps:4.1f} Mbps | renk hatasi {e:5.1f} | zor satir {h:5.1f} | RGB PSNR {p:5.1f} dB")

tiles = [("kaynak", frames[-1])] + [(n, fn(N-1)) for n, fn, _ in MODES[:4]]
# the crop that starts at a red-on-white row of the last frame
off = ((period - (N-1)*STEP) % period)
box = (0, off, 150, off + 200); Z = 5
font = ImageFont.load_default(size=18)
sheet = Image.new("RGB", (750*3 + 24, (1000+30)*2), (40, 40, 40)); d = ImageDraw.Draw(sheet)
for k, (n, a) in enumerate(tiles):
    x, y = (k % 3)*(750+12), (k//3)*1030
    d.text((x+6, y+5), n, fill="white", font=font)
    sheet.paste(Image.fromarray((a*255+.5).astype(np.uint8)).crop(box).resize((750, 1000), Image.NEAREST), (x, y+30))
sheet.save(f"{OUT}/renk_karsilastirma.png")
