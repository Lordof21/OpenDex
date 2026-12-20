// The stream telemetry (F8 HUD) costs nothing while nobody listens: no per-packet counters, no one-second timer. The first
// listener starts a fresh measurement, the last one leaving stops it again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({ wsUrl: (p) => `ws://test${p}` }));

import { WindowVideoDecoder } from '../src/media/videoDecoder.js';

let decoder;
let sockets;
class FakeDecoder {
  constructor(init) { this.init = init; this.state = 'unconfigured'; this.decodeQueueSize = 0; }
  configure() { this.state = 'configured'; }
  decode() {}
  close() { this.state = 'closed'; }
}
class FakeSocket {
  static OPEN = 1;
  constructor() { this.readyState = 1; sockets.push(this); }
  send() {}
  close() {}
}

beforeEach(() => {
  vi.useFakeTimers();
  sockets = [];
  vi.stubGlobal('VideoDecoder', FakeDecoder);
  vi.stubGlobal('EncodedVideoChunk', class {});
  vi.stubGlobal('WebSocket', FakeSocket);
  decoder = new WindowVideoDecoder({ getContext: () => ({}), width: 0, height: 0 });
});

afterEach(() => {
  decoder.destroy();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('stream statistics', () => {
  it('are not counted and no timer runs while nobody listens', () => {
    expect(decoder._stats).toBeNull();
    expect(decoder._statsInterval).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('start with the first listener, once a second, and stop with the last one', () => {
    const a = vi.fn();
    const b = vi.fn();
    decoder.onStats(a);
    decoder.onStats(b);
    expect(vi.getTimerCount()).toBe(1);               // one timer for any number of listeners
    vi.advanceTimersByTime(1000);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);

    decoder.offStats(a);
    vi.advanceTimersByTime(1000);
    expect(b).toHaveBeenCalledTimes(2);
    decoder.offStats(b);
    expect(decoder._stats).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a listener that comes back gets a fresh window, not an old average', () => {
    const first = vi.fn();
    decoder.onStats(first);
    const before = decoder._stats;
    decoder.offStats(first);
    decoder.onStats(first);
    expect(decoder._stats).not.toBe(before);
  });

  it('a destroyed decoder takes no new listener', () => {
    decoder.destroy();
    decoder.onStats(vi.fn());
    expect(decoder._stats).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
