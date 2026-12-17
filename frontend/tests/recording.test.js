// A window's recording: pieces reach the file in order, with the window's sound when this page plays it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls = [];
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (command, args) => {
    calls.push([command, args]);
    if (command === 'recording_start') return 7;
    if (command === 'recording_finish') return 'C:\\Videos\\OpenDeX\\a.mp4';
    return null;
  }),
}));

import { recordingType, startRecording, stopRecording, toggleRecording, useRecordingStore } from '../src/window/recording.js';
import { appAudioMixer } from '../src/media/appAudioMixer.js';
import { useSystemStore } from '../src/state/systemStore.js';
import { closeArea, hideShelf, openArea, useCaptureStore } from '../src/window/captureStore.js';

class FakeRecorder {
  static isTypeSupported = (type) => type.startsWith('video/mp4');

  static last = null;

  constructor(stream, options) {
    this.stream = stream;
    this.options = options;
    this.state = 'inactive';
    FakeRecorder.last = this;
  }

  start() { this.state = 'recording'; }

  piece(text) {
    this.ondataavailable({ data: { size: text.length, arrayBuffer: async () => new TextEncoder().encode(text).buffer } });
  }

  stop() {
    this.state = 'inactive';
    this.piece('end');
    this.onstop();
  }
}

const names = () => calls.map(([command]) => command);
const toasts = () => useSystemStore.getState().toasts.map((x) => x.message ?? x.text).join(' ');
const tracks = [];
const drawn = [];

beforeEach(() => {
  calls.length = 0;
  tracks.length = 0;
  window.__TAURI__ = {};
  window.MediaRecorder = FakeRecorder;
  globalThis.MediaRecorder = FakeRecorder;
  useSystemStore.setState({ toasts: [] });
  hideShelf();
  drawn.length = 0;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: vi.fn(), drawImage: (...args) => drawn.push(args) });
  HTMLCanvasElement.prototype.captureStream = () => ({ addTrack: (track) => tracks.push(track) });
  document.body.innerHTML = '<canvas data-window-id="w1" width="1081" height="2400"></canvas>';
});
afterEach(async () => {
  await stopRecording('w1');
  closeArea();
  delete window.__TAURI__;
  vi.restoreAllMocks();
});

describe('window recording', () => {
  it('writes the pieces in order and finishes the file', async () => {
    const stop = vi.fn();
    vi.spyOn(appAudioMixer, 'tap').mockReturnValue({ track: 'sound', stop });
    expect(recordingType()).toBe('video/mp4;codecs=avc1.640028,mp4a.40.2');
    expect(await startRecording('w1', 'WhatsApp')).toBe(true);
    expect(await startRecording('w1', 'WhatsApp')).toBe(false);              // one per window
    expect(useRecordingStore.getState().since.w1).toBeGreaterThan(0);
    expect(tracks).toEqual(['sound']);
    FakeRecorder.last.piece('one');
    await toggleRecording('w1', 'WhatsApp');
    expect(names()).toEqual(['recording_start', 'recording_append', 'recording_append', 'recording_finish']);
    expect(calls[0][1].extension).toBe('mp4');
    expect(new TextDecoder().decode(calls[1][1])).toBe('one');
    expect(stop).toHaveBeenCalled();
    expect(useRecordingStore.getState().since.w1).toBeUndefined();
    expect(useCaptureStore.getState().shelf).toMatchObject({ kind: 'video', winId: 'w1', path: 'C:\\Videos\\OpenDeX\\a.mp4', silent: false });
  });

  it('says so when the window\'s sound is not part of it', async () => {
    vi.spyOn(appAudioMixer, 'tap').mockReturnValue(null);
    await startRecording('w1', 'x');
    await stopRecording('w1');
    expect(useCaptureStore.getState().shelf).toMatchObject({ kind: 'video', silent: true });
  });

  it('does nothing for a window with no picture', async () => {
    expect(await startRecording('other', 'x')).toBe(false);
    expect(names()).toEqual([]);
  });
});

describe('recording a part of the window', () => {
  const region = { x: 100, y: 200, w: 400, h: 600 };

  it('copies only that part of the picture, and tells the layer where it is', async () => {
    vi.spyOn(appAudioMixer, 'tap').mockReturnValue(null);
    openArea('w1', 'WhatsApp', 'video');
    expect(await startRecording('w1', 'WhatsApp', region)).toBe(true);
    const [source, sx, sy, sw, sh] = drawn[0];
    expect(source.dataset.windowId).toBe('w1');
    expect([sx, sy, sw, sh]).toEqual([100, 200, 400, 600]);
    const { area } = useCaptureStore.getState();
    expect(area.phase).toBe('recording');
    expect(area.fraction.x).toBeCloseTo(100 / 1081, 5);
    expect(area.fraction.h).toBeCloseTo(600 / 2400, 5);
    await stopRecording('w1');
    expect(useCaptureStore.getState().area).toBeNull();                       // the frame goes with its recording
    expect(useCaptureStore.getState().shelf.path).toContain('a.mp4');
  });

  it('follows the picture when its size changes (the same content, not the same pixels)', async () => {
    vi.spyOn(appAudioMixer, 'tap').mockReturnValue(null);
    await startRecording('w1', 'x', region);
    const canvas = document.querySelector('canvas');
    canvas.width = 541;                                                       // about half as wide, as tall as before
    await new Promise((resolve) => setTimeout(resolve, 80));
    const last = drawn[drawn.length - 1];
    expect(last[1]).toBeCloseTo(50, -1);                                      // x: 100 of 1081 → ~50 of 541
    expect(last[3]).toBeCloseTo(200, -1);
  });

  it('ends (and keeps what it has) when the picture turns from portrait to landscape', async () => {
    vi.spyOn(appAudioMixer, 'tap').mockReturnValue(null);
    await startRecording('w1', 'x', region);
    const canvas = document.querySelector('canvas');
    canvas.width = 2400;
    canvas.height = 1081;
    await vi.waitFor(() => expect(useRecordingStore.getState().since.w1).toBeUndefined());
    expect(toasts()).toContain('yönü değişti');
    await vi.waitFor(() => expect(useCaptureStore.getState().shelf?.kind).toBe('video'));
  });

  it('a whole-window recording still copies the whole picture', async () => {
    vi.spyOn(appAudioMixer, 'tap').mockReturnValue(null);
    await startRecording('w1', 'x');
    expect(drawn[0].slice(1, 5)).toEqual([0, 0, 1081, 2400]);
  });
});
