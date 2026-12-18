// Pencere durum modeli — SAF (React/Zustand'dan bağımsız, tablo testli).
//
// Üç soruya TEK doğruluk kaynağı verir; eskiden her biri 4-5 yerde ayrı hesaplanıyordu ve biri unutulunca hata çıkıyordu:
//   1. Başlık gizli mi?            → isHeaderHidden            (15)
//   2. Pencere hangi kipte, "geri" nereye döner?  → modeOf / plan* (19)
//   3. DPI kim, hangi kural?       → dpiPolicyOf / targetDisplaySizeForWindow

import {
  DEFAULT_WINDOWED,
  FRAME_BORDER_PX,
  FRAME_CHROME_H_PX,
  TASKBAR_H,
  TITLEBAR_H_PX,
  AUTO_DENSITY_DEFAULT,
  clampDragY,
  normalizeAutoDensity,
  customResolutionOf,
  targetDisplaySizeForMode,
} from './windowMath/index.js';
import { isMirrorPackage } from './mirrorPackage.js';
import { t } from '../i18n/index.js';

// ───────────────────────────────────────────────────────────────── 1. Başlık
export const HEADER_MODES = ['follow', 'pinned', 'hover'];
export const HEADER_MODE_LABELS = { follow: t('window.genele_uy'), pinned: t('window.sabit'), hover: t('window.hover') };

/** `follow` = genel ayara (header_hover_mode) uy, `pinned` = hep görünür, `hover` = hep gizli (üst şeritten açılır). */
export function normalizeHeaderMode(mode) {
  return HEADER_MODES.includes(mode) ? mode : 'follow';
}

export function nextHeaderMode(mode) {
  const idx = HEADER_MODES.indexOf(normalizeHeaderMode(mode));
  return HEADER_MODES[(idx + 1) % HEADER_MODES.length];
}

/**
 * Başlık bu pencerede gizli mi? Tam ekran / kaplanmış / ayna penceresi HER ZAMAN gizli;
 * diğerlerinde pencerenin kendi `headerMode`'u (follow → genel ayar) karar verir.
 */
export function isHeaderHidden(win, settings) {
  if (!win) return false;
  if (win.fullscreen || win.maximized || isMirrorPackage(win.package)) return true;
  const mode = normalizeHeaderMode(win.headerMode);
  if (mode === 'hover') return true;
  if (mode === 'pinned') return false;
  return Boolean(settings?.header_hover_mode);
}

// ───────────────────────────────────────────────────────────────── kutu → tuval
/** Bir kipte pencere kutusunun kaç px'i VİDEO DEĞİL (kenarlık + görünür başlık). Kaplanmış/tam ekran çerçevesiz. */
export function chromeForMode(mode, headerHidden) {
  if (mode === 'maximized' || mode === 'fullscreen') return { dw: 0, dh: 0 };
  return { dw: FRAME_BORDER_PX, dh: headerHidden ? FRAME_BORDER_PX : FRAME_CHROME_H_PX };
}

export function canvasBoxFor(box, mode, headerHidden) {
  const { dw, dh } = chromeForMode(mode, headerHidden);
  return { w: Math.max(1, Math.round(box.w) - dw), h: Math.max(1, Math.round(box.h) - dh) };
}

// ───────────────────────────────────────────────────────────────── 3. DPI politikası
// { mode: 'auto', density? } | { mode: 'custom', dpi } | { mode: 'target', dp } | { mode: 'phone' } — biri seçilince diğerleri
// yoktur (tip düzeyinde). 'phone' = "Telefon ölçeği": uzun kenar = telefonun uzun kenarı (dp).
// `density` ('close' | 'wide'; yoksa orta = varsayılan) yalnız Oto'nun eğilimidir (windowMath.AUTO_DENSITY_FACTOR).
export const AUTO_POLICY = Object.freeze({ mode: 'auto' });

