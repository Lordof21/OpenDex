// PiP boyut çerçevesinin rengi temanın `--primary`sidir. Tema renkleri oklch'dir: RGB'ye tarayıcı çevirir (1 px canvas), metin
// ayrıştırılmaz — rakamlarını RGB saymak "oklch(0.182 0 0)"ı yeşil yapıyor, "oklch(0.946 …)"ı geçersiz.
import { afterEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn().mockResolvedValue(undefined);
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args) => invoke(...args) }));
vi.mock('../src/window/pip/pipBridge.js', () => ({ isTauriHost: () => true }));

import { createPipGhost } from '../src/window/pip/pipGhostWindow.js';

afterEach(() => {
  vi.restoreAllMocks();
  invoke.mockClear();
});

describe('PiP boyut çerçevesinin rengi', () => {
  it.each([
    ['oklch(0.182 0 0)', [17, 17, 17]],
    ['oklch(0.946 0.003 106.5)', [236, 236, 234]],
  ])('%s tarayıcının çevirdiği renkle gider', async (css, rgb) => {
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ color: css });
    const ctx = {
      fillStyle: '',
      fillRect: vi.fn(),
      getImageData: () => ({ data: Uint8ClampedArray.from(ctx.fillStyle === css ? [...rgb, 255] : [0, 0, 0, 0]) }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);

    createPipGhost().show({ x: 0, y: 0, w: 400, h: 300 }, { text: '400 × 300' });
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledWith('pip_ghost_show', expect.objectContaining({ accentRgb: rgb }));
  });
});
