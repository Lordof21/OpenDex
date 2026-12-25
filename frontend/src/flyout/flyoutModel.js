// Pure rules of the panel (tested on their own).
import { t } from '../i18n/index.js';
import { deviceNameAndLink } from '../wireless/connectionStatus.js';
import { appId, decayedScore } from '../taskbar/launcher/launcherModel.js';
import { isOwnTool } from '../window/mirrorPackage.js';

/** The header's two lines and its status dot. */
export function headerLine({ connectionState, device, battery, linkWeak }) {
  if (connectionState === 'disconnected' || connectionState === 'checking') {
    return { title: 'OpenDeX', sub: '', dot: 'bg-muted-foreground/45', warning: false };
  }
  const { name, link } = device ? deviceNameAndLink(device) : {};
  const title = name || t('flyout.telefon');
  if (connectionState === 'reconnecting') return { title, sub: t('flyout.yeniden_baglaniyor'), dot: 'bg-warning animate-pulse', warning: true };
  const parts = [link, linkWeak && t('flyout.baglanti_zayif'), battery != null && `%${battery}`];
  return { title, sub: parts.filter(Boolean).join(' · '), dot: linkWeak ? 'bg-warning' : 'bg-success', warning: Boolean(linkWeak) };
}

/** The dot on the Phone tab: low battery, a hot phone or a weak link. */
export function needsAttention({ battery, thermal, linkWeak }) {
  const low = battery?.level != null && battery.level < 15 && !battery.is_charging;
  return Boolean(low || linkWeak || (thermal && thermal !== 'none' && thermal !== 'light'));
}

/** The window the third tab manages: the one that had focus last, else the top-most. */
export function targetWindow(windows, pickedId = null) {
  return (
    windows.find((w) => w.id === pickedId)
    || windows.find((w) => w.focused)
    || windows.reduce((top, w) => (!top || (w.zIndex ?? 0) > (top.zIndex ?? 0) ? w : top), null)
  );
}

/**
 * "Jump back in": the open windows first, then the apps used last, then the pinned and the rest — so the row is never half
 * empty while the phone has apps.
 */
export function continueItems({ windows, apps, usage = {}, favorites = [], hidden = [], limit, now = Date.now() }) {
  const byId = new Map(apps.map((app) => [appId(app), app]));
  const open = windows.slice(0, limit).map((win) => ({
    key: win.id, window: win, app: byId.get(win.package) || { package: win.package, display_name: win.title },
  }));
  const taken = new Set(windows.map((win) => win.package));
  const score = (app) => (usage[appId(app)] ? decayedScore(usage[appId(app)], now) : 0);
  const rest = apps
    // OpenDeX's own tools are not "where you were" (Files and the mirror have their own buttons) unless really used.
    .filter((app) => !taken.has(appId(app)) && !hidden.includes(appId(app)) && (usage[appId(app)] || !isOwnTool(appId(app))))
    .sort((a, b) => score(b) - score(a) || Number(favorites.includes(appId(b))) - Number(favorites.includes(appId(a))))
    .map((app) => ({ key: appId(app), window: null, app }));
  return [...open, ...rest].slice(0, limit);
}
