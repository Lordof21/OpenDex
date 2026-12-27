// What the geometry sub-slices share: viewport boxes, settings read, the frame's current box.
import { getSettings } from '../../../settings/settingsApi.js';
import { DEFAULT_WINDOWED } from '../../windowMath/index.js';
import { viewportBoxes } from '../../windowModel.js';

export const viewportCtx = () =>
  viewportBoxes(
    typeof window !== 'undefined' ? window.innerWidth : 1920,
    typeof window !== 'undefined' ? window.innerHeight : 1080,
  );

export async function settingsOrNull() {
  try {
    return await getSettings();
  } catch {
    return null;
  }
}

export const frameGeo = (win) => ({
  w: win.w || DEFAULT_WINDOWED.w,
  h: win.h || DEFAULT_WINDOWED.h,
  x: win.x ?? 80,
  y: win.y ?? 60,
  borderRadius: win.maximized || win.fullscreen ? 0 : 7,
});

// Store'a YALNIZ yazılacak defter tutma alanları (kutu/bayrak DEĞİL): kayıt ve geri-yığını.
export function bookkeepingOf(patch) {
  // eslint-disable-next-line no-unused-vars
  const { x, y, w, h, maximized, fullscreen, snapZone, ...rest } = patch;
  return rest;
}

let settles = 0;
/** One settling animation. Its clean-up ends only itself: a second placement within that time has a transition of its own. */
export const nextSettle = () => { settles += 1; return settles; };
export const endSettle = (win, settleId) => {
  const now = win.pendingResizeTransition;
  if (now?.isAnimating && now.settleId !== settleId) return win;
  if (now?.isAwaitingFirstFrame) return win.isSnapSettling ? { ...win, isSnapSettling: false } : win;
  return now || win.isSnapSettling ? { ...win, isSnapSettling: false, pendingResizeTransition: null } : win;
};

// Windows whose last resize was already reported as over the phone's pixel ceiling: one message per episode, not one per drag step.
export const cappedNotified = new Set();
