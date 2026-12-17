// "Telefon ölçeği", birebir: the stream is the phone's screen whatever the window; the window keeps the phone's shape.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lockToPicture, phoneStreamSize, setPhoneMetrics, targetDisplaySizeForMode } from '../src/window/windowMath/index.js';

const PHONE = { phone_width: 1220, phone_height: 2712, phone_density: 520 };

beforeEach(() => setPhoneMetrics(PHONE));
afterEach(() => setPhoneMetrics(null));

describe('phone stream size', () => {
  it('is the phone itself, in the setting and per window, whatever the box', () => {
    for (const [w, h] of [[400, 900], [1600, 900], [2560, 1440]]) {
      expect(targetDisplaySizeForMode('phone_scale', 0, 0, w, h)).toEqual({ w: 1220, h: 2712, dpi: 520, exact: true });
      expect(targetDisplaySizeForMode('dynamic_fix', 0, 0, w, h, 0, 0, false, false, true)).toEqual({ w: 1220, h: 2712, dpi: 520, exact: true });
    }
  });

  it('leaves the user\'s own density and target dp alone', () => {
    expect(phoneStreamSize('phone_scale', { customDpi: 400 }).dpi).toBe(400);
    expect(phoneStreamSize('phone_scale', { targetDp: 600 })).toBeNull();
    expect(phoneStreamSize('dynamic', {})).toBeNull();
    setPhoneMetrics(null);
    expect(phoneStreamSize('phone_scale', {})).toBeNull();
  });

  it('holds the dragged box to the picture\'s shape, anchored on the other side', () => {
    const chrome = { dw: 2, dh: 46 };
    const ratio = 1220 / 2712;
    const start = { w: 452, h: 1046, x: 100, y: 0 };
    const wider = lockToPicture({ ...start, w: 552 }, 'e', start, chrome, ratio);
    expect(wider.w).toBe(552);
    expect(Math.abs((wider.w - 2) / (wider.h - 46) - ratio)).toBeLessThan(0.002);
    const left = lockToPicture({ ...start, w: 552, x: 0 }, 'w', start, chrome, ratio);
    expect(left.x + left.w).toBe(start.x + start.w);
    const taller = lockToPicture({ ...start, h: 800 }, 's', start, chrome, ratio);
    expect(taller.h).toBe(800);
    expect(Math.abs((taller.w - 2) / (taller.h - 46) - ratio)).toBeLessThan(0.002);
  });
});
