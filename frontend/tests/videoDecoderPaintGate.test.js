// The paint gate (videoDecoder.setVisible): a window nobody can see keeps decoding — the reference chain must not break — but
// draws only the first frame, a frame of a new size, and one a second. Seen again, the newest frame is drawn at once.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({ wsUrl: (p) => `ws://test${p}` }));

import { WindowVideoDecoder } from '../src/media/videoDecoder.js';

let made;
let painted;
let frames;
let now;
let size;

class FakeDecoder {
  constructor(init) {
    this.init = init;
    this.state = 'unconfigured';
    this.decodeQueueSize = 0;
    this.queued = [];
    made.push(this);
  }
  configure() { this.state = 'configured'; }
  decode(chunk) { this.queued.push(chunk); this.decodeQueueSize += 1; }
  close() { this.state = 'closed'; }
  step() {
    const chunk = this.queued.shift();
    this.decodeQueueSize -= 1;
    this.ondequeue?.();
    const frame = { timestamp: chunk.timestamp, displayWidth: size.w, displayHeight: size.h, closed: false, close() { this.closed = true; } };
    frames.push(frame);
    this.init.output(frame);
  }
}
class FakeChunk { constructor(init) { Object.assign(this, init); } }
class FakeSocket {
  static OPEN = 1;
  constructor() { this.readyState = 1; sockets.push(this); }
  send() {}
  close() {}
}
let sockets;

const SPS = new Uint8Array([0, 0, 0, 1, 0x67, 0x64, 0x00, 0x2a, 0xac]);
const NAL = (n) => new Uint8Array([0, 0, 0, 1, 0x41, n & 0xff, 0x11]);
function wire(payload, { pts = 0, config = false, key = false } = {}) {
  let flags = BigInt(pts);
  if (config) flags |= 1n << 62n;
  if (key) flags |= 1n << 61n;
  const buf = new ArrayBuffer(12 + payload.length);
  const view = new DataView(buf);
  view.setBigUint64(0, flags);
  view.setUint32(8, payload.length);
  new Uint8Array(buf, 12).set(payload);
  return buf;
}
const receive = (data) => sockets.at(-1).onmessage({ data });
/** Frame `i` arrives and is decoded, 20 ms after the previous one. */
function frame(i) {
  if (i === 0) {
    receive(wire(SPS, { config: true }));
    receive(wire(NAL(0), { pts: 0, key: true }));
  } else {
    receive(wire(NAL(i), { pts: i * 1000 }));
  }
  now += 20;
  made.at(-1).step();
}

let decoder;
beforeEach(() => {
  vi.useFakeTimers();
  made = [];
  sockets = [];
  painted = [];
  frames = [];
  now = 1000;
  size = { w: 100, h: 200 };
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('VideoDecoder', FakeDecoder);
  vi.stubGlobal('EncodedVideoChunk', FakeChunk);
  vi.stubGlobal('WebSocket', FakeSocket);
  decoder = new WindowVideoDecoder({ getContext: () => ({}), width: 0, height: 0 });
  // The real _paint draws on a canvas; here it records and keeps the size bookkeeping the gate relies on.
  decoder._paint = (f) => {
    painted.push(f.timestamp / 1000);
    decoder.currentFrameWidth = f.displayWidth;
    decoder.currentFrameHeight = f.displayHeight;
    decoder.firstFrameSeen = true;
    f.close();
  };
  decoder.connect('/ws/video/w1');
});

afterEach(() => {
  decoder.destroy();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a window nobody can see', () => {
  it('still draws its first frame', () => {
    decoder.setVisible(false);
    frame(0);
    expect(painted).toEqual([0]);
  });

  it('decodes every frame but draws about one a second', () => {
    frame(0);
    decoder.setVisible(false);
    for (let i = 1; i <= 100; i += 1) frame(i);          // 2 s of 50 fps
    expect(made.at(-1).queued).toHaveLength(0);           // nothing was left undecoded
    expect(painted.length).toBeGreaterThanOrEqual(2);
    expect(painted.length).toBeLessThanOrEqual(4);
  });

  it('draws the newest frame the moment it is seen again', () => {
    frame(0);
    decoder.setVisible(false);
    for (let i = 1; i <= 10; i += 1) frame(i);
    expect(painted).toEqual([0]);
    decoder.setVisible(true);
    expect(painted).toEqual([0, 10]);
  });

  it('a frame of a new size is drawn at once (the resize flow waits for it)', () => {
    frame(0);
    decoder.setVisible(false);
    frame(1);
    size = { w: 120, h: 240 };
    frame(2);
    expect(painted).toEqual([0, 2]);
  });

  it('closes every frame it skipped: no decoded pixels are held but the newest', () => {
    frame(0);
    decoder.setVisible(false);
    for (let i = 1; i <= 10; i += 1) frame(i);
    expect(frames.filter((f) => !f.closed)).toHaveLength(1);
    decoder.destroy();
    expect(frames.every((f) => f.closed)).toBe(true);
  });

  it('seen windows draw every frame as before', () => {
    for (let i = 0; i <= 10; i += 1) frame(i);
    expect(painted).toHaveLength(11);
  });
});
