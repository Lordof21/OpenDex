"""The app's own sharpPresenter on a 2x stream shown at 1x.  usage: python presenter.py OUT_DIR SP_BUNDLE_JS"""
import base64, io, sys
import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright
SP = sys.argv[2]
src = open(__file__.replace("presenter.py", "quality.py")).read()
exec(src[:src.index('one, two, four, onehalf =')])
one, two, four = render(1, N), render(2, N), render(4, N)
ref = arr(four[-1].resize((W, H), Image.BOX))
d2, _ = codec(two, 16)
buf = io.BytesIO(); d2[-1].save(buf, "PNG")
url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROMIUM") or None, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
    page = b.new_page(); page.set_content("<body></body>"); page.add_script_tag(path=SP)
    for strength in (0, 0.35):
        data = page.evaluate("""async ([url, s]) => { const im = new Image(); im.src = url; await im.decode();
            const c = document.createElement('canvas'); const api = SP.createSharpPresenter(c); if (!api) return null;
            api.present(im, 600, 600, s); return c.toDataURL(); }""", [url, strength])
        assert data, "WebGL2 unavailable"
        out = Image.open(io.BytesIO(base64.b64decode(data.split(",")[1]))).convert("RGB")
        out.save(f"{OUT}/presenter_{strength}.png")
        print(f"2x + uygulamanin sharpPresenter'i, keskinlik {strength}: {measure([arr(out)]*2, [ref]*2).rsplit('|', 1)[0]}")
    b.close()
def sheet():
    rows = [("bugun 1:1 (varsayilan adaptive)", img(app_adaptive(arr(codec(one, 8)[0][-1])))),
            ("telefon 2x + mevcut sharpPresenter (keskinlik 0.35)", Image.open(f"{OUT}/presenter_0.35.png")),
            ("referans (ideal)", img(ref))]
    box, z = (0, 62, 150, 150), 6
    tw, th = 150*z, 88*z
    from PIL import ImageDraw, ImageFont
    s = Image.new("RGB", (tw, (th+30)*3), (40, 40, 40)); d = ImageDraw.Draw(s)
    for i, (n, im) in enumerate(rows):
        d.text((6, i*(th+30)+5), n, fill="white", font=ImageFont.load_default(size=18))
        s.paste(im.crop(box).resize((tw, th), Image.NEAREST), (0, i*(th+30)+30))
    s.save(f"{OUT}/4_uygulamanin_kucultucusu.png")
sheet()