// { mode: 'follow' } = "Genele uy": pencere kendi politikasını TUTMAZ, her hesapta genel ayardan (policyFromSettings) okur —
// genel ayar değişince bu pencere de değişir. Diğer modlar pencerenin kendi sabit tercihidir (genel ayar yalnız yeni pencere varsayılanı).
export const DPI_FOLLOW = Object.freeze({ mode: 'follow' });

export function normalizeDpiPolicy(policy) {
  if (policy?.mode === 'follow') return { mode: 'follow' };
  if (policy?.mode === 'custom' && Number(policy.dpi) > 0) return { mode: 'custom', dpi: Math.round(Number(policy.dpi)) };
  if (policy?.mode === 'target' && Number(policy.dp) > 0) return { mode: 'target', dp: Math.round(Number(policy.dp)) };
  if (policy?.mode === 'phone') return { mode: 'phone' };
  const density = normalizeAutoDensity(policy?.density);
  return density === AUTO_DENSITY_DEFAULT ? { mode: 'auto' } : { mode: 'auto', density };
}

/** Genel ayar YALNIZ yeni pencere varsayılanıdır: özel DPI > Target DP > otomatik. */
export function policyFromSettings(settings) {
  if (Number(settings?.custom_dpi) > 0) return { mode: 'custom', dpi: Math.round(Number(settings.custom_dpi)) };
  if (Number(settings?.target_dp) > 0) return { mode: 'target', dp: Math.round(Number(settings.target_dp)) };
  return { mode: 'auto' };
}

/** Pencerenin kendi politikası; yoksa (eski pencere) eski `dpLocked` bayrağından, o da yoksa genel ayardan türetilir. */
export function dpiPolicyOf(win, settings) {
  if (win?.dpiPolicy) {
    const own = normalizeDpiPolicy(win.dpiPolicy);
    return own.mode === 'follow' ? policyFromSettings(settings) : own;
  }
  if (win?.dpLocked && Number(win.dpi) > 0) return { mode: 'custom', dpi: Math.round(Number(win.dpi)) };
  return policyFromSettings(settings);
}

/** Hub "Dinamik DP" durumu: 'follow' (Genele uy) | 'on' (Açık: otomatik yoğunluk) | 'off' (Kapalı: yoğunluk sabit/özel DPI). */
export function dynamicDpModeOf(win) {
  if (win?.dpiPolicy && normalizeDpiPolicy(win.dpiPolicy).mode === 'follow') return 'follow';
  return dpiPolicyOf(win, null).mode === 'custom' ? 'off' : 'on';
}

/**
 * Hub "Dinamik DP" karosunun durumu. `active`: yoğunluk politikası bu pencerede GERÇEKTEN uygulanıyor mu. Genel
 * "Gerçek çözünürlük" kapalıyken hiçbir pencereye uygulanmaz (geometrySlice isDynamic) — pencerenin kendi seçimi ne olursa
 * olsun etkin değildir; seçim silinmez, genel ayar açılınca geri gelir. Ayar yok sayılırsa (undefined) açık kabul edilir.
 */
export function dynamicDpStatusOf(win, settings) {
  const resolutionOff = settings?.dynamic_resolution_enabled === false;
  const policyMode = dpiPolicyOf(win, settings).mode;
  // "Flex DP kilidi" (genel ayar ya da pencerenin kendi üst katmanı) boyutlandırmada yoğunluğu SABİT tutar: politika "Açık" bile olsa
  // pencere yeniden boyutlanınca dp değişmez. Karo bunu söylemeden "Açık" gösterirse DeX Ayarları'ndaki kilitle çelişir ("Oto açık ama dp
  // gelmiyor"). Özel DPI politikasında kilit zaten anlamsız (özel DPI sabittir), orada ayrıca belirtilmez.
  const locked = !resolutionOff && policyMode !== 'custom' && Boolean(settingsForWindow(win, settings)?.dp_lock_enabled);
  return {
    active: !resolutionOff && policyMode !== 'custom' && !locked,
    mode: dynamicDpModeOf(win),
    resolutionOff,
    locked,
  };
}

