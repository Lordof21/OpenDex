// WebKitGTK takes H.264 / HEVC in the MP4 form; and an engine that cannot decode a codec says so once.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({ wsUrl: (p) => p, api: {} }));

import { setPlatformForTest } from '../src/lib/platform.js';
import { GIVE_UP_AFTER_ERRORS, WindowVideoDecoder } from '../src/media/videoDecoder.js';

const hex = (text) => Uint8Array.from(text.trim().split(/\s+/).map((b) => parseInt(b, 16)));
const H264 = hex('00 00 00 01 67 64 00 28 ac 1a d4 1e 01 03 4d 40 40 40 41 e1 10 8d 40 00 00 00 01 68 ea 43 cb');
const NAL = hex('00 00 00 01 65 88 80');
let made;

function wire(payload, { config = false, key = false, pts = 0 } = {}) {
  const buf = new ArrayBuffer(12 + payload.length);
  const view = new DataView(buf);
  view.setBigUint64(0, BigInt(pts) | (config ? 1n << 62n : 0n) | (key ? 1n << 61n : 0n));
  view.setUint32(8, payload.length);
  new Uint8Array(buf, 12).set(payload);
  return buf;
}

function open(onCannotDecode) {
  const decoder = new WindowVideoDecoder({ getContext: () => ({ drawImage() {} }), width: 0, height: 0 }, { onCannotDecode });
  decoder.ws = { readyState: 1, send() {}, close() {} };
  return decoder;
}

beforeEach(() => {
  made = [];
  vi.stubGlobal('VideoDecoder', class {
    constructor(init) { this.init = init; this.state = 'unconfigured'; this.decodeQueueSize = 0; this.decoded = []; made.push(this); }
    configure(config) { this.config = config; this.state = 'configured'; }
    decode(chunk) { this.decoded.push(chunk); }
    close() { this.state = 'closed'; }
  });
  vi.stubGlobal('EncodedVideoChunk', class { constructor(init) { Object.assign(this, init); } });
  vi.stubGlobal('WebSocket', { OPEN: 1, CONNECTING: 0 });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  setPlatformForTest(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('WebKitGTK gets the parameter sets apart and lengths instead of start codes', () => {
  setPlatformForTest({ os: 'linux', engine: 'WebKitGTK' });
  const decoder = open();
  decoder._onWireChunk(wire(H264, { config: true }));
  decoder._onWireChunk(wire(NAL, { key: true }));
  expect(made[0].config.codec).toBe('avc1.640028');
  expect(made[0].config.description[0]).toBe(1);
  expect([...made[0].decoded[0].data]).toEqual([0, 0, 0, 3, 0x65, 0x88, 0x80]);
  decoder._onWireChunk(wire(H264, { config: true })); // an encoder that started again: its sets need a new decoder
  expect(made).toHaveLength(2);
  decoder.destroy();
});

it('the others get Annex B as it came, the parameter sets in front of the key frame', () => {
  const decoder = open();
  decoder._onWireChunk(wire(H264, { config: true }));
  decoder._onWireChunk(wire(NAL, { key: true }));
  expect(made[0].config.description).toBeUndefined();
  expect(made[0].decoded[0].data).toHaveLength(H264.length + NAL.length);
  decoder.destroy();
});

it('errors in a row without a picture are reported once; a picture in between starts the count again', () => {
  const failed = vi.fn();
  const decoder = open(failed);
  const fail = () => {
    decoder._onWireChunk(wire(H264, { config: true }));
    made.at(-1).init.error(new Error('Decoder failure'));
  };
  fail();
  decoder._onWireChunk(wire(H264, { config: true }));
  made.at(-1).init.output({ close() {}, displayWidth: 2, displayHeight: 2, timestamp: 0 });
  for (let i = 1; i < GIVE_UP_AFTER_ERRORS; i++) fail();
  expect(failed).not.toHaveBeenCalled();
  for (let i = 0; i < GIVE_UP_AFTER_ERRORS; i++) fail();
  expect(failed.mock.calls).toEqual([['avc1']]);
  decoder.destroy();
});
