// A Workspace task that was resized, until the phone has finished with it. HyperOS plays its own ~0.5 s animation for every size change and
// draws the app 1/0.7 too large in it, then drops it to its real scale: the app jumped far out of its frame and back (measured
// 2026-12-24, whatever way the size is asked for). The PC knows the final box, so it keeps the last good picture over that part of the
// Workspace, stretched into the new box, and lets the live picture through once the phone has answered (the answer comes after the
// scale has settled). A task that was only moved is drawn right and is not held.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { occlusionClipPath } from './windowMath/index.js';

const OVERSHOOT = 1.6;       // how much larger than its box the app is drawn at worst (measured 1.54)
const STREAM_LAG_MS = 120;   // the settled picture still has to travel to the PC
const FADE_MS = 120;
const MAX_HOLD_MS = 2000;    // whatever happens on the phone, the live picture comes back

const sizeOf = ([l, t, r, b]) => [r - l, b - t];

export function sizeChanged(from, to) {
  if (!Array.isArray(from) || !Array.isArray(to)) return false;
  const [w0, h0] = sizeOf(from);
  const [w1, h1] = sizeOf(to);
  return Math.abs(w0 - w1) > 1 || Math.abs(h0 - h1) > 1;
}

/** The part of the Workspace the app may be drawn over on its way from one box to the other (Workspace px). */
export function holdRegion(from, to, vdW, vdH) {
  const reach = (box) => {
    const [w, h] = sizeOf(box);
    return [box[0] + w * OVERSHOOT, box[1] + h * OVERSHOOT];
  };
  const [r0, b0] = reach(from);
  const [r1, b1] = reach(to);
  return [
    Math.max(0, Math.floor(Math.min(from[0], to[0]))), Math.max(0, Math.floor(Math.min(from[1], to[1]))),
    Math.min(vdW, Math.ceil(Math.max(r0, r1))), Math.min(vdH, Math.ceil(Math.max(b0, b1))),
  ];
}

function copyOf(picture) {
  if (!picture?.width || !picture?.height) return null;
  const copy = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height });
  const context = copy.getContext?.('2d', { alpha: false });
  if (!context) return null;
  context.drawImage(picture, 0, 0);
  return copy;
}

const free = (canvas) => { if (canvas) { canvas.width = 0; canvas.height = 0; } };

/** `{ holds, hold }`: `hold(taskId, from, to, settled)` keeps the picture until the promise `settled` ends. */
export function useResizeHolds(canvasRef) {
  const [holds, setHolds] = useState([]);
  const live = useRef(new Map());          // taskId → { picture, from, timers }

  const drop = useCallback((taskId, entry) => {
    if (live.current.get(taskId) !== entry) return;
    live.current.delete(taskId);
    entry.timers.forEach(clearTimeout);
    free(entry.picture);
    setHolds((all) => all.filter((h) => h.taskId !== taskId));
  }, []);

  useEffect(() => {
    const entries = live.current;
    return () => {
      for (const entry of entries.values()) {
        entry.timers.forEach(clearTimeout);
        free(entry.picture);
      }
      entries.clear();
    };
  }, []);

  const hold = useCallback((taskId, from, to, settled) => {
    if (!sizeChanged(from, to)) return;
    const before = live.current.get(taskId);
    // Resized again while held: the live picture is in the middle of the phone's animation, the one we have is the good one.
    const picture = before?.picture || copyOf(canvasRef.current);
    if (!picture) return;
    before?.timers.forEach(clearTimeout);
    const entry = { picture, from: before?.from || from, timers: [] };
    live.current.set(taskId, entry);
    const after = (ms, fn) => entry.timers.push(setTimeout(fn, ms));
    setHolds((all) => [...all.filter((h) => h.taskId !== taskId), { taskId, picture, from: entry.from, to, leaving: false }]);
    const leave = () => {
      if (live.current.get(taskId) !== entry) return;
      setHolds((all) => all.map((h) => (h.taskId === taskId ? { ...h, leaving: true } : h)));
      after(FADE_MS, () => drop(taskId, entry));
    };
    after(MAX_HOLD_MS, leave);
    Promise.resolve(settled).catch(() => {}).then(() => after(STREAM_LAG_MS, leave));
  }, [canvasRef, drop]);

  return { holds, hold };
}

/** One held picture. `above`: the boxes of the tasks in front of it — they stay live. */
export function ResizeHold({ hold, viewport, above = [] }) {
  const ref = useRef(null);
  const { vdW, vdH, scale, offsetX, offsetY } = viewport;
  const [l, t, r, b] = holdRegion(hold.from, hold.to, vdW, vdH);
  const { picture, from, to } = hold;

  useLayoutEffect(() => {
    const context = ref.current?.getContext?.('2d', { alpha: false });
    if (!context || !picture.width) return;
    const sx = picture.width / vdW;
    const sy = picture.height / vdH;
    const paint = (src, dst) => {
      const [sw, sh] = sizeOf(src);
      const [dw, dh] = sizeOf(dst);
      if (sw <= 0 || sh <= 0) return;
      context.drawImage(picture, src[0] * sx, src[1] * sy, sw * sx, sh * sy, (dst[0] - l) * sx, (dst[1] - t) * sy, dw * sx, dh * sy);
    };
    paint([l, t, r, b], [l, t, r, b]);
    context.fillStyle = '#000';            // where the window stood: what is under it is not known yet
    context.fillRect((from[0] - l) * sx, (from[1] - t) * sy, (from[2] - from[0]) * sx, (from[3] - from[1]) * sy);
    paint([Math.max(0, from[0]), Math.max(0, from[1]), Math.min(vdW, from[2]), Math.min(vdH, from[3])], to);
  }, [picture, from, to, l, t, r, b, vdW, vdH]);

  if (r <= l || b <= t) return null;
  const width = (r - l) * scale;
  const height = (b - t) * scale;
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      data-resize-hold={hold.taskId}
      width={Math.max(1, Math.round((r - l) * (picture.width / vdW)))}
      height={Math.max(1, Math.round((b - t) * (picture.height / vdH)))}
      className={`pointer-events-none absolute transition-opacity ease-out ${hold.leaving ? 'opacity-0' : 'opacity-100'}`}
      style={{
        left: offsetX + l * scale,
        top: offsetY + t * scale,
        width,
        height,
        transitionDuration: `${FADE_MS}ms`,
        clipPath: occlusionClipPath(width, height, above.map(([al, at, ar, ab]) => [(al - l) * scale, (at - t) * scale, (ar - l) * scale, (ab - t) * scale])),
      }}
    />
  );
}