/** Hub karosunun döngüsü: Genele uy → Açık → Kapalı → Genele uy. */
export function nextDynamicDpMode(mode) {
  return mode === 'follow' ? 'on' : mode === 'on' ? 'off' : 'follow';
}

export function policyArgs(policy) {
  const p = normalizeDpiPolicy(policy);
  return {
    customDpi: p.mode === 'custom' ? p.dpi : 0,
    targetDp: p.mode === 'target' ? p.dp : 0,
    phoneScale: p.mode === 'phone',
    autoDensity: p.mode === 'auto' ? normalizeAutoDensity(p.density) : AUTO_DENSITY_DEFAULT,
  };
}

// ───────────────────────────────────────────────────────────────── 4. Pencere başına ayarlar
// DeX Ayarları'nın "Bu pencere" bölümü, genel ayarların pencereye özgü üst katmanını yazar: `win.overrides`.
// Anahtar YOKSA pencere genel ayarı izler ("Genele uy"). Backend akış ayarlarından habersizdir — pencere için hesaplanan
// sonuç (akış w×h ve dpi) zaten pencereye özgü gönderilir. Tek istisna ön-iniş: pencerenin kendi seçimi telefona aktarma
// isteğiyle birlikte gider (continuitySlice.handoffWindowToPhone), yoksa backend genel ayarı kullanır.
export const RESOLUTION_MODES = Object.freeze([
  'dynamic', 'dynamic_fit', 'dynamic_fix', 'phone_scale',
  '1080p', 'tablet', '2k', '2.5k', 'fixed_1080p', 'fixed_1200p', 'fixed_1440p', 'fixed_1600p',
]);

/**
 * Telefona aktarırken ön-iniş (backend handoff_manager._prelanding_choice): genel ayar ve pencerenin kendi seçimi aynı sözlüğü
 * kullanır. 'auto': yapılır — ekranı hem ön-inişte hem taşımada yeniden kurulacak bir uygulama dışında; 'on': her uygun aktarımda;
 * 'off': hiç (taşıma boyut ve yoğunluğu telefonda tek adımda değiştirir).
 */
export const PRELANDING_MODES = Object.freeze(['auto', 'on', 'off']);

const OVERRIDE_VALIDATORS = {
  resolution_mode: (v) => RESOLUTION_MODES.includes(v) || customResolutionOf(v) != null,
  dp_lock_enabled: (v) => typeof v === 'boolean',
  handoff_prelanding: (v) => PRELANDING_MODES.includes(v),
};
export const WINDOW_OVERRIDE_KEYS = Object.freeze(Object.keys(OVERRIDE_VALIDATORS));

/** Yalnız bilinen anahtarlar ve geçerli değerler kalır; eski/bozuk kalıcı kayıt pencereyi asla bozmaz. */
export function normalizeWindowOverrides(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const key of WINDOW_OVERRIDE_KEYS) {
    if (key in raw && OVERRIDE_VALIDATORS[key](raw[key])) out[key] = raw[key];
  }
  return out;
}

/**
 * Bir pencere için ETKİN ayarlar: genel ayarlar + pencerenin kendi üst katmanı. Pencereye dair her hesap (akış
 * hedefi, sabit/dinamik kip kararları, DP kilidi) genel ayarı DOĞRUDAN değil, bunu okur.
 */
export function settingsForWindow(win, settings) {
  const own = normalizeWindowOverrides(win?.overrides);
  if (Object.keys(own).length === 0) return settings;
  return { ...(settings || {}), ...own };
}

/** Pencerenin bu ayarı kendisi mi belirliyor (true), yoksa genel ayarı mı izliyor (false)? */
export function hasWindowOverride(win, key) {
  return key in normalizeWindowOverrides(win?.overrides);
}

