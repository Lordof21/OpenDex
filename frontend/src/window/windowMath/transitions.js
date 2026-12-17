/** Resize transitions: size buckets with hysteresis, the box shown while waiting for a frame, and the resize morph. */

// Aspect-ratio classes & size tiers
const ASPECT_CLASS_BOUNDARIES = [0.85, 1.25, 1.55];
const ASPECT_HYSTERESIS = 0.05;
const SIZE_TIER_BOUNDARIES = [900, 1500];
const SIZE_HYSTERESIS_PX = 60;

const BUCKET_TABLE = [
  [{ w: 480, h: 800 }, { w: 1400, h: 2000 }, { w: 1600, h: 2280 }],
  [{ w: 1200, h: 1200 }, { w: 1920, h: 1920 }, { w: 1920, h: 1920 }],
  [{ w: 1200, h: 860 }, { w: 2000, h: 1420 }, { w: 2240, h: 1600 }],
  [{ w: 1200, h: 680 }, { w: 2000, h: 1120 }, { w: 2560, h: 1440 }],
];

function classifyBand(value, boundaries, pad, currentIndex) {
  if (currentIndex == null) {
    let idx = 0;
    while (idx < boundaries.length && value >= boundaries[idx]) idx++;
    return idx;
  }
  let idx = currentIndex;
  while (idx < boundaries.length && value >= boundaries[idx] + pad) idx++;
  while (idx > 0 && value < boundaries[idx - 1] - pad) idx--;
  return idx;
}

export function classifyResizeBucket(prev, w, h) {
  const aspectClassIdx = classifyBand(w / h, ASPECT_CLASS_BOUNDARIES, ASPECT_HYSTERESIS, prev?.aspectClassIdx ?? null);
  const sizeTierIdx = classifyBand(Math.max(w, h), SIZE_TIER_BOUNDARIES, SIZE_HYSTERESIS_PX, prev?.sizeTierIdx ?? null);
  const bucket = BUCKET_TABLE[aspectClassIdx][sizeTierIdx];
  return { aspectClassIdx, sizeTierIdx, w: bucket.w, h: bucket.h };
}

const lastResizeBucketByWindow = new Map();

export function getLastResizeBucket(windowId) {
  return lastResizeBucketByWindow.get(windowId) ?? null;
}

export function setLastResizeBucket(windowId, aspectClassIdx, sizeTierIdx, dpi) {
  lastResizeBucketByWindow.set(windowId, { aspectClassIdx, sizeTierIdx, dpi });
}

export function clearResizeBucket(windowId) {
  lastResizeBucketByWindow.delete(windowId);
}

/**
 * The box a window shows while its resize transition waits for the first frame of the new size; null when nothing
 * waits (the window's own geometry applies).
 *  - default: the START box — the old frame is never stretched — with the dashed ghost marking the target;
 *  - `instant` (resize_instant_apply, §3-B7): the TARGET box at once, the old frame fitted into it, no ghost. The first
 *    new frame then settles on a zero-distance spring.
 */
export function awaitingFrameBox(trans) {
  if (!trans?.isAwaitingFirstFrame) return null;
  const box = trans.instant ? trans.to : trans.from;
  return box ? { ...box, ghost: !trans.instant } : null;
}

/**
 * Where a frame of `frameW`×`frameH` lies inside a box of `boxW`×`boxH` under a CSS fit mode, as fractions of the box
 * (`l`/`t` = offset, `w`/`h` = size; cover may exceed 1). The same geometry the browser's object-fit computes — needed in numbers
 * to stretch a picture from one such rectangle to another (resize morph).
 */
export function fitRect(cssMode, boxW, boxH, frameW, frameH) {
  if (!(boxW > 0 && boxH > 0 && frameW > 0 && frameH > 0) || cssMode === 'object-fill') return { l: 0, t: 0, w: 1, h: 1 };
  const sx = boxW / frameW;
  const sy = boxH / frameH;
  const s = cssMode === 'object-cover' ? Math.max(sx, sy) : Math.min(sx, sy);
  const w = (frameW * s) / boxW;
  const h = (frameH * s) / boxH;
  return { l: (1 - w) / 2, t: (1 - h) / 2, w, h };
}

/** How far a window's own size is on its way from `from` to `to` (0..~1.15: a spring may overshoot a little). No distance → done. */
export function morphProgress(current, from, to) {
  if (!(Math.abs(to - from) >= 1)) return 1;
  return Math.min(1.15, Math.max(0, (current - from) / (to - from)));
}

/** The rectangle between two fit rectangles: each AXIS follows its own progress (the window's width and height spring separately). */
export function morphRect(a, b, px, py) {
  return {
    l: a.l + (b.l - a.l) * px,
    w: a.w + (b.w - a.w) * px,
    t: a.t + (b.t - a.t) * py,
    h: a.h + (b.h - a.h) * py,
  };
}

/**
 * The resize morph of a transition (stored in the transition when the first frame of the new size arrives): the picture goes from the old
 * frame fitted into the START box to the new frame fitted into the TARGET box, stretched on the way — no side bars opening and closing
 * while the window grows. Fixed-resolution windows morph too: the stream keeps its size, the box around it changes, and the picture goes
 * from its old fit to its new one (with the old edge-pinning gone). null when there is nothing to morph: an instant resize (the window
 * is at the target at once), a box that did not change, or sizes that are unknown.
 */
export function resizeMorph(trans, toFrame) {
  if (!trans || trans.instant || !trans.from || !trans.to || !trans.fromCanvas || !toFrame) return null;
  const fromFrame = { w: trans.from.deviceW, h: trans.from.deviceH };
  const fromBox = { w: trans.fromCanvas.w, h: trans.fromCanvas.h };
  const toBox = { w: fromBox.w + (trans.to.w - trans.from.w), h: fromBox.h + (trans.to.h - trans.from.h) };
  const ok = [fromFrame.w, fromFrame.h, toFrame.w, toFrame.h, fromBox.w, fromBox.h, toBox.w, toBox.h].every((n) => n > 0);
  if (!ok) return null;
  if (fromBox.w === toBox.w && fromBox.h === toBox.h) return null;
  return { fromBox, toBox, fromFrame, toFrame: { w: toFrame.w, h: toFrame.h } };
}
