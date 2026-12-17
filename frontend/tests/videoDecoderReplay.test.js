// A client that joins a running stream (a PiP that opens) is first sent the cached pictures: the last keyframe and the frames
// since it. They must be decoded, and they must not be shown: painted, they are seconds of old video played fast before the live one.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({ wsUrl: (p) => `ws://test${p}` }));

import { WindowVideoDecoder } from '../src/media/videoDecoder.js';

let made;
let sockets;

class FakeDecoder {
  constructor(init) {
    this.init = init;
    this.state = 'unconfigured';
    this.decodeQueueSize = 0;
    this.queued = [];
    this.ondequeue = null;
    made.push(this);
  }
  configure() { this.state = 'configured'; }
  decode(chunk) { this.queued.push(chunk); this.decodeQueueSize += 1; }
  close() { this.state = 'closed'; }
  /** The hardware finishes one chunk and hands its picture out. */
  step() {
    const chunk = this.queued.shift();
    this.decodeQueueSize -= 1;
    this.ondequeue?.();
    const frame = { timestamp: chunk.timestamp, displayWidth: 100, displayHeight: 200, closed: false, close() { this.closed = true; } };
    frames.push(frame);
    this.init.output(frame);
  }
}

class FakeChunk {
  constructor(init) { Object.assign(this, init); }
}

class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  constructor() { this.readyState = 1; sockets.push(this); }
  send() {}
  close() {}
}

const SPS = new Uint8Array([0, 0, 0, 1, 0x67, 0x64, 0x00, 0x2a, 0xac]);
const HEVC_VPS = new Uint8Array([0, 0, 0, 1, 0x40, 0x01, 0x0c, 0x01]);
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

const STEP_US = 16_667;
let decoder;
let painted;
let frames;
let now;

const socket = () => sockets.at(-1);
const receive = (data) => socket().onmessage({ data });
const announce = (n) => receive(JSON.stringify({ replay: n }));
const config = () => receive(wire(SPS, { config: true }));
const key = (i) => receive(wire(NAL(0), { pts: i * STEP_US, key: true }));
const delta = (i) => receive(wire(NAL(i), { pts: i * STEP_US }));

/** The keyframe and the deltas after it, `n` pictures in all, the way the backend replays them. */
function replay(n) {
  config();
  key(0);
  for (let i = 1; i < n; i += 1) delta(i);
}

/** Lets the hardware work through everything it holds, `msPerFrame` a picture (slow enough for the pacer's 66 ms rule to fire). */
function decodeAll(msPerFrame = 25) {
  const hw = made.at(-1);
  while (hw.queued.length) {
    now += msPerFrame;
    hw.step();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  made = [];
  sockets = [];
  painted = [];
  frames = [];
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('VideoDecoder', FakeDecoder);
  vi.stubGlobal('EncodedVideoChunk', FakeChunk);
  vi.stubGlobal('WebSocket', FakeSocket);
  decoder = new WindowVideoDecoder({ getContext: () => ({}), width: 0, height: 0 });
  decoder._paint = (frame) => {
    painted.push(frame.timestamp / STEP_US);
    frame.close();
  };
  decoder.connect('/ws/video/w1');
});

afterEach(() => {
  decoder.destroy();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the pictures a joining client is replayed', () => {
  it('are decoded but not shown: the first picture on screen is the newest one', () => {
    announce(100);
    replay(100);
    decodeAll();
    expect(painted).toEqual([99]);
  });

  it('are all closed: nothing is left holding decoded pixels', () => {
    announce(100);
    replay(100);
    decodeAll();
    expect(frames).toHaveLength(100);
    expect(frames.every((f) => f.closed)).toBe(true);
  });

  it('live pictures after them are shown as usual', () => {
    announce(30);
    replay(30);
    decodeAll();
    delta(30);
    decodeAll();
    delta(31);
    decodeAll();
    expect(painted).toEqual([29, 30, 31]);
  });

  it('a live keyframe that cuts the replay short ends it', () => {
    announce(100);
    replay(10);
    key(500);
    decodeAll();
    expect(painted).toEqual([500]);
  });

  it('a decoder that keeps the last picture to itself does not leave the window empty', () => {
    announce(20);
    replay(20);
    const hw = made.at(-1);
    while (hw.queued.length > 1) { now += 25; hw.step(); }
    hw.queued.length = 0;
    hw.decodeQueueSize = 0;               // the hardware took the last chunk and will not answer until more arrives
    expect(painted).toEqual([]);
    vi.advanceTimersByTime(WindowVideoDecoder.REPLAY_SETTLE_MS + 1);
    expect(painted).toEqual([18]);
  });

  it('a slow decoder is waited for while it still has work', () => {
    announce(40);
    replay(40);
    const hw = made.at(-1);
    now += 25;
    hw.step();
    vi.advanceTimersByTime(WindowVideoDecoder.REPLAY_SETTLE_MS * 3);
    expect(painted).toEqual([]);
    decodeAll();
    expect(painted).toEqual([39]);
  });

  it('but not for ever', () => {
    announce(40);
    replay(40);
    const hw = made.at(-1);
    now += 25;
    hw.step();
    now += WindowVideoDecoder.REPLAY_MAX_MS;
    vi.advanceTimersByTime(WindowVideoDecoder.REPLAY_SETTLE_MS + 1);
    expect(painted).toEqual([0]);
  });

  it('a resync in the middle closes the picture that was held back', () => {
    announce(40);
    replay(40);
    const hw = made.at(-1);
    now += 25;
    hw.step();
    decoder._resyncDecoder(null);
    expect(frames[0].closed).toBe(true);
    vi.advanceTimersByTime(WindowVideoDecoder.REPLAY_MAX_MS * 2);
    expect(painted).toEqual([]);
  });

  it('a stream with no announcement is shown from its first picture, as before', () => {
    config();
    key(0);
    decodeAll();
    expect(painted).toEqual([0]);
  });

  it('survive a changed stream format arriving with them (a reconnect after a resize)', () => {
    config();
    key(0);
    decodeAll();
    painted.length = 0;
    announce(20);
    receive(wire(HEVC_VPS, { config: true }));
    key(100);
    for (let i = 101; i < 120; i += 1) delta(i);
    decodeAll();
    expect(painted).toEqual([119]);
  });

  it('a text message that is not an announcement is ignored', () => {
    receive('hello');
    receive(JSON.stringify({ other: 1 }));
    config();
    key(0);
    decodeAll();
    expect(painted).toEqual([0]);
  });
});