/** Genel ön-iniş ayarı: eski açık/kapalı anahtar da okunur (açık = 'auto', o zamanki davranış; kapalı = 'off'); bilinmeyen = 'auto'. */
export function normalizePrelanding(value) {
  if (value === true) return 'auto';
  if (value === false) return 'off';
  return PRELANDING_MODES.includes(value) ? value : 'auto';
}

/** Pencerenin kendi ön-iniş seçimi: 'follow' (Genele uy) | 'auto' | 'on' | 'off'. */
export function prelandingModeOf(win) {
  return normalizeWindowOverrides(win?.overrides).handoff_prelanding ?? 'follow';
}

/** Bu pencerenin telefona aktarımında GEÇERLİ olan ön-iniş (özel > genel). */
export function effectivePrelanding(win, settings) {
  const own = prelandingModeOf(win);
  return own === 'follow' ? normalizePrelanding(settings?.handoff_prelanding) : own;
}

/** Ön-iniş seçiminin adı — Hub, DeX Ayarları ve Ayarlar aynı sözcükleri kullanır. */
export const PRELANDING_LABELS = {
  follow: t('window.genele_uy'), auto: t('common.otomatik_2'), on: t('common.acik_2'), off: t('common.kapali_2'),
};

/** Hub satırının döngüsü: Genele uy → Otomatik → Açık → Kapalı → Genele uy. */
export function nextPrelandingMode(mode) {
  return mode === 'follow' ? 'auto' : mode === 'auto' ? 'on' : mode === 'on' ? 'off' : 'follow';
}

/**
 * Bir pencere kutusu için akış hedefi (w,h,dpi) — Hub, snap, kaplama, tam ekran, DeX Ayarları ve
 * ResizeHandle'ın HEPSİ bunu çağırır. Başlık durumu ve çerçeve payı burada bir kez doğru hesaplanır.
 *
 * `mode`: kutunun ait olduğu kip ('normal' | 'snapped' | 'maximized' | 'fullscreen') — hedef kip, mevcut kip
 * olmayabilir (kaplamaya geçerken hedef 'maximized'). `headerHidden` verilmezse `mode` ve pencereden türetilir.
 * Pencerenin kendi ayarları (çözünürlük kipi, DP kilidi) genel ayarın üstüne uygulanır (settingsForWindow).
 */
export function targetDisplaySizeForWindow(win, globalSettings, box, { mode = 'normal', headerHidden, policy, ignoreDpLock = false } = {}) {
  const settings = settingsForWindow(win, globalSettings);
  const resolutionMode = settings?.resolution_mode || 'dynamic';
  const pol = policy ? normalizeDpiPolicy(policy) : dpiPolicyOf(win, settings);
  const { customDpi, targetDp, phoneScale, autoDensity } = policyArgs(pol);
  const hidden = headerHidden ?? isHeaderHidden({ ...win, maximized: mode === 'maximized', fullscreen: mode === 'fullscreen' }, settings);
  const canvas = canvasBoxFor(box, mode, hidden);
  const res = targetDisplaySizeForMode(
    resolutionMode, customDpi, targetDp, box.w, box.h, canvas.w, canvas.h, mode === 'fullscreen', hidden, phoneScale, autoDensity,
  );
  // "DP kilidi" yoğunluğu BOYUTLANDIRMADA sabit tutar: özel DPI seçilmemişse pencerenin mevcut yoğunluğu korunur.
  // `ignoreDpLock`: kullanıcı yoğunluğu AÇIKÇA değiştirdi (DeX Ayarları / Hub); kilit yeni değeri tutar, isteği engellemez.
  if (!ignoreDpLock && pol.mode !== 'custom' && settings?.dp_lock_enabled && Number(win?.dpi) > 0) res.dpi = Number(win.dpi);
  return res;
}

// ───────────────────────────────────────────────────────────────── 2. Kipler
/** 'normal' | 'snapped' | 'maximized' | 'fullscreen' */
export function modeOf(win) {
  if (win.fullscreen) return 'fullscreen';
  if (win.maximized) return 'maximized';
  if (win.snapZone) return 'snapped';
  return 'normal';
}

