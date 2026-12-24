// The geometry of "capture a part of a window": a rectangle dragged over the window's picture. Pure (no DOM), so every rule is
// tested on numbers. Three coordinate spaces meet here:
//   viewport  CSS pixels on the page (where the pointer is)
//   content   the picture as drawn: the canvas box with its CSS `object-fit` applied (it may stick out of the box: `cover`)
//   source    the picture's own pixels (the stream's size) — what the screenshot / recording is cut from
// A selection is made inside the part of the picture that is VISIBLE (content ∩ the window's clip), so nothing that cannot be
// seen can be captured.

/** A drag shorter than this (px, either side) is a click, not a selection. */
export const MIN_DRAG = 12;
export const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

const clamp = (value, lo, hi) => Math.min(Math.max(value, lo), Math.max(lo, hi));

export const rectOf = (x, y, w, h) => ({ x, y, w, h });

/** The overlap of two rectangles; w/h are 0 when they do not touch. */
export function intersect(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x);
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y);
  return { x, y, w, h };
}

/** A rectangle moved/shrunk to lie inside `bounds` (never larger than it). */
export function clampRect(rect, bounds) {
  const w = Math.min(rect.w, bounds.w);
  const h = Math.min(rect.h, bounds.h);
  return { x: clamp(rect.x, bounds.x, bounds.x + bounds.w - w), y: clamp(rect.y, bounds.y, bounds.y + bounds.h - h), w, h };
}

/**
 * The rectangle between where the drag began (`a`) and the pointer now (`b`), inside `bounds`.
 * `square`: the same length on both sides (Shift). `center`: `a` is the middle, not a corner (Alt).
 */
export function dragRect(a, b, bounds, { square = false, center = false } = {}) {
  const px = clamp(b.x, bounds.x, bounds.x + bounds.w);
  const py = clamp(b.y, bounds.y, bounds.y + bounds.h);
  let dx = px - a.x;
  let dy = py - a.y;
  if (square) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    dx = Math.sign(dx || 1) * side;
    dy = Math.sign(dy || 1) * side;
  }
  if (center) {
    // Grows both ways from `a`: the room is what is left on the nearer side.
    const roomX = Math.min(a.x - bounds.x, bounds.x + bounds.w - a.x);
    const roomY = Math.min(a.y - bounds.y, bounds.y + bounds.h - a.y);
    if (square) {
      const half = Math.min(Math.abs(dx), roomX, roomY);
      return { x: a.x - half, y: a.y - half, w: half * 2, h: half * 2 };
    }
    const hx = Math.min(Math.abs(dx), roomX);
    const hy = Math.min(Math.abs(dy), roomY);
    return { x: a.x - hx, y: a.y - hy, w: hx * 2, h: hy * 2 };
  }
  let x2 = a.x + dx;
  let y2 = a.y + dy;
  if (square) {
    // The square must still fit: shrink it to the room that is there.
    const roomX = dx >= 0 ? bounds.x + bounds.w - a.x : a.x - bounds.x;
    const roomY = dy >= 0 ? bounds.y + bounds.h - a.y : a.y - bounds.y;
    const side = Math.min(Math.abs(dx), roomX, roomY);
    x2 = a.x + Math.sign(dx || 1) * side;
    y2 = a.y + Math.sign(dy || 1) * side;
  }
  return { x: Math.min(a.x, x2), y: Math.min(a.y, y2), w: Math.abs(x2 - a.x), h: Math.abs(y2 - a.y) };
}

/** Whether a dragged rectangle is a deliberate selection. */
export const isSelection = (rect) => Boolean(rect) && rect.w >= MIN_DRAG && rect.h >= MIN_DRAG;

export function moveRect(rect, dx, dy, bounds) {
  return clampRect({ ...rect, x: rect.x + dx, y: rect.y + dy }, bounds);
}

