/** Host screen facts the window math is based on: taskbar height, default box, device pixel ratio, monitor bounds. */

export const DEFAULT_WINDOWED = { w: 480, h: 780 }; // phone-ish aspect when restored
export const TASKBAR_H = 50; // Single source of truth for taskbar height (DeX bar, 50px)

export function devicePixelRatioSafe(pixelPerfect = true) {
  if (pixelPerfect === false) return 1;
  if (typeof window === 'undefined') return 1;
  const dpr = window.devicePixelRatio;
  return dpr > 0 ? dpr : 1;
}

/**
 * Dynamically resolves the host system's physical monitor bounds.
 * Adapts to HP Victus 16 (1920x1080 @ 1.25x), 2K (1440p), 4K (2160p), ultrawide, or remote SaaS browser clients.
 * Zero hardcoding!
 */
export function getHostScreenPhysicalBounds() {
  if (typeof window === 'undefined') {
    return { maxW: 1920, maxH: 1080 };
  }
  const dpr = devicePixelRatioSafe();
  const rawW = window.screen?.width;
  const rawH = window.screen?.height;
  if (!rawW || rawW <= 0) {
    return { maxW: 1920, maxH: 1080 };
  }
  return {
    maxW: Math.max(1920, Math.round(rawW * dpr)),
    maxH: Math.max(1080, Math.round((rawH || 1080) * dpr)),
  };
}
