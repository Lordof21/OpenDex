"""REAL ScrcpyServer.connect_sockets against a fake adb forward: time lost between 'server is ready' and 'we are connected'.
usage: python window_open.py REPO"""
import asyncio, random, sys, time, statistics
from pathlib import Path
sys.path.insert(0, str(Path(sys.argv[1]) / "backend"))
from app.windows.scrcpy_launcher import ScrcpyServer

async def trial(ready_after, delay):
    t0 = time.perf_counter(); n = {"c": 0}; ready_conns = []
    async def fwd(reader, writer):
        if time.perf_counter() - t0 < ready_after:   # adb accepts, the phone is not listening yet, adb closes
            writer.close(); return
        ready_conns.append(writer)
        if len(ready_conns) == 1:
            writer.write(b"\0" + b"fake".ljust(64, b"\0") + b"h264" + (1 << 63).to_bytes(8, "big") + (720).to_bytes(4, "big"))
        await reader.read()
    s = await asyncio.start_server(fwd, "127.0.0.1", 0)
    server = ScrcpyServer.__new__(ScrcpyServer)
    server.local_port = s.sockets[0].getsockname()[1]
    server.device_path = "x"
    await server.connect_sockets(video=True, audio=False, control=True, retries=int(7.5 / delay), retry_delay_s=delay)
    lost = (time.perf_counter() - t0 - ready_after) * 1000
    for w in ready_conns: w.close()
    s.close()
    return lost

async def main():
    for delay in (0.15, 0.05, 0.02):
        random.seed(7)
        v = sorted([await trial(random.uniform(0.3, 0.9), delay) for _ in range(60)])
        print(f"retry_delay={delay*1000:.0f}ms  lost mean={statistics.mean(v):.1f}ms p95={v[int(.95*59)]:.1f}ms  (theory mean={delay*500:.0f}ms)")

asyncio.run(main())
