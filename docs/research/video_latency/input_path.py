"""(1) Chromium: how long does a move wait in requestAnimationFrame (the pattern of window/phoneInput.js)?
(2) Browser send -> REAL /ws/input -> REAL ControlSocket -> a TCP sink that stands for adb.   usage: python input_path.py REPO"""
import asyncio, json, os, sys, time, struct
from pathlib import Path
from types import SimpleNamespace
sys.path.insert(0, str(Path(sys.argv[1]) / "backend"))
import uvicorn
from fastapi import FastAPI
from fastapi.responses import HTMLResponse
from app.api.websockets import ws_router
from app.windows.scrcpy_launcher import ControlSocket

PAGE = """<div id=t style="width:800px;height:600px;touch-action:none"></div><script>
window.wait=[]; let raf=null;
document.getElementById('t').addEventListener('pointermove', (e) => { if (raf) return; const a = performance.now();
  raf = requestAnimationFrame(() => { raf = null; wait.push(performance.now() - a); }); });
</script>"""
app = FastAPI(); app.include_router(ws_router)
@app.get("/")
def page(): return HTMLResponse(PAGE)

def pct(v, q): v = sorted(v); return round(v[int((len(v) - 1) * q)], 3)

async def main():
    from playwright.async_api import async_playwright
    got = []
    async def sink(reader, writer):
        while True:
            d = await reader.readexactly(32)
            got.append((time.time_ns() / 1e6, struct.unpack("!i", d[10:14])[0]))
    tcp = await asyncio.start_server(sink, "127.0.0.1", 0)
    r, w = await asyncio.open_connection(*tcp.sockets[0].getsockname())
    session = SimpleNamespace(control=ControlSocket(r, w), display_w=2000, display_h=1000)
    app.state.ctx = SimpleNamespace(window_manager=SimpleNamespace(get_session=lambda wid: session), pad_aim=SimpleNamespace(clear=lambda *_: None))
    srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=8710, log_level="error"))
    task = asyncio.create_task(srv.serve())
    while not srv.started: await asyncio.sleep(0.05)
    async with async_playwright() as pw:
        br = await pw.chromium.launch(executable_path=os.environ.get("CHROMIUM") or None)
        p = await br.new_page(); await p.goto("http://127.0.0.1:8710/")
        await p.mouse.move(1, 1)
        for i in range(600):                      # ~125 Hz mouse
            await p.mouse.move(10 + i % 700, 10 + i % 500); await asyncio.sleep(0.008)
        v = await p.evaluate("wait")
        print(json.dumps(dict(test="raf_wait_ms", n=len(v), p50=pct(v, .5), p95=pct(v, .95), max=pct(v, 1))))
        sent = await p.evaluate("""async () => { const ws = new WebSocket('ws://127.0.0.1:8710/ws/input/w');
          await new Promise((r) => ws.onopen = r); const sent = [];
          for (let i = 0; i < 600; i++) { sent.push(performance.timeOrigin + performance.now());
            ws.send(JSON.stringify({type: 'move', x: i, y: 5})); await new Promise((r) => setTimeout(r, 8)); }
          await new Promise((r) => setTimeout(r, 500)); return sent; }""")
        off = []
        for _ in range(20):
            a = time.time_ns() / 1e6; t = await p.evaluate("performance.timeOrigin+performance.now()"); z = time.time_ns() / 1e6
            off.append((z - a, t - (a + z) / 2))
        offset = min(off)[1]
        d = [t - (sent[x] - offset) for t, x in got]
        print(json.dumps(dict(test="browser_to_control_socket_ms", n=len(d), p50=pct(d, .5), p95=pct(d, .95))))
        await br.close()
    srv.should_exit = True; await task

asyncio.run(main())