export function snapBoxFor(zone, work) {
  const halfW = Math.floor(work.w / 2);
  const halfH = Math.floor(work.h / 2);
  const rightX = work.w - halfW;
  const bottomY = work.h - halfH;
  switch (zone) {
    case 'left': return { x: 0, y: 0, w: halfW, h: work.h };
    case 'right': return { x: rightX, y: 0, w: halfW, h: work.h };
    case 'tl': return { x: 0, y: 0, w: halfW, h: halfH };
    case 'tr': return { x: rightX, y: 0, w: halfW, h: halfH };
    case 'bl': return { x: 0, y: bottomY, w: halfW, h: halfH };
    case 'br': return { x: rightX, y: bottomY, w: halfW, h: halfH };
    default: return osSnapBoxFor(zone, work);   // the other layouts of the menu (3/5 + stack, thirds); null for an unknown zone
  }
}

/**
 * İşletim sistemi penceresi (PiP) için ekran bölgeleri — Windows 11'in yerleşim menüsündeki düzenler: [x, y, genişlik, yükseklik], ekranın
 * çalışma alanına oranı. (DeX içi pencereler `snapBoxFor`'un 7 bölgesini kullanır; bunlar onun üst kümesidir.)
 */
export const OS_SNAP_ZONES = Object.freeze({
  left: [0, 0, 1 / 2, 1], right: [1 / 2, 0, 1 / 2, 1],
  tl: [0, 0, 1 / 2, 1 / 2], tr: [1 / 2, 0, 1 / 2, 1 / 2], bl: [0, 1 / 2, 1 / 2, 1 / 2], br: [1 / 2, 1 / 2, 1 / 2, 1 / 2],
  main: [0, 0, 3 / 5, 1], 'stack-t': [3 / 5, 0, 2 / 5, 1 / 2], 'stack-b': [3 / 5, 1 / 2, 2 / 5, 1 / 2],
  l23: [0, 0, 2 / 3, 1], r13: [2 / 3, 0, 1 / 3, 1],
  l13: [0, 0, 1 / 3, 1], r23: [1 / 3, 0, 2 / 3, 1],
});

/** Bir bölgenin çalışma alanındaki kutusu ({x, y, w, h}; alanın sol-üstüne göre). Kenarlar yuvarlanır: komşu bölgeler arasında boşluk/çakışma kalmaz. */
export function osSnapBoxFor(zone, area) {
  const z = OS_SNAP_ZONES[zone];
  if (!z) return null;
  const left = Math.round(area.w * z[0]);
  const top = Math.round(area.h * z[1]);
  return { x: left, y: top, w: Math.round(area.w * (z[0] + z[2])) - left, h: Math.round(area.h * (z[1] + z[3])) - top };
}

/** Ekran kutuları: `full` = taskbar dahil (mutlak tam ekran), `work` = taskbar hariç (kaplama / snap). */
export function viewportBoxes(vw, vh) {
  return { full: { w: vw, h: vh }, work: { w: vw, h: Math.max(200, vh - TASKBAR_H) } };
}

/** NORMAL kutu (geri dönülecek yer). Hiç kaydedilmediyse varsayılan pencere kutusu. */
export function restoreBoxOf(win) {
  if (win._prevW > 0 && win._prevH > 0) {
    return { x: win._prevX ?? 80, y: win._prevY ?? 60, w: win._prevW, h: win._prevH };
  }
  return { x: 80, y: 60, w: DEFAULT_WINDOWED.w, h: DEFAULT_WINDOWED.h };
}

/**
 * Kayıt KURALI: NORMAL kutu yalnızca 'normal' kipten çıkarken, BİR KEZ yazılır. Kaplama / tam ekran / snap
 * sırasında (pencere zaten normal değilken) ASLA yeniden yazılmaz — eskiden snap→kapla geçişi snap kutusunu
 * "önceki boyut" diye üzerine yazıyor, "geri" yarım ekrana dönüyordu (13).
 */
