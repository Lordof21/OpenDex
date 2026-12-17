// "Sığdır": a picture is drawn 1:1, never stretched or squeezed by a few pixels to fill its window. That holds only if the size asked of
// the phone never exceeds the picture area, whatever size the window is.
import { describe, expect, it } from 'vitest';
import { exactFitDisplaySize, pixelExactBox } from '../src/window/windowMath/index.js';

describe('the requested stream and the 1:1 rule', () => {
  it('every window size at the usual Windows scalings is drawn 1:1', () => {
    const resampled = [];
    for (const dpr of [1, 1.25, 1.5, 1.75, 2]) {
      for (let w = 320; w <= 1280; w += 7) {
        for (let h = 240; h <= 800; h += 11) {
          const stream = exactFitDisplaySize(w, h, { pixelRatio: dpr });
          // The page measures whole CSS px, so the real area may be up to half a CSS px smaller than the one asked for.
          for (const [bw, bh] of [[w, h], [w - 0.4, h - 0.4]]) {
            if (!pixelExactBox({ left: 0, top: 0, width: bw, height: bh }, dpr, stream.w, stream.h)) {
              resampled.push({ dpr, w: bw, h: bh, stream: `${stream.w}x${stream.h}` });
            }
          }
        }
      }
    }
    expect(resampled.slice(0, 5)).toEqual([]);
  });

  it('the sizes from the log that were squeezed now stay inside the window (1.25 scaling)', () => {
    for (const [w, h] of [[878, 694], [1062, 694], [574, 694]]) {
      const stream = exactFitDisplaySize(w, h, { pixelRatio: 1.25 });
      expect(stream.w).toBeLessThanOrEqual(w * 1.25);
      expect(stream.h).toBeLessThanOrEqual(h * 1.25);
    }
  });
});
