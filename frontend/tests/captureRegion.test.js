// The geometry of selecting a part of a window's picture.
import { describe, expect, it } from 'vitest';
import {
  MIN_DRAG, clampRect, contentRect, dragRect, evenSize, fromFraction, intersect, isSelection, moveRect, resizeRect, place, shareOf, sizeLabel, stillGeometry, toFraction, toSource,
} from '../src/window/captureRegion.js';

const BOUNDS = { x: 100, y: 50, w: 400, h: 300 };

describe('dragRect', () => {
  it('is the rectangle between the start and the pointer, whichever way it is dragged', () => {
    expect(dragRect({ x: 150, y: 100 }, { x: 250, y: 220 }, BOUNDS)).toEqual({ x: 150, y: 100, w: 100, h: 120 });
    expect(dragRect({ x: 250, y: 220 }, { x: 150, y: 100 }, BOUNDS)).toEqual({ x: 150, y: 100, w: 100, h: 120 });
  });

  it('never leaves the bounds', () => {
    expect(dragRect({ x: 450, y: 300 }, { x: 900, y: 900 }, BOUNDS)).toEqual({ x: 450, y: 300, w: 50, h: 50 });
    expect(dragRect({ x: 120, y: 60 }, { x: -50, y: -50 }, BOUNDS)).toEqual({ x: 100, y: 50, w: 20, h: 10 });
  });

  it('Shift makes a square that still fits', () => {
    expect(dragRect({ x: 150, y: 100 }, { x: 250, y: 130 }, BOUNDS, { square: true })).toEqual({ x: 150, y: 100, w: 100, h: 100 });
    const tight = dragRect({ x: 450, y: 100 }, { x: 600, y: 140 }, BOUNDS, { square: true });
    expect(tight.w).toBe(tight.h);
    expect(tight.x + tight.w).toBeLessThanOrEqual(500);
  });

  it('Alt grows it from the middle', () => {
    expect(dragRect({ x: 300, y: 200 }, { x: 340, y: 230 }, BOUNDS, { center: true })).toEqual({ x: 260, y: 170, w: 80, h: 60 });
    const edge = dragRect({ x: 110, y: 200 }, { x: 300, y: 230 }, BOUNDS, { center: true });
    expect(edge.x).toBeGreaterThanOrEqual(100);
  });
});

describe('what counts as a selection', () => {
  it('a drag under the minimum on either side is a click', () => {
    expect(isSelection({ x: 0, y: 0, w: MIN_DRAG, h: MIN_DRAG })).toBe(true);
    expect(isSelection({ x: 0, y: 0, w: MIN_DRAG - 1, h: 80 })).toBe(false);
    expect(isSelection({ x: 0, y: 0, w: 80, h: 3 })).toBe(false);
    expect(isSelection(null)).toBe(false);
  });
});

describe('moving and resizing', () => {
  const rect = { x: 200, y: 100, w: 100, h: 80 };

  it('moves inside the bounds and stops at the edge', () => {
    expect(moveRect(rect, 10, -20, BOUNDS)).toEqual({ x: 210, y: 80, w: 100, h: 80 });
    expect(moveRect(rect, 900, 900, BOUNDS)).toEqual({ x: 400, y: 270, w: 100, h: 80 });
    expect(moveRect(rect, -900, -900, BOUNDS)).toEqual({ x: 100, y: 50, w: 100, h: 80 });
  });

  it('a handle moves only the edges it owns', () => {
    expect(resizeRect(rect, 'e', 30, 99, BOUNDS)).toEqual({ x: 200, y: 100, w: 130, h: 80 });
    expect(resizeRect(rect, 'nw', -20, -10, BOUNDS)).toEqual({ x: 180, y: 90, w: 120, h: 90 });
    expect(resizeRect(rect, 's', 50, 20, BOUNDS)).toEqual({ x: 200, y: 100, w: 100, h: 100 });
  });

  it('cannot be made smaller than the minimum or turned inside out', () => {
    const squeezed = resizeRect(rect, 'e', -500, 0, BOUNDS);
    expect(squeezed.w).toBe(MIN_DRAG);
    expect(squeezed.x).toBe(200);
    const topped = resizeRect(rect, 'n', 0, 500, BOUNDS);
    expect(topped.h).toBe(MIN_DRAG);
    expect(topped.y + topped.h).toBe(180);
  });

  it('cannot leave the bounds', () => {
    expect(resizeRect(rect, 'se', 900, 900, BOUNDS)).toEqual({ x: 200, y: 100, w: 300, h: 250 });
    expect(resizeRect(rect, 'nw', -900, -900, BOUNDS)).toEqual({ x: 100, y: 50, w: 200, h: 130 });
  });

  it('clampRect pulls a rectangle back in and shrinks one that is too big', () => {
    expect(clampRect({ x: 0, y: 0, w: 50, h: 50 }, BOUNDS)).toEqual({ x: 100, y: 50, w: 50, h: 50 });
    expect(clampRect({ x: 0, y: 0, w: 900, h: 900 }, BOUNDS)).toEqual(BOUNDS);
  });
});