function recordRestore(win) {
  if (modeOf(win) !== 'normal') return {};
  return {
    _prevX: win.x ?? 80,
    _prevY: win.y ?? 60,
    _prevW: win.w || DEFAULT_WINDOWED.w,
    _prevH: win.h || DEFAULT_WINDOWED.h,
  };
}

const entryOf = (win) => ({ mode: modeOf(win), zone: win.snapZone ?? null });

/** Bir kipe geçişin sonucu: hedef kip + kutu + store'a yazılacak yama. */
function build(win, entry, ctx, extra) {
  let box;
  let flags;
  switch (entry.mode) {
    case 'maximized':
      box = { x: 0, y: 0, ...ctx.work };
      flags = { maximized: true, fullscreen: false, snapZone: null };
      break;
    case 'fullscreen':
      box = { x: 0, y: 0, ...ctx.full };
      flags = { maximized: false, fullscreen: true, snapZone: null };
      break;
    case 'snapped':
      box = snapBoxFor(entry.zone, ctx.work) || restoreBoxOf(win);
      flags = { maximized: false, fullscreen: false, snapZone: snapBoxFor(entry.zone, ctx.work) ? entry.zone : null };
      break;
    default:
      box = restoreBoxOf(win);
      flags = { maximized: false, fullscreen: false, snapZone: null };
  }
  const mode = flags.fullscreen ? 'fullscreen' : flags.maximized ? 'maximized' : flags.snapZone ? 'snapped' : 'normal';
  return {
    mode,
    zone: flags.snapZone,
    box,
    patch: { ...flags, ...extra, x: box.x, y: box.y, w: box.w, h: box.h },
  };
}

/** "Ekranı kapla" düğmesi / çift tık. */
export function planMaximizeToggle(win, ctx) {
  const mode = modeOf(win);
  const stack = win.modeStack || [];
  if (mode === 'maximized') {
    const prev = stack[stack.length - 1] ?? { mode: 'normal' };
    return build(win, prev, ctx, { modeStack: stack.slice(0, -1) });
  }
  if (mode === 'fullscreen') {
    return build(win, { mode: 'maximized' }, ctx, { modeStack: stack }); // tam ekrandan kapla: geri yığını korunur
  }
  return build(win, { mode: 'maximized' }, ctx, { ...recordRestore(win), modeStack: [entryOf(win)] });
}

/** Hub "Tam ekran" (mutlak, taskbar dahil). Çıkış: girişten önceki kip (normal / snap / kaplanmış). */
export function planFullscreenToggle(win, ctx) {
  const mode = modeOf(win);
  const stack = win.modeStack || [];
  if (mode === 'fullscreen') {
    const prev = stack[stack.length - 1] ?? { mode: 'normal' };
    return build(win, prev, ctx, { modeStack: stack.slice(0, -1) });
  }
  return build(win, { mode: 'fullscreen' }, ctx, { ...recordRestore(win), modeStack: [...stack, entryOf(win)] });
}

/** Kenar/köşe yapışması. 'max'/'top' kaplamaya döner (zaten kaplanmışsa null = yapılacak bir şey yok). */
export function planSnap(win, zone, ctx) {
  if (zone === 'max' || zone === 'top') {
    return modeOf(win) === 'maximized' ? null : planMaximizeToggle(win, ctx);
  }
  if (!snapBoxFor(zone, ctx.work)) return null;
  return build(win, { mode: 'snapped', zone }, ctx, { ...recordRestore(win), modeStack: [] });
}

/**
 * Kaplanmış / snap'li pencereyi BAŞLIKTAN çekince (Windows davranışı): eski (normal) boyuta döner ve
 * imlecin başlıktaki GÖRELİ x konumu korunur. Mutlak tam ekran ('fullscreen') sürüklenemez → null.
 */
