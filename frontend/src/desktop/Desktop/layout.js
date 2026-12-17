// The desktop's slot grid and what a layout is made of. No React, no state.
import React from 'react';

import { BUILTIN_SYSTEM_APPS, DEFAULT_FALLBACK_APPS } from '../appRegistry.js';
import { t } from '../../i18n/index.js';

/** A folder as the backend stores it (`custom` on a layout entry) <-> as the desktop uses it. */
export const folderToEntry = (item) => ({ name: item.name || '', type: item.type || 'folder', app_ids: Array.isArray(item.appIds) ? item.appIds : [] });
export function foldersFromLayout(entries) {
  if (!Array.isArray(entries)) return [];
  return entries
    .filter((entry) => entry?.custom && typeof entry.package === 'string' && entry.package.startsWith('custom-'))
    .map((entry) => ({
      id: entry.package,
      name: entry.custom.name || '',
      type: entry.custom.type || 'folder',
      appIds: Array.isArray(entry.custom.app_ids) ? entry.custom.app_ids : [],
    }));
}
export const layoutSignature = (layout, folders) => JSON.stringify([layout, (folders || []).map((f) => [f.id, f.name, f.type, f.appIds])]);

export const COLUMNS = 17;
export const ROWS = 7;
export const CELLS = COLUMNS * ROWS; // 119 slots

export const SCALE_LABEL = {
  small: t('desktop.kucuk'),
  medium: t('common.orta'),
  large: t('desktop.buyuk'),
  xlarge: t('desktop.ekstra_buyuk'),
};

export const SCALE_VALUE = {
  small: 0.82,
  medium: 1.0,
  large: 1.2,
  xlarge: 1.45,
};

/** Simge kutusu (48 px) `transform: scale` ile büyür ama yerleşimde yer tutmaz: büyütülen yarım fark kadar dikey boşluk ayrılır, yoksa
 *  ikon altındaki etiketin üstüne biner. Küçültmede ek boşluk gerekmez. */
const ICON_BOX_PX = 48;
export const scaleMargin = (factor) => Math.max(0, ((factor || 1) - 1) * (ICON_BOX_PX / 2));

const CURATED_ESSENTIAL_CATEGORIES = [
  // OpenDeX's own icons are placed first by buildDefaultSlots; these are the Android daily drivers.
  { key: 'browser', test: (pkg, name) => /chrome|browser|sbrowser|firefox|opera|edge|internet|tarayıcı/i.test(`${pkg} ${name}`) },
  { key: 'files', test: (pkg, name) => /files|filemanager|documentsui|myfiles|dosyalar|dosya/i.test(`${pkg} ${name}`) },
  { key: 'gallery', test: (pkg, name) => /gallery|photos|fotoğraf|galeri/i.test(`${pkg} ${name}`) },
  { key: 'camera', test: (pkg, name) => /camera|kamera/i.test(`${pkg} ${name}`) },
  { key: 'settings', test: (pkg, name) => (pkg === 'com.android.settings' || /settings|ayarlar/i.test(name)) && !pkg.includes('opendex') },
  { key: 'youtube', test: (pkg, name) => /youtube/i.test(`${pkg} ${name}`) },
  { key: 'messages', test: (pkg, name) => /whatsapp|messaging|mms|telegram|signal|mesaj/i.test(`${pkg} ${name}`) },
  { key: 'phone', test: (pkg, name) => /dialer|contacts|telefon|rehber/i.test(`${pkg} ${name}`) },
  { key: 'store', test: (pkg, name) => /vending|playstore|play store|store|mağaza/i.test(`${pkg} ${name}`) },
  { key: 'music', test: (pkg, name) => /spotify|music|müzik|ytmusic/i.test(`${pkg} ${name}`) },
  { key: 'calendar', test: (pkg, name) => /calendar|takvim/i.test(`${pkg} ${name}`) },
  { key: 'calculator', test: (pkg, name) => /calculator|hesap/i.test(`${pkg} ${name}`) },
  { key: 'notes', test: (pkg, name) => /notes|keep|notlar/i.test(`${pkg} ${name}`) },
];

// The cell the n-th default item takes: columns fill top to bottom (see buildDefaultSlots).
const defaultCellOf = (index) => (index % ROWS) * COLUMNS + Math.floor(index / ROWS);

/** Puts OpenDeX's built-in icons that the saved layout does not mention at all back on the desktop. Returns the SAME object when
 *  nothing is missing. An icon the user hid is in the saved layout (hidden) and is left alone. */
export function restoreMissingBuiltins(layoutObj, savedLayout) {
  const known = new Set((savedLayout || []).map((entry) => entry.package));
  const next = { ...layoutObj };
  let changed = false;
  BUILTIN_SYSTEM_APPS.forEach((app, index) => {
    if (known.has(app.package)) return;
    let cell = defaultCellOf(index);
    if (next[cell]) cell = Array.from({ length: CELLS }, (_, i) => i).find((i) => !next[i]) ?? -1;
    if (cell < 0) return;
    next[cell] = app.package;
    changed = true;
  });
  return changed ? next : layoutObj;
}

export function buildDefaultSlots(apps) {
  const effectiveApps = apps && apps.length > 2 ? apps : DEFAULT_FALLBACK_APPS;
  const chosenPkgs = new Set();
  const sorted = [];

  // Built-in system apps first
  for (const app of effectiveApps) {
    if (app.isBuiltin && !chosenPkgs.has(app.package)) {
      sorted.push(app);
      chosenPkgs.add(app.package);
    }
  }

  // Curated essentials (at most 1 app per essential category)
  for (const cat of CURATED_ESSENTIAL_CATEGORIES) {
    const match = effectiveApps.find(
      (a) => !chosenPkgs.has(a.package) && cat.test(a.package, a.display_name)
    );
    if (match) {
      sorted.push(match);
      chosenPkgs.add(match.package);
    }
  }

  // NOTE: Windows / DeX design pattern:
  // We do NOT append all remaining installed apps!
  // The desktop holds only curated essential favorites (~10-14 apps).
  // All other apps live in the App Drawer / Start Menu and can be pinned to desktop on demand.

  // Assign column-by-column (filling down each column first: 7 items per column)
  const layout = {};
  sorted.forEach((app, index) => {
    if (index < CELLS) {
      const column = Math.floor(index / ROWS);
      const row = index % ROWS;
      const cell = row * COLUMNS + column;
      layout[cell] = app.package;
    }
  });

  return layout;
}
