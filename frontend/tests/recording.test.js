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

beforeEach(() => {
  calls.length = 0;
  tracks.length = 0;
  window.__TAURI__ = {};
  window.MediaRecorder = FakeRecorder;
  globalThis.MediaRecorder = FakeRecorder;
  useSystemStore.setState({ toasts: [] });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: vi.fn(), drawImage: vi.fn() });
  HTMLCanvasElement.prototype.captureStream = () => ({ addTrack: (track) => tracks.push(track) });
  document.body.innerHTML = '<canvas data-window-id="w1" width="1081" height="2400"></canvas>';
});
afterEach(async () => {
  await stopRecording('w1');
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
    expect(toasts()).toContain('a.mp4');
  });

  it('says so when the window\'s sound is not part of it', async () => {
    vi.spyOn(appAudioMixer, 'tap').mockReturnValue(null);
    await startRecording('w1', 'x');
    await stopRecording('w1');
    expect(toasts()).toContain('sessiz');
  });

  it('does nothing for a window with no picture', async () => {
    expect(await startRecording('other', 'x')).toBe(false);
    expect(names()).toEqual([]);
  });
});