export function planDragRestore(win, pointer, ctx) {
  const mode = modeOf(win);
  if (mode !== 'maximized' && mode !== 'snapped') return null;
  const current = mode === 'maximized' ? { x: 0, w: ctx.work.w } : { x: win.x ?? 0, w: win.w || ctx.work.w };
  const ratio = Math.max(0, Math.min(1, current.w > 0 ? (pointer.x - current.x) / current.w : 0.5));
  const restore = restoreBoxOf(win);
  const x = Math.round(pointer.x - ratio * restore.w);
  const y = clampDragY(Math.round((pointer.y ?? 0) - TITLEBAR_H_PX / 2));
  return {
    mode: 'normal',
    zone: null,
    box: { x, y, w: restore.w, h: restore.h },
    patch: { maximized: false, fullscreen: false, snapZone: null, modeStack: [], x, y, w: restore.w, h: restore.h },
  };
}

/**
 * Başlık görününce / kaybolunca serbest bir pencerenin yeni kutusu: GÖRÜNTÜ ne boyut ne yer değiştirir (500 px'lik görüntü + 20 px başlık
 * = 520 px'lik pencere; başlık kalkınca yine 500 px görüntü). Başlık görüntünün ÜSTÜNE eklenir: pencere yukarı büyür. Yukarıda yer yoksa
 * (üst sınır `top`) üst kenar sınırda kalır ve eksik kısım kadar pencere AŞAĞI itilir; `push` bu itilen miktardır — başlık kalkarken
 * geri verilir, görüntü başladığı yere döner.
 *
 * @param box     { x, y, w, h } pencerenin şimdiki kutusu (çerçeve dahil)
 * @param hidden  başlığın YENİ durumu (true = gizli / üstüne biner)
 * @returns { x, y, w, h, push }
 */
export function boxForHeaderChange(box, { hidden, top = 0, push = 0 }) {
  const delta = FRAME_CHROME_H_PX - FRAME_BORDER_PX;
  if (!hidden) {
    const wanted = box.y - delta;
    const y = Math.max(top, wanted);
    return { x: box.x, y, w: box.w, h: box.h + delta, push: y - wanted };
  }
  return { x: box.x, y: Math.max(top, box.y + delta - push), w: box.w, h: Math.max(1, box.h - delta), push: 0 };
}

/** Pencere ilk açılırken (özellikle kaplanmış açılırken) geri dönülecek NORMAL kutuyu kaydeder. */
export function initialRestorePatch(box) {
  return { _prevX: box.x, _prevY: box.y, _prevW: box.w, _prevH: box.h };
}

/**
 * A window that lives only on this side (Files, Updates, a Workspace crop): no session, no stream. Every such window starts from
 * this one shape — `resolutionLocked` keeps every dynamic-resolution / resize-commit path away from it.
 */
export function ownWindow({ id, kind, pkg, title, box, zIndex, maximized = false, headerMode = 'follow', ...extra }) {
  return {
    id,
    kind,
    package: pkg,
    title,
    ...box,
    zIndex,
    minimized: false,
    maximized,
    focused: true,
    fullscreen: false,
    fps: 0,
    frozen: false,
    pinned: false,
    resolutionLocked: true,
    wsUrl: null,
    deviceW: 0,
    deviceH: 0,
    dpi: null,
    videoFitMode: 'fit',
    headerMode,
    modeStack: [],
    ...extra,
    ...initialRestorePatch(box),
  };
}

// ───────────────────────────────────────────────────────────────── sabit çözünürlükte yön
const ORIENTATION_BAND = 0.08; // kare bölgede (en/boy ≈ 1) yön DEĞİŞTİRİLMEZ — histerezis

/**
 * Sabit çözünürlük kipinde (1080p, 2K…) pencere kutusunun yönü akışın yönüyle uyuşuyor mu? Uyuşmuyorsa hangi
 * yöne DÖNÜLMELİ: 'portrait' | 'landscape' | null (değişiklik yok). Çözünürlük SABİT kalır, yalnızca yön döner
 * (1080×1920 ⟷ 1920×1080). Kareye yakın kutuda (±%8) mevcut yön korunur: sınırda titreşim olmaz.
 */
