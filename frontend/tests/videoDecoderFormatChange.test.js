// A resize (or a codec switch) reaches the decoder as a new config packet, and the keyframe of the new format comes right behind it.
// The decoder has to be replaced; a keyframe must not be asked for (field log 2026-12-16: one arrived, 4 ms later the client asked for another).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({ wsUrl: (p) => `ws://test${p}` }));

import { KEYFRAME_REQUEST, WindowVideoDecoder } from '../src/media/videoDecoder.js';

let made;

class FakeDecoder {
  constructor(init) {
    this.init = init;
    this.state = 'unconfigured';
    this.decodeQueueSize = 0;
    this.decoded = [];
    made.push(this);
  }
  configure() { this.state = 'configured'; }
  decode(chunk) { this.decoded.push(chunk); this.decodeQueueSize += 1; }
  close() { this.state = 'closed'; }
}

class FakeChunk {
  constructor(init) { Object.assign(this, init); }
}

const H264_SPS = new Uint8Array([0, 0, 0, 1, 0x67, 0x64, 0x00, 0x2a, 0xac]);
const HEVC_VPS = new Uint8Array([0, 0, 0, 1, 0x40, 0x01, 0x0c, 0x01]);
const NAL = new Uint8Array([0, 0, 0, 1, 0x41, 0x01, 0x11]);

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

let decoder;
let sent;

const config = (payload) => decoder._onWireChunk(wire(payload, { config: true }));
const key = (pts) => decoder._onWireChunk(wire(NAL, { pts, key: true }));
const delta = (pts) => decoder._onWireChunk(wire(NAL, { pts }));

beforeEach(() => {
  made = [];
  sent = [];
  vi.stubGlobal('VideoDecoder', FakeDecoder);
  vi.stubGlobal('EncodedVideoChunk', FakeChunk);
  vi.stubGlobal('WebSocket', { OPEN: 1, CONNECTING: 0 });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  decoder = new WindowVideoDecoder({ getContext: () => ({}), width: 0, height: 0 });
  decoder.ws = { readyState: 1, send: (m) => sent.push(m), close() {} };
  config(H264_SPS);
  key(0);
  delta(1);
});

afterEach(() => {
  decoder.destroy();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a new stream format', () => {
  it('replaces the decoder without asking for a keyframe, and decodes the one that follows', () => {
    config(HEVC_VPS);
    expect(made).toHaveLength(2);
    expect(made[0].state).toBe('closed');
    key(2);
    expect(sent).toEqual([]);
    expect(made[1].decoded.map((c) => [c.type, c.timestamp])).toEqual([['key', 2]]);
  });

  it('still asks when what follows it is not a keyframe', () => {
    config(HEVC_VPS);
    delta(2);
    expect(sent).toEqual([KEYFRAME_REQUEST]);
  });

  it('a decoder that fails still asks at once', () => {
    made[0].init.error(new Error('Decoding error'));
    expect(sent).toEqual([KEYFRAME_REQUEST]);
  });
});
