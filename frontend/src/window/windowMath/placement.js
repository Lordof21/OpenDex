/** Where a window goes: saved per-app geometry, cascade positions, and the PiP window's own boxes. */
import { isCropPackage } from '../cropPackage.js';
import { PIXEL_EXACT_SLACK_PX, TITLEBAR_H_PX } from './fitBox.js';

// Local storage geometry persistence helpers
export function saveAppGeometry(pkg, geom) {
  // Kırpma pencereleri geometri KALICILAŞTIRMAZ: paket anahtarları gerçek uygulamanınkiyle karışmaz.
  if (!pkg || isCropPackage(pkg) || typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem('opendex_app_geometries') || '{}';
    const store = JSON.parse(raw);
    store[pkg] = { ...(store[pkg] || {}), ...geom };
    localStorage.setItem('opendex_app_geometries', JSON.stringify(store));
  } catch (e) {}
}

export function getSavedAppGeometry(pkg) {
  if (!pkg || isCropPackage(pkg) || typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem('opendex_app_geometries') || '{}';
    const store = JSON.parse(raw);
    return store[pkg] || null;
  } catch (e) {
    return null;
  }
}

export function clampDragY(y) {
  return Math.max(0, y);
}

/** This much of the title bar stays on the desktop, so that there is always something to grab. */
export const REACH_PX = 120;

/**
 * Where a window must stand to be reachable on a desktop of this size. A place chosen by hand is kept, partly over an edge or
 * not; it only changes when the title bar would be out of reach: the desktop got smaller (another monitor, a lower resolution,
 * OpenDeX's own window made small) since the window was put there. `area` is the work area, without the taskbar.
 */
export function reachablePosition({ x, y, w }, area) {
  const width = w > 0 ? w : REACH_PX;
  const grip = Math.min(REACH_PX, width, area.w);
  return {
    x: Math.min(Math.max(x, grip - width), area.w - grip),
    y: Math.min(Math.max(y, 0), Math.max(0, area.h - TITLEBAR_H_PX)),
  };
}

const CASCADE_BASE = { x: 80, y: 60 };
const CASCADE_STEP_PX = 40;
const CASCADE_MAX_STEPS = 8;

export function cascadePosition(step) {
  const cycle = step % CASCADE_MAX_STEPS;
  return {
    x: CASCADE_BASE.x + cycle * CASCADE_STEP_PX,
    y: CASCADE_BASE.y + cycle * CASCADE_STEP_PX,
  };
}

/**
 * Does the stream the window already has fit the size we would ask for? Within the pixel-exact slack the picture is drawn 1:1
 * anyway, so asking changes the phone's display (a size + density change, a keyframe, a re-fit of the app) for nothing.
 * Used when a window changes hands without its box changing (DeX → PiP and back): nothing may be reconfigured then.
 */
export function streamFitsTarget(target, streamW, streamH, slack = PIXEL_EXACT_SLACK_PX) {
  if (!target || !(streamW > 0) || !(streamH > 0)) return false;
  return Math.abs(target.w - streamW) <= slack && Math.abs(target.h - streamH) <= slack;
}

/** The Tauri PiP window's own chrome around the canvas (PipApp): a 1 px border all round, and a 36 px header unless it overlays the picture. */
export const PIP_BORDER_PX = 2;
export const PIP_HEADER_H_PX = 36;

/** The canvas box inside a PiP window of this inner size. `chromeless`: maximized / full screen (no border); `headerOverlay`: no header row. */
export function pipCanvasBox(innerW, innerH, { headerOverlay = false, chromeless = false } = {}) {
  const border = chromeless ? 0 : PIP_BORDER_PX;
  return {
    w: Math.max(1, Math.round(innerW) - border),
    h: Math.max(1, Math.round(innerH) - border - (headerOverlay ? 0 : PIP_HEADER_H_PX)),
  };
}

/** The inner size a PiP window needs for its canvas to be exactly this big (the inverse of `pipCanvasBox`). */
export function pipInnerSizeFor(canvasW, canvasH, { headerOverlay = false } = {}) {
  return {
    w: canvasW + PIP_BORDER_PX,
    h: canvasH + PIP_BORDER_PX + (headerOverlay ? 0 : PIP_HEADER_H_PX),
  };
}

/**
 * The canvas (CSS px) ANOTHER host (PiP ⇄ desktop) needs to show a window's picture as it is shown now, with nothing asked of the
 * phone. Drawn 1:1 here (or never measured): the stream's own pixels plus one spare, so it stays 1:1 there (a slightly smaller
 * window is fine, a resampled picture is not). Scaled here (a fixed resolution, "stretch"…): the same box. null: nothing known.
 */
export function mirrorCanvasSize(box, stream, dpr) {
  const sized = box?.w > 0 && box?.h > 0;
  const known = stream?.w > 0 && stream?.h > 0 && dpr > 0;
  if (known && (!sized || streamFitsTarget({ w: box.w * dpr, h: box.h * dpr }, stream.w, stream.h))) {
    return { w: (stream.w + 1) / dpr, h: (stream.h + 1) / dpr };
  }
  return sized ? { w: box.w, h: box.h } : null;
}
