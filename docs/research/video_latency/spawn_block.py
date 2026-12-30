"""How long does starting a program hold the event loop? Run on the Windows PC: python spawn_block.py "C:\\path\\adb.exe" """
import asyncio, sys, time
async def main():
    exe = sys.argv[1] if len(sys.argv) > 1 else "true"; gaps = []; stop = False
    async def ticker():
        last = time.perf_counter()
        while not stop:
            await asyncio.sleep(0); now = time.perf_counter(); gaps.append((now - last) * 1000); last = now
    t = asyncio.create_task(ticker()); calls = []
    for _ in range(30):
        a = time.perf_counter(); p = await asyncio.create_subprocess_exec(exe, *(["version"] if len(sys.argv) > 1 else []), stdout=-3)
        calls.append((time.perf_counter() - a) * 1000); await p.wait(); await asyncio.sleep(0.05)
    stop = True; await t; gaps.sort(); calls.sort()
    print(f"spawn call p50={calls[15]:.2f}ms max={calls[-1]:.2f}ms | longest loop stall={gaps[-1]:.2f}ms")
asyncio.run(main())
