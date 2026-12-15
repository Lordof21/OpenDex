// What the Window tab tunes, as plain data: the window's density and resolution strategy, and what is in force right now.
// The arithmetic is the taskbar DeX panel's (window/windowStore), so both surfaces show the same figures.
import {
  AUTO_DENSITY_DEFAULT, dpiPolicyOf, modeOf, normalizeAutoDensity, normalizeWindowOverrides, targetDisplaySizeForWindow,
} from '../window/windowStore.js';
import { isMirrorPackage } from '../window/mirrorPackage.js';
import { t } from '../i18n/index.js';

const DPI_FALLBACK = 206;
export const DP_AUTO = 720;
export const FOLLOW = 'follow';

export function readWindowTuning({ win, live }) {
  const smartResize = live.dynamic_resolution_enabled === undefined ? true : Boolean(live.dynamic_resolution_enabled);
  const mirror = isMirrorPackage(win.package);
  const locked = Boolean(win.resolutionLocked) || mirror;
  const policy = dpiPolicyOf(win, live);
  const geometryFor = (forPolicy) => targetDisplaySizeForWindow(
    win,
    { resolution_mode: live.resolution_mode || 'dynamic_fix', header_hover_mode: Boolean(live.header_hover_mode) },
    { w: win.w || 1920, h: win.h || 1030 },
    { mode: modeOf(win), policy: forPolicy },
  );
  const geometry = geometryFor(['target', 'phone', 'auto'].includes(policy.mode) ? policy : { mode: 'auto' });
  const calculated = geometry?.dpi || DPI_FALLBACK;
  const dpi = policy.mode === 'custom' ? policy.dpi : calculated;
  const swDp = geometry?.w > 0 && geometry?.h > 0 && dpi > 0 ? Math.round((Math.min(geometry.w, geometry.h) * 160) / dpi) : null;
  return {
    tunable: !win.isEcoWorkspace,
    smartResize,
    locked,
    lockedWhy: locked ? (mirror ? t('taskbar.telefon_ekrani') : t('window.ekran_kilitli')) : null,
    policy,
    level: policy.mode === 'auto' ? normalizeAutoDensity(policy.density) : AUTO_DENSITY_DEFAULT,
    calculated,
    dpi: Math.round(dpi),
    swDp,
    targetDp: policy.mode === 'target' ? policy.dp : DP_AUTO,
    resolution: normalizeWindowOverrides(win.overrides).resolution_mode ?? FOLLOW,
  };
}
