// Windows moving between the desktop and their own OS windows: only the place the picture is drawn changes. The receiving window is
// sized from the stream, 1:1; nothing is asked of the phone.
import { describe, expect, it } from 'vitest';
import { mirrorCanvasSize } from '../src/window/windowMath/index.js';
import { boxForStream } from '../src/window/pip/adoptStream.js';
import { chromeForMode } from '../src/window/windowModel.js';

const DPR = 1.25;

describe('mirrorCanvasSize', () => {
  it('a picture drawn 1:1 gets the stream’s own pixels plus one spare in the other window', () => {
    // 1304 stream px in an 1044 css px box (1305 phys): 1:1 here, so exactly (1304 + 1) / 1.25 there.
    expect(mirrorCanvasSize({ w: 1044, h: 580 }, { w: 1304, h: 720 }, DPR)).toEqual({ w: 1044, h: 576.8 });
  });

  it('a scaled picture (fixed resolution) keeps the box it is shown in', () => {
    expect(mirrorCanvasSize({ w: 640, h: 360 }, { w: 1920, h: 1080 }, DPR)).toEqual({ w: 640, h: 360 });
  });

  it('never measured: the stream decides; nothing known: null', () => {
    expect(mirrorCanvasSize({ w: 0, h: 0 }, { w: 999, h: 499 }, 1)).toEqual({ w: 1000, h: 500 });
    expect(mirrorCanvasSize(null, null, 1)).toBeNull();
  });
});

describe('boxForStream (a window coming back from its own OS window)', () => {
  const win = { id: 'w', package: 'com.game', x: 1500, y: 600, w: 802, h: 645, canvasW: 800, canvasH: 600 };
  const where = { dpr: 1, viewport: { w: 1920, h: 1000 } };

  it('stays as it is while the stream still fits its picture area', () => {
    expect(boxForStream(win, { w: 800, h: 600 }, {}, where)).toBeNull();
  });

  it('takes the size the stream was left at, and stays inside the desktop', () => {
    const { dw, dh } = chromeForMode('normal', false);
    expect(boxForStream(win, { w: 1000, h: 700 }, {}, where)).toEqual({
      w: 1001 + dw, h: 701 + dh, x: 1920 - (1001 + dw), y: 1000 - (701 + dh), maximized: false, snapZone: null,
    });
  });

  it('keeps the user’s box for a fixed resolution, a full-screen window, or a stream bigger than the desktop', () => {
    expect(boxForStream(win, { w: 1000, h: 700 }, { resolution_mode: 'fixed_1080p' }, where)).toBeNull();
    expect(boxForStream({ ...win, fullscreen: true }, { w: 1000, h: 700 }, {}, where)).toBeNull();
    expect(boxForStream(win, { w: 2400, h: 1200 }, {}, where)).toBeNull();
  });
});
