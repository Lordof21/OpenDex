"""MODEL (not a measurement) of one classic adb stream without delayed_ack: one A_WRTE in flight; whatever arrived meanwhile
is batched into the next one. Added latency = delivery - capture - serialisation. RTT values: docs/research/DATA_PATH_INTERFERENCE.md."""
import random
def run(rtt_ms, interval_ms, jitter=0.3, n=20000, seed=1):
    rnd = random.Random(seed); free = 0.0; out = []; i = 0
    while i < n:
        send = max(free, i * interval_ms); j = i
        while j < n and j * interval_ms <= send: j += 1
        rtt = rtt_ms * (1 + rnd.uniform(-jitter, jitter)); free = send + rtt
        out += [send + rtt / 2 - k * interval_ms for k in range(i, j)]; i = j
    out.sort(); return sum(out) / n, out[int(n * .95)]
for name, rtt in [("USB-benzeri", 2), ("Wi-Fi bosta", 7.3), ("dosya cekerken", 19.1), ("ayni yonde dolu", 41.1), ("adb burst", 390)]:
    for fps in (60, 30):
        m, p = run(rtt, 1000 / fps)
        print(f"{name:16} RTT={rtt:6}ms {fps}fps  mean={m:7.1f}ms p95={p:7.1f}ms  (RTT/2={rtt/2:.1f})")
