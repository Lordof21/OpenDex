// Güncellemeler penceresi: yalnızca ön yüzde yaşar (arka uçta oturumu/VD'si YOKTUR) — Dosyalar (filesWindow.js) gibi.
// OpenDeX yalnızca BİLGİLENDİRİR: yeni sürüm var mı gösterir, sürüm sayfasını açar; indirme ya da kurulum yapmaz.
// Tek örnek: başlatıcıdan/masaüstünden/bildirimden açış var olanı öne getirir.

import { initialRestorePatch } from './windowModel.js';
import { t } from '../i18n/index.js';

export const UPDATES_KIND = 'updates';
export const UPDATES_PACKAGE = 'com.opendex.updates';
export const UPDATES_ID = 'updates-1';
export const UPDATES_TITLE = t('common.guncellemeler');
export const UPDATES_DEFAULT_SIZE = Object.freeze({ w: 760, h: 580 });

export const isUpdatesWindow = (win) => win?.kind === UPDATES_KIND;
export const isUpdatesPackage = (pkg) => pkg === UPDATES_PACKAGE;

export function buildUpdatesWindow({ zIndex, box, maximized = false }) {
  return {
    id: UPDATES_ID,
    kind: UPDATES_KIND,
    package: UPDATES_PACKAGE,
    title: UPDATES_TITLE,
    ...box,
    zIndex,
    minimized: false,
    maximized,
    focused: true,
    fullscreen: false,
    fps: 0,
    frozen: false,
    pinned: false,
    // Akış çözünürlüğü yok: dinamik çözünürlük / resize commit yolları (hepsi bu bayrağa bakar) kapalıdır.
    resolutionLocked: true,
    wsUrl: null,
    deviceW: 0,
    deviceH: 0,
    dpi: null,
    videoFitMode: 'fit',
    headerMode: 'follow',
    modeStack: [],
    ...initialRestorePatch(box),
  };
}
