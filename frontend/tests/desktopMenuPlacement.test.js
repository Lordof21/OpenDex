// The desktop's context menu is measured and moved inside the desktop: a fixed height guess (340 px) let the grown menu's last rows
// slide under the taskbar when it was opened near the bottom.
import { describe, expect, it } from 'vitest';
import { keepInside } from '../src/desktop/Desktop/useDesktopMenu.js';

describe('keepInside', () => {
  it('a menu opened near the bottom is lifted so its last row stays above the taskbar', () => {
    // desktop 1920×1030 (the taskbar is below it), menu 256×470 opened at y=900
    expect(keepInside({ left: 300, top: 900 }, 256, 470, 1920, 1030)).toEqual({ left: 300, top: 552 });
  });

  it('a menu opened near the right edge moves left', () => {
    expect(keepInside({ left: 1800, top: 100 }, 256, 470, 1920, 1030).left).toBe(1656);
  });

  it('a menu that fits stays at the pointer', () => {
    expect(keepInside({ left: 300, top: 100 }, 256, 470, 1920, 1030)).toEqual({ left: 300, top: 100 });
  });

  it('a menu taller than the desktop starts at the top edge', () => {
    expect(keepInside({ left: 10, top: 300 }, 256, 1200, 1920, 1030).top).toBe(8);
  });
});