describe('the picture inside its box', () => {
  const src = { w: 1000, h: 2000 };
  const box = { x: 0, y: 0, w: 400, h: 400 };

  it('contain leaves bars, cover overflows, fill is the box', () => {
    expect(contentRect(box, src, 'contain')).toEqual({ x: 100, y: 0, w: 200, h: 400 });
    expect(contentRect(box, src, 'cover')).toEqual({ x: 0, y: -200, w: 400, h: 800 });
    expect(contentRect(box, src, 'fill')).toEqual(box);
  });

  it('a picture without a size is the box', () => {
    expect(contentRect(box, { w: 0, h: 0 }, 'contain')).toEqual(box);
  });

  it('what is visible is the picture inside the window (cover cuts it)', () => {
    const content = contentRect(box, src, 'cover');
    expect(intersect(content, box)).toEqual(box);
    expect(intersect({ x: 0, y: 0, w: 10, h: 10 }, { x: 50, y: 50, w: 10, h: 10 }).w).toBe(0);
  });
});

describe('from the page to the picture\'s own pixels', () => {
  const src = { w: 1000, h: 2000 };
  const content = { x: 150, y: 0, w: 200, h: 400 };       // the picture drawn at 1/5 of its size

  it('scales a selection up to the stream\'s pixels', () => {
    expect(toSource({ x: 200, y: 100, w: 100, h: 50 }, content, src)).toEqual({ x: 250, y: 500, w: 500, h: 250 });
  });

  it('stays inside the picture whatever came in', () => {
    const out = toSource({ x: 100, y: -50, w: 900, h: 900 }, content, src);
    expect(out.x).toBe(0);
    expect(out.y).toBe(0);
    expect(out.x + out.w).toBeLessThanOrEqual(1000);
    expect(out.y + out.h).toBeLessThanOrEqual(2000);
    expect(toSource({ x: 349, y: 399, w: 0.01, h: 0.01 }, content, src).w).toBeGreaterThanOrEqual(1);
  });

  it('a region kept as fractions follows the picture when its size changes', () => {
    const fraction = toFraction({ x: 250, y: 500, w: 500, h: 250 }, src);
    expect(fraction).toEqual({ x: 0.25, y: 0.25, w: 0.5, h: 0.125 });
    expect(fromFraction(fraction, { w: 500, h: 1000 })).toEqual({ x: 125, y: 250, w: 250, h: 125 });
  });
});

describe('small rules', () => {
  it('video sides are even and at least 2', () => {
    expect(evenSize(813)).toBe(812);
    expect(evenSize(812)).toBe(812);
    expect(evenSize(1)).toBe(2);
  });

  it('a share of the picture is the same part at every size, and never outside what can be seen', () => {
    const share = shareOf({ x: 50, y: 20, w: 100, h: 40 }, { x: 0, y: 0, w: 200, h: 100 });
    expect(place(share, { x: 10, y: 0, w: 400, h: 50 }, { x: 10, y: 0, w: 400, h: 50 })).toEqual({ x: 110, y: 10, w: 200, h: 20 });
    expect(place(share, { x: -100, y: 0, w: 400, h: 100 }, { x: 0, y: 0, w: 150, h: 100 })).toEqual({ x: 0, y: 20, w: 150, h: 40 });
  });

  it('a held picture lies over the live one; when that changes size it is shown whole', () => {
    const surface = { x: 0, y: 0, w: 400, h: 200 };
    const geom = { content: surface, visible: surface, surface, src: { w: 800, h: 400 } };
    expect(stillGeometry(geom, { w: 800, h: 400 })).toBe(geom);
    expect(stillGeometry(geom, { w: 400, h: 400 }).content).toEqual({ x: 100, y: 0, w: 200, h: 200 });
  });

  it('reads as width × height', () => {
    expect(sizeLabel({ w: 812, h: 420 })).toBe('812 × 420');
  });
});
