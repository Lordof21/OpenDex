"""Fake phone -> REAL read_video_socket + FrameBroadcaster + /ws/video -> REAL videoDecoder.js in Chromium.
usage: python video_e2e.py REPO  (serves od.js and *.h264 next to this file)"""
import asyncio, json, os, sys, time, re
from pathlib import Path
from types import SimpleNamespace
REPO = Path(sys.argv[1]); HERE = Path(__file__).parent
sys.path.insert(0, str(REPO / "backend"))
import uvicorn
from fastapi import FastAPI
from fastapi.responses import FileResponse, HTMLResponse
from app.api.websockets import ws_router
from app.streams.broadcaster import BroadcasterRegistry
from app.streams.video_stream import read_video_socket

def now_us(): return time.time_ns() // 1000

def access_units(path):
    data = path.read_bytes()
    aus = [a for a in re.split(rb"(?=\x00\x00\x00\x01\x09)", data) if a]
    nals = [n for n in re.split(rb"(?=\x00\x00\x00\x01)|(?<!\x00)(?=\x00\x00\x01)", aus[0]) if n]
    cfg = b"".join(n for n in nals if (n.lstrip(b"\x00")[1] & 0x1f) in (7, 8))
    frames = []
    for au in aus:
        parts = [n for n in re.split(rb"(?=\x00\x00\x00\x01)|(?<!\x00)(?=\x00\x00\x01)", au) if n]
        keep = [n for n in parts if (n.lstrip(b"\x00")[1] & 0x1f) not in (7, 8, 9, 6)]
        key = any((n.lstrip(b"\x00")[1] & 0x1f) == 5 for n in keep)
        frames.append((b"".join(keep), key))
    return cfg, frames

FLAG_CONFIG, FLAG_KEY = 1 << 62, 1 << 61
def packet(flags, payload): return flags.to_bytes(8, "big") + len(payload).to_bytes(4, "big") + payload

reg = BroadcasterRegistry(); backend_in = {}; CASE = {}
app = FastAPI(); app.include_router(ws_router)
app.state.ctx = SimpleNamespace(broadcasters=reg)
@app.get("/")
def page(): return HTMLResponse("<canvas id=c></canvas><script src=/od.js></script>")
@app.get("/od.js")
def js(): return FileResponse(HERE / "od.js", media_type="text/javascript")

async def on_chunk_for(b):
    async def on_chunk(meta, chunk):
        if not meta.is_config: backend_in[meta.pts_us] = now_us()
        if meta.is_config: b.remember_config(chunk)
        await b.broadcast(chunk, is_key_frame=meta.is_key_frame, is_config=meta.is_config)
    return on_chunk

async def fake_phone(writer, size, pattern):
    cfg, frames = access_units(HERE / f"{size}.h264")
    async def send(data):                      # like scrcpy: header and payload are two writes
        writer.write(data[:12]); writer.write(data[12:]); await writer.drain()
    await send(packet(FLAG_CONFIG, cfg))
    t0 = time.perf_counter(); i = 0
    for offset in pattern:                     # seconds at which the phone's screen "changes"
        delay = t0 + offset - time.perf_counter()
        if delay > 0: await asyncio.sleep(delay)
        payload, key = frames[i]; i += 1
        await send(packet(now_us() | (FLAG_KEY if key else 0), payload))

PATTERNS = {
    "60fps": [i / 60 for i in range(600)],
    # the phone sends only changes: one change every 500 ms, then KEY_REPEAT_PREVIOUS_FRAME_AFTER repeats it once, 100 ms later
    "sparse": [t for k in range(30) for t in (k * 0.5, k * 0.5 + 0.1)],
}

async def main():
    from playwright.async_api import async_playwright
    results = []
    async with async_playwright() as pw:
        br = await pw.chromium.launch(executable_path=os.environ.get("CHROMIUM") or None)
        for deflate in (True, False):
            srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=8710, log_level="error", ws_per_message_deflate=deflate))
            st = asyncio.create_task(srv.serve())
            while not srv.started: await asyncio.sleep(0.05)
            for size in ("1280x720", "1920x1080"):
                for name, pattern in PATTERNS.items():
                    wid = f"{size}-{name}-{int(deflate)}"
                    b = reg.get_or_create(wid); backend_in.clear()
                    page = await br.new_page(); page.on("console", lambda m: print("CONSOLE", m.text, file=sys.stderr) if m.type=="error" else None); page.on("pageerror", lambda e: print("PAGEERR", e, file=sys.stderr)); await page.goto(f"http://127.0.0.1:{8710}/")
                    off = []
                    for _ in range(20):
                        a = now_us(); t = await page.evaluate("(performance.timeOrigin+performance.now())*1000"); z = now_us()
                        off.append((z - a, t - (a + z) / 2))
                    offset = min(off)[1]
                    await page.evaluate("""([wid]) => {
                      window.recv = new Map(); window.paint = new Map();
                      const now = () => (performance.timeOrigin + performance.now()) * 1000;
                      const d = new OD.WindowVideoDecoder(document.getElementById('c'));
                      const wire = d._onWireChunk.bind(d), p = d._paint.bind(d);
                      d._onWireChunk = (buf) => { const v = new DataView(buf); const f = v.getBigUint64(0);
                        if (!((f >> 62n) & 1n)) recv.set(Number(f & ((1n << 61n) - 1n)), now()); wire(buf); };
                      d._paint = (frame) => { const ts = frame.timestamp; p(frame); paint.set(ts, now()); };
                      d.connect('/ws/video/' + wid); window.d = d; }""", [wid])
                    # videoDecoder builds its URL with the app's own wsUrl(); point it at this server
                    for _ in range(100):
                        if b.client_count: break
                        await asyncio.sleep(0.05)
                    assert b.client_count, "decoder did not connect"
                    done = asyncio.Event()
                    async def phone(reader, writer):
                        await fake_phone(writer, size, pattern); await done.wait(); writer.close()
                    tcp = await asyncio.start_server(phone, "127.0.0.1", 0)
                    r, w = await asyncio.open_connection(*tcp.sockets[0].getsockname())
                    cpu0 = time.process_time()
                    pump = asyncio.create_task(read_video_socket(r, await on_chunk_for(b)))
                    await asyncio.sleep(pattern[-1] + 1.5)
                    cpu = time.process_time() - cpu0
                    recv = dict(await page.evaluate("[...recv]")); paint = dict(await page.evaluate("[...paint]"))
                    done.set(); w.close(); pump.cancel(); tcp.close(); await page.close(); reg.remove(wid)
                    rows = [((backend_in[k] - k) / 1000, (recv[int(k)] - offset - backend_in[k]) / 1000,
                             (paint[int(k)] - recv[int(k)]) / 1000, (paint[int(k)] - offset - k) / 1000)
                            for k in backend_in if int(k) in recv and int(k) in paint]
                    pct = lambda i, q: round(sorted(x[i] for x in rows)[int((len(rows) - 1) * q)], 2)
                    res = dict(deflate=deflate, size=size, pattern=name, sent=len(pattern), painted=len(rows), cpu_s=round(cpu, 3),
                               **{f"{n}_{lab}": pct(i, q) for i, n in enumerate(["phone_backend", "backend_browser", "decode_paint", "total"])
                                  for lab, q in (("p50", .5), ("p95", .95))})
                    print(json.dumps(res), flush=True); results.append(res)
            srv.should_exit = True; await st
        await br.close()

asyncio.run(main())
