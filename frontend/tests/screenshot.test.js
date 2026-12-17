// A window's screenshot: the whole picture or a part of it, and what the shelf is told.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screenshotName, takeScreenshot } from '../src/window/screenshot.js';
import { hideShelf, useCaptureStore } from '../src/window/captureStore.js';

const drawn = [];
const made = [];

beforeEach(() => {
  drawn.length = 0;
  made.length = 0;
  hideShelf();
  document.body.innerHTML = '<canvas data-window-id="w1" width="1000" height="2000"></canvas>';
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: (...args) => drawn.push(args) });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function toBlob(callback) {
    made.push([this.width, this.height]);
    callback(new Blob(['png'], { type: 'image/png' }));
  });
  globalThis.ClipboardItem = class { constructor(items) { this.items = items; } };
  Object.defineProperty(navigator, 'clipboard', { value: { write: vi.fn(async () => {}) }, configurable: true });
  URL.createObjectURL = vi.fn(() => 'blob:thumb');
  URL.revokeObjectURL = vi.fn();
  HTMLAnchorElement.prototype.click = vi.fn();
});
afterEach(() => {
  hideShelf();
  vi.restoreAllMocks();
});

describe('a part of the picture', () => {
  it('is cut from the canvas at its own size and put on the shelf', async () => {
    expect(await takeScreenshot('w1', 'WhatsApp', { x: 200, y: 300, w: 400, h: 500 })).toBe(true);
    expect(made).toEqual([[400, 500]]);
    const [source, sx, sy, sw, sh, dx, dy, dw, dh] = drawn[0];
    expect(source.dataset.windowId).toBe('w1');
    expect([sx, sy, sw, sh, dx, dy, dw, dh]).toEqual([200, 300, 400, 500, 0, 0, 400, 500]);
    expect(useCaptureStore.getState().shelf).toMatchObject({ kind: 'image', winId: 'w1', copied: true, thumb: 'blob:thumb' });
    expect(useCaptureStore.getState().shelf.path).toContain('alan');           // a part is named as one
  });

  it('cannot reach outside the picture, whatever it was asked', async () => {
    await takeScreenshot('w1', 'x', { x: 900, y: 1900, w: 500, h: 500 });
    expect(made).toEqual([[100, 100]]);
    await takeScreenshot('w1', 'x', { x: -50, y: -50, w: 100, h: 100 });
    expect(drawn[1].slice(1, 5)).toEqual([0, 0, 100, 100]);
  });
});

describe('the whole picture', () => {
  it('is the canvas itself', async () => {
    await takeScreenshot('w1', 'WhatsApp');
    expect(drawn).toEqual([]);
    expect(made).toEqual([[1000, 2000]]);
    expect(useCaptureStore.getState().shelf.path).not.toContain('alan');
  });

  it('says so when the window has no picture, and shows nothing', async () => {
    expect(await takeScreenshot('nobody', 'x')).toBe(false);
    expect(useCaptureStore.getState().shelf).toBeNull();
  });
});

describe('names', () => {
  it('carry the app and the time; a part says so', () => {
    const at = new Date(2026, 11, 10, 14, 32, 5);
    expect(screenshotName('WhatsApp', at)).toBe('WhatsApp 2026-12-10 14.32.05');
    expect(screenshotName('WhatsApp', at, true)).toBe('WhatsApp 2026-12-10 14.32.05 alan');
  });
});