/** One handle dragged by (dx, dy): the edges it owns follow the pointer, the rest stay; never smaller than MIN_DRAG, never outside. */
export function resizeRect(rect, handle, dx, dy, bounds) {
  // Each edge moves against the OTHER edge as it was: the pair can meet at the minimum but never cross.
  let left = rect.x;
  let top = rect.y;
  let right = rect.x + rect.w;
  let bottom = rect.y + rect.h;
  if (handle.includes('w')) left = clamp(rect.x + dx, bounds.x, right - MIN_DRAG);
  if (handle.includes('e')) right = clamp(right + dx, rect.x + MIN_DRAG, bounds.x + bounds.w);
  if (handle.includes('n')) top = clamp(rect.y + dy, bounds.y, bottom - MIN_DRAG);
  if (handle.includes('s')) bottom = clamp(bottom + dy, rect.y + MIN_DRAG, bounds.y + bounds.h);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** The picture as drawn inside its canvas box, for a CSS `object-fit`. `src` is the picture's own size. */
export function contentRect(box, src, fit = 'fill') {
  if (!(src.w > 0) || !(src.h > 0)) return { ...box };
  let scale;
  if (fit === 'contain') scale = Math.min(box.w / src.w, box.h / src.h);
  else if (fit === 'cover') scale = Math.max(box.w / src.w, box.h / src.h);
  else if (fit === 'none') scale = 1;
  else if (fit === 'scale-down') scale = Math.min(1, box.w / src.w, box.h / src.h);
  else return { ...box };
  const w = src.w * scale;
  const h = src.h * scale;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** A viewport rectangle → the picture's own pixels (whole numbers, at least 1, inside the picture). */
export function toSource(rect, content, src) {
  if (!(content.w > 0) || !(content.h > 0)) return { x: 0, y: 0, w: src.w, h: src.h };
  const sx = src.w / content.w;
  const sy = src.h / content.h;
  const x = clamp(Math.round((rect.x - content.x) * sx), 0, src.w - 1);
  const y = clamp(Math.round((rect.y - content.y) * sy), 0, src.h - 1);
  const w = clamp(Math.round(rect.w * sx), 1, src.w - x);
  const h = clamp(Math.round(rect.h * sy), 1, src.h - y);
  return { x, y, w, h };
}

/** The same part of the picture as fractions (0..1): it stays on the same content when the picture's size changes. */
export function toFraction(rect, src) {
  return { x: rect.x / src.w, y: rect.y / src.h, w: rect.w / src.w, h: rect.h / src.h };
}

export function fromFraction(fraction, src) {
  const x = clamp(Math.round(fraction.x * src.w), 0, src.w - 1);
  const y = clamp(Math.round(fraction.y * src.h), 0, src.h - 1);
  const w = clamp(Math.round(fraction.w * src.w), 1, src.w - x);
  const h = clamp(Math.round(fraction.h * src.h), 1, src.h - y);
  return { x, y, w, h };
}

/**
 * A selection as a share of the picture AS DRAWN, and back: it is kept this way while it is being chosen, so it grows and shrinks with
 * the picture. `place` never leaves `visible` (a picture that overflows its window hides its edges).
 */
export function shareOf(rect, content) {
  return { x: (rect.x - content.x) / content.w, y: (rect.y - content.y) / content.h, w: rect.w / content.w, h: rect.h / content.h };
}
export function place(share, content, visible) {
  return clampRect({ x: content.x + share.x * content.w, y: content.y + share.y * content.h, w: share.w * content.w, h: share.h * content.h }, visible);
}

/** Where a held picture (`still`, its size) is drawn: exactly over the live one; once that has another size, whole inside the window. */
export function stillGeometry(geom, still) {
  if (!still || (still.w === geom.src.w && still.h === geom.src.h)) return geom;
  const content = contentRect(geom.surface, still, 'contain');
  return { ...geom, content, visible: intersect(content, geom.surface), src: still };
}

/** A video encoder wants even sides. */
export const evenSize = (n) => Math.max(2, n - (n % 2));

/** "812 × 420" */
export const sizeLabel = (rect) => `${rect.w} × ${rect.h}`;