export function fixedOrientationFlip({ boxW, boxH, deviceW, deviceH }) {
  if (!(boxW > 0 && boxH > 0 && deviceW > 0 && deviceH > 0)) return null;
  const ratio = boxW / boxH;
  const devicePortrait = deviceH > deviceW;
  if (ratio >= 1 - ORIENTATION_BAND && ratio <= 1 + ORIENTATION_BAND) return null;
  const wantPortrait = ratio < 1;
  if (wantPortrait === devicePortrait) return null;
  return wantPortrait ? 'portrait' : 'landscape';
}

// ───────────────────────────────────────────────────────────────── Ok tuşlarıyla yerleştirme (Windows Win+Ok)
/**
 * Win+Sol/Sağ/Yukarı/Aşağı'nın Windows davranışı; durum = pencerenin kipi (+ bölgesi). `null` = o tuş orada bir şey yapmaz.
 * Değer: bölge adı (yerleş), 'max' (kapla), 'restore' (kaplamadan/yapışmadan çık), 'minimize' ya da 'exit-fullscreen'.
 *
 *   normal      ←sol yarı  →sağ yarı  ↑kapla  ↓küçült
 *   kaplanmış   ←sol yarı  →sağ yarı  ↑—      ↓eski kip (normal ya da geldiği yapışma)
 *   sol yarı    ←—  →eski boyut  ↑sol-üst  ↓sol-alt        (sağ yarı: aynalı)
 *   köşe        ←→ yandaki köşe (kenarda —)  ↑üstte kapla, altta üst köşe  ↓üstte alt köşe, altta küçült
 *   tam ekran   ↓çık
 *
 * Kaynak: Microsoft Snap belgesi + Windows 10/11 deneyi anlatan rehberler; köşe durumlarının aşağı/yukarı geçişleri Windows'ta
 * belgelenmemiştir, yarım→köşe geçişinin simetrisiyle tamamlandı.
 */
const ARROW_MOVES = {
  normal: { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'max', ArrowDown: 'minimize' },
  maximized: { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: null, ArrowDown: 'restore' },
  fullscreen: { ArrowLeft: null, ArrowRight: null, ArrowUp: null, ArrowDown: 'exit-fullscreen' },
  left: { ArrowLeft: null, ArrowRight: 'restore', ArrowUp: 'tl', ArrowDown: 'bl' },
  right: { ArrowLeft: 'restore', ArrowRight: null, ArrowUp: 'tr', ArrowDown: 'br' },
  tl: { ArrowLeft: null, ArrowRight: 'tr', ArrowUp: 'max', ArrowDown: 'bl' },
  tr: { ArrowLeft: 'tl', ArrowRight: null, ArrowUp: 'max', ArrowDown: 'br' },
  bl: { ArrowLeft: null, ArrowRight: 'br', ArrowUp: 'tl', ArrowDown: 'minimize' },
  br: { ArrowLeft: 'bl', ArrowRight: null, ArrowUp: 'tr', ArrowDown: 'minimize' },
};

/** Ok tuşunun sonucu: bir kip planı, 'minimize' ya da (bir şey yapmıyorsa) null. */
export function planArrowMove(win, arrow, ctx) {
  const mode = modeOf(win);
  const move = ARROW_MOVES[mode === 'snapped' ? win.snapZone : mode]?.[arrow];
  if (!move) return null;
  if (move === 'minimize') return 'minimize';
  if (move === 'exit-fullscreen') return planFullscreenToggle(win, ctx);
  if (move === 'restore') {
    return mode === 'maximized' ? planMaximizeToggle(win, ctx) : build(win, { mode: 'normal' }, ctx, { modeStack: [] });
  }
  return planSnap(win, move, ctx);
}
