// The taskbar thumbnail is a full-size downscale: it is made over and over only while a preview card shows it. The last frame is
// still kept when the window is minimized (that is what a minimized window's preview shows).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

let wanted = false;
const captured = [];
vi.mock('../src/state/windowThumbnailCache.js', () => ({
  setWindowThumbnail: (id) => captured.push(id),
  thumbnailWanted: () => wanted,
}));

import { useWindowThumbnail } from '../src/window/phoneInput.js';

const canvasRef = { current: { width: 1440, height: 3200 } };

beforeEach(() => {
  vi.useFakeTimers();
  wanted = false;
  captured.length = 0;
});
afterEach(() => vi.useRealTimers());

describe('useWindowThumbnail', () => {
  it('with no preview open, new frames are not captured', () => {
    const { result } = renderHook(() => useWindowThumbnail(canvasRef, 'w1', true));
    captured.length = 0;                                     // the capture on start
    for (let i = 0; i < 10; i += 1) {
      result.current();                                      // a frame was drawn
      vi.advanceTimersByTime(500);
    }
    expect(captured).toEqual([]);
  });

  it('while a preview is open, a drawn frame is captured twice a second', () => {
    const { result } = renderHook(() => useWindowThumbnail(canvasRef, 'w1', true));
    captured.length = 0;
    wanted = true;
    for (let i = 0; i < 4; i += 1) {
      result.current();
      vi.advanceTimersByTime(500);
    }
    expect(captured).toEqual(['w1', 'w1', 'w1', 'w1']);
  });

  it('minimizing keeps the last frame even with no preview open', () => {
    const { rerender } = renderHook(({ on }) => useWindowThumbnail(canvasRef, 'w1', on), { initialProps: { on: true } });
    captured.length = 0;
    rerender({ on: false });
    expect(captured).toEqual(['w1']);
  });
});
