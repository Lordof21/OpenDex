// App list client — PackageManager launcher query on the backend.

import { api } from '../lib/api.js';
import { t } from '../i18n/index.js';

let cache = null;

export const BUILTIN_SYSTEM_APPS = [
  { package: 'com.opendex.settings', display_name: t('common.opendex_ayarlari'), is_system: true, isBuiltin: true },
  { package: 'com.opendex.screen_mirror', display_name: t('common.telefon_ekranini_yansit'), is_system: true, isBuiltin: true },
  { package: 'com.opendex.files', display_name: t('common.dosyalar'), is_system: true, isBuiltin: true },
  { package: 'com.opendex.updates', display_name: t('common.guncellemeler'), is_system: true, isBuiltin: true },
];

export const DEFAULT_FALLBACK_APPS = [
  ...BUILTIN_SYSTEM_APPS,
  { package: 'com.android.chrome', display_name: 'Chrome' },
  { package: 'com.sec.android.app.myfiles', display_name: t('desktop.dosyalarim') },
  { package: 'com.sec.android.gallery3d', display_name: t('common.galeri') },
  { package: 'com.android.settings', display_name: t('common.ayarlar') },
  { package: 'com.google.android.youtube', display_name: 'YouTube' },
  { package: 'com.sec.android.app.camera', display_name: t('desktop.kamera') },
  { package: 'com.whatsapp', display_name: t('common.mesajlar') },
  { package: 'com.samsung.android.dialer', display_name: t('desktop.cagri') },
  { package: 'com.android.vending', display_name: 'Play Store' },
  { package: 'com.samsung.android.calendar', display_name: t('common.takvim') },
];

/** The built-in app behind a package name (the system's own mirror package is our screen mirror), else undefined. */
const builtinFor = (pkg) => {
  const own = pkg === 'com.android.internal.mirror' ? 'com.opendex.screen_mirror' : pkg;
  return BUILTIN_SYSTEM_APPS.find((app) => app.package === own);
};

function mergeWithBuiltins(remoteApps) {
  return [...BUILTIN_SYSTEM_APPS, ...(remoteApps || []).filter((a) => !builtinFor(a.package))];
}

let inFlight = null; // the desktop and the taskbar ask at the same moments: one request answers both

export async function fetchAppList({ force = false } = {}) {
  if (cache && !force) return cache;
  inFlight ??= api.get('/api/apps')
    .then((remoteApps) => {
      cache = mergeWithBuiltins(remoteApps);
      return cache;
    })
    .finally(() => { inFlight = null; });
  return inFlight;
}

export async function refreshAppList() {
  // "Yenile" button: RegistryDiff catches new AND uninstalled apps in one pass.
  const diff = await api.post('/api/apps/refresh');
  cache = mergeWithBuiltins(diff.all_apps);
  return { ...diff, all_apps: cache };
}

export function cacheAppList(list) {
  cache = mergeWithBuiltins(list);
}

export function getCachedApp(pkg) {
  const builtin = builtinFor(pkg);
  if (builtin) return builtin;
  if (!cache || !pkg) return null;
  return cache.find((a) => a.package === pkg) || null;
}

/** "com.android.vending" → "Vending": the last part of the package name, as a last resort. */
export function prettifyPackage(pkg) {
  const tail = String(pkg || '').split('.').filter(Boolean).pop() || String(pkg || '');
  const spaced = tail.replace(/[_-]+/g, ' ').trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : String(pkg || '');
}

/** A name that is only the package's own tail ("vending" for com.android.vending) is not a name an app has. */
const isPackageTail = (name, pkg) => {
  const lower = String(name).trim().toLowerCase();
  const p = String(pkg || '').toLowerCase();
  return lower === p || p.endsWith(`.${lower}`);
};

/**
 * The name of an app from what is known: the built-in's own name, a real label that was handed in (a window's title), the phone's
 * own label from the app list, and last whatever was handed in, else the package itself. A package's tail ("vending") handed in as
 * the "label" does not outrank the phone's own label. Callers that need something to SHOW (a window's title) use `appTitleFor`.
 */
export function resolveAppDisplayName(pkg, fallbackName = null) {
  const builtin = builtinFor(pkg);
  if (builtin) return builtin.display_name;
  const given = typeof fallbackName === 'string' ? fallbackName.trim() : '';
  if (given && !given.startsWith('com.') && !isPackageTail(given, pkg)) return given;
  const app = getCachedApp(pkg);
  if (app?.display_name) return app.display_name;
  return given || pkg;
}

// Apps whose package gives no hint of their name and that the phone's list may not have been read for yet.
const WELL_KNOWN = { 'com.android.vending': 'Play Store' };

/**
 * What to call an app on a window's title bar, a chip, a preview: never the raw tail of its package ("vending"). The known name, else
 * the package's last part tidied ("Vending" → for an unknown one, "My notes").
 */
export function appTitleFor(pkg, fallbackName = null) {
  const resolved = resolveAppDisplayName(pkg, fallbackName);
  const readable = resolved && resolved !== pkg && !String(resolved).startsWith('com.') && !isPackageTail(resolved, pkg);
  return readable ? resolved : (WELL_KNOWN[pkg] || prettifyPackage(pkg));
}

