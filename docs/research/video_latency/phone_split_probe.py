"""ON A REAL PHONE: does the 12-byte frame header arrive apart from its payload, and how much later does the payload come?
Start a scrcpy server by hand with video only (audio=false control=false), `adb forward tcp:27999 localabstract:scrcpy_<scid>`, then:
python phone_split_probe.py 27999"""
import socket, struct, sys, time
s = socket.create_connection(("127.0.0.1", int(sys.argv[1])))
buf = b""; frames = split = 0; delays = []; skip = 1 + 64 + 4; pending = None
t_end = time.time() + 60
while time.time() < t_end:
    d = s.recv(1 << 20); now = time.perf_counter()
    if not d: break
    buf += d
    if skip:
        k = min(skip, len(buf)); buf = buf[k:]; skip -= k
        if skip: continue
    if pending is not None and buf: delays.append((now - pending) * 1000); pending = None
    while len(buf) >= 12:
        if buf[0] & 0x80: buf = buf[12:]; continue              # session packet
        size = struct.unpack("!I", buf[8:12])[0]
        if len(buf) == 12: split += 1; pending = now; frames += 1; buf = b"HDR" + buf; break
        if len(buf) < 12 + size: break
        buf = buf[12 + size:]; frames += 1
    if buf[:3] == b"HDR":
        hdr, buf = buf[3:15], buf[15:]; need = struct.unpack("!I", hdr[8:12])[0]
        while len(buf) < need:
            d = s.recv(1 << 20); now = time.perf_counter()
            if pending is not None: delays.append((now - pending) * 1000); pending = None
            buf += d
        buf = buf[need:]
delays.sort()
print(f"frames={frames} header_alone={split} ({100*split/max(frames,1):.1f}%)", f"payload_after p50={delays[len(delays)//2]:.2f}ms" if delays else "")
