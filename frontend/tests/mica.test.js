// The taskbar's Mica: a small soft copy of the wallpaper, made once (desktop/wallpaper/mica.js).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MICA_H, MICA_W, applyMica, buildMicaBlob, coverRect, micaSource } from '../src/desktop/wallpaper/mica.js';

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:mica');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => document.documentElement.style.removeProperty('--mica-image'));

describe('micaSource', () => {
  it('a user picture is its staged blob URL; without one there is nothing to copy', () => {
    expect(micaSource({ kind: 'image' }, 'blob:abc')).toBe('blob:abc');
    expect(micaSource({ kind: 'image' }, null)).toBeNull();
  });

  it('a built-in art with an SVG image is that image; a gradient or a colour alone is not', () => {
    expect(micaSource({ kind: 'art', image: 'url("data:image/svg+xml,%3Csvg%3E")' }, null)).toBe('data:image/svg+xml,%3Csvg%3E');
    expect(micaSource({ kind: 'art', image: "url('data:image/svg+xml,x')" }, null)).toBe('data:image/svg+xml,x');
    expect(micaSource({ kind: 'art', image: 'linear-gradient(135deg, #000, #fff)' }, null)).toBeNull();
    expect(micaSource({ kind: 'solid', color: '#123' }, null)).toBeNull();
  });
});

describe('coverRect', () => {
  it('fills the copy and centres what overflows', () => {
    const wide = coverRect(1600, 900);
    expect(wide).toEqual({ x: 0, y: 0, w: MICA_W, h: MICA_H });
    const square = coverRect(100, 100);
    expect(square.w).toBe(MICA_W);
    expect(square.h).toBe(MICA_W);
    expect(square.y).toBeCloseTo((MICA_H - MICA_W) / 2);
    expect(coverRect(0, 0)).toEqual({ x: 0, y: 0, w: MICA_W, h: MICA_H });
  });
});

describe('the copy', () => {
  it('is skipped where there is no OffscreenCanvas', async () => {
    expect(await buildMicaBlob({ color: '#123', src: null })).toBeNull();
  });

  it('lands on the root as --mica-image and goes away again', () => {
    applyMica(new Blob(['x'], { type: 'image/jpeg' }));
    expect(document.documentElement.style.getPropertyValue('--mica-image')).toMatch(/^url\("blob:/);
    applyMica(null);
    expect(document.documentElement.style.getPropertyValue('--mica-image')).toBe('');
  });
});
