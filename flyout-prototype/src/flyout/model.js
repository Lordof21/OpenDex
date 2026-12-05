// Panelin saf (React'siz) kuralları. Hepsi model.test.js'te sınanır; gerçek frontend'e aynen taşınır.

import { acronymRanges } from './apps/appsModel.js';

// Sekme sırası: Telefon panelin "ana sayfası"dır (ilk sekme, panel onunla açılır).
export const TABS = ['phone', 'apps', 'window'];
export const PENDING_LIMIT = 3; // bağlı değilken bekleyebilecek en çok uygulama (K14)
export const PARALLEL_LAUNCH = 2; // bağlanınca aynı anda başlatılan en çok uygulama (K14)
export const SEARCH_MEMORY_MS = 30_000; // panel 30 sn içinde yeniden açılırsa arama metni korunur

const FOLD = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };

/** Türkçe duyarlı küçültme + aksan katlama. Uzunluğu korur (eşleşme aralıkları özgün metne uyar). */
export function fold(text) {
  return Array.from(String(text).toLocaleLowerCase('tr'))
    .map((ch) => FOLD[ch] ?? ch)
    .join('');
}

/**
 * Uygulama araması. Sıra: adın başı (0) → bir kelimenin başı (1) → baş harfler "hm" → Hesap Makinesi (1.5) → içinde (2);
 * eşitlikte frecency (`score(app)`, varsayılan sabit kullanım sayısı), sonra ad.
 * Her sonuç `ranges: [[başlangıç, uzunluk], …]` taşır (eşleşen harfleri kalın yazmak için).
 */
export function searchApps(apps, query, { score = (app) => app.uses ?? 0 } = {}) {
  const q = fold(query.trim());
  if (!q) return [];
  const results = [];
  for (const app of apps) {
    if (app.hidden) continue;
    const name = fold(app.name);
    let rank = -1;
    let ranges = null;
    if (name.startsWith(q)) {
      rank = 0;
      ranges = [[0, q.length]];
    } else {
      const word = name.search(new RegExp(`[\\s\\-.]${escapeRegExp(q)}`));
      if (word >= 0) {
        rank = 1;
        ranges = [[word + 1, q.length]];
      } else {
        const acro = acronymRanges(name, q);
        if (acro) {
          rank = 1.5;
          ranges = acro;
        } else {
          const at = name.indexOf(q);
          if (at >= 0) {
            rank = 2;
            ranges = [[at, q.length]];
          }
        }
      }
    }
    if (rank >= 0) results.push({ app, rank, ranges, score: score(app) });
  }
  return results.sort((a, b) => a.rank - b.rank || b.score - a.score || a.app.name.localeCompare(b.app.name, 'tr'));
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A–Z liste için harf grupları (Türkçe sıralama: Ç, Ğ, İ, Ö, Ş, Ü kendi yerinde). */
export function groupByLetter(apps) {
  const sorted = apps.filter((a) => !a.hidden).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  const groups = [];
  for (const app of sorted) {
    const letter = app.name.charAt(0).toLocaleUpperCase('tr');
    const key = /\p{L}/u.test(letter) ? letter : '#';
    const last = groups[groups.length - 1];
    if (last && last.letter === key) last.apps.push(app);
    else groups.push({ letter: key, apps: [app] });
  }
  return groups;
}

/** Sabitlenmiş uygulama yoksa yerine gösterilen "sık kullanılan" 5 uygulama. */
export function frequentApps(apps, count = 5) {
  return apps
    .filter((a) => !a.hidden && (a.uses ?? 0) > 0)
    .sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name, 'tr'))
    .slice(0, count);
}

/**
 * Panel hangi sekmeyle açılır (F3, 2026-12-05 revizyonu): HER ZAMAN Telefon. Tek istisna: genel kısayolla açılınca
 * Uygulamalar (arama odakta) — kısayolun işi "bir şey aç"tır.
 */
export function initialTab({ viaShortcut } = {}) {
  return viaShortcut ? 'apps' : 'phone';
}

/** Bekleyen listesine ekle. Sonuç: 'added' | 'exists' | 'full' (liste değişmez). */
export function addPending(pending, pkg, limit = PENDING_LIMIT) {
  if (pending.includes(pkg)) return { pending, result: 'exists' };
  if (pending.length >= limit) return { pending, result: 'full' };
  return { pending: [...pending, pkg], result: 'added' };
}

/** Bağlanınca bekleyenleri en çok `size`'lık gruplar hâlinde başlat. */
export function launchBatches(pending, size = PARALLEL_LAUNCH) {
  const batches = [];
  for (let i = 0; i < pending.length; i += size) batches.push(pending.slice(i, i + size));
  return batches;
}

/**
 * Pencere sekmesinin hedefi kapanınca/kaldırılınca sıradaki hedef: önce PC'de açık olanlardan en son odaklanan,
 * yoksa listede kalan ilk uygulama, o da yoksa null (boş hâl).
 */
export function nextTarget(openApps, removedId, zOrder = []) {
  const rest = openApps.filter((w) => w.id !== removedId);
  if (!rest.length) return null;
  const byRecency = [...zOrder].reverse().filter((id) => id !== removedId);
  for (const id of byRecency) {
    const w = rest.find((x) => x.id === id && x.location === 'pc');
    if (w) return w.id;
  }
  return rest[0].id;
}

// ── Görüntü yoğunluğu (Hızlı DeX › Yoğunluk / Pencere ile aynı kurallar; sayılar prototip için yaklaşık) ──────────
export const DPI_MIN = 130;
export const DPI_MAX = 340;
export const DP_MIN = 350;
export const DP_MAX = 1120;
export const AUTO_SW_DP = 620; // Oto'nun "orta" eğiliminde hedeflenen en küçük genişlik (≈ 206 DPI @ 800 px)
export const AUTO_DENSITY_FACTOR = { close: 1.2, medium: 1, wide: 0.9 }; // Yakın: yazı %20 büyük · Geniş: %10 küçük
const PHONE_SCALE_DPI = 308; // telefonun kendi yoğunluğu (440) × 0.7 dengelemesi
const FIXED_SIZES = { '1080p': [1920, 1080], tablet: [1920, 1200], '2k': [2560, 1440], '2.5k': [2560, 1600] };

/** `custom_1200x800` → { w, h } */
export function customSizeOf(mode) {
  const m = /^custom_(\d+)x(\d+)$/.exec(String(mode ?? ''));
  return m ? { w: Number(m[1]), h: Number(m[2]) } : null;
}

/** Pencerenin geçerli çözünürlük kipi: kendi seçimi yoksa genel ayar ("Genele uy"). */
export function resolutionModeOf(win, settings) {
  return win.overrides?.resolution_mode ?? settings.resolution;
}

/** Akışın piksel boyutu (telefonda açılan sanal ekranın boyutu). */
export function streamSize(win, settings) {
  if (win.mirror) return { w: 1220, h: 2712 };
  const mode = resolutionModeOf(win, settings);
  const custom = customSizeOf(mode);
  if (custom) return custom;
  if (FIXED_SIZES[mode]) {
    const [w, h] = FIXED_SIZES[mode];
    return { w, h };
  }
  const landscape = win.orientation === 'landscape';
  if (mode === 'phone_scale') return landscape ? { w: 2400, h: 1080 } : { w: 1080, h: 2400 };
  return landscape ? { w: 1280, h: 800 } : { w: 720, h: 1280 }; // dynamic / dynamic_fix: pencere boyutundan
}

const evenClamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v / 2) * 2));

/** Politikaya göre etkin DPI. `policy.mode`: auto (density: close|medium|wide) · custom (dpi) · target (dp) · phone. */
export function effectiveDpi(win, settings, policy = win.dpiPolicy) {
  const { w, h } = streamSize(win, settings);
  const minSide = Math.min(w, h);
  switch (policy?.mode) {
    case 'custom':
      return policy.dpi;
    case 'target':
      return evenClamp((minSide * 160) / policy.dp, DPI_MIN, DPI_MAX);
    case 'phone':
      return PHONE_SCALE_DPI;
    default: {
      const base = (minSide * 160) / AUTO_SW_DP;
      return evenClamp(base * (AUTO_DENSITY_FACTOR[policy?.density ?? 'medium'] ?? 1), DPI_MIN, DPI_MAX);
    }
  }
}

/** En küçük genişlik (sw dp) = min(en, boy) × 160 / DPI — Android'in sw600dp… niteleyicisinin baktığı değer. */
export function smallestWidthDp(win, settings, policy = win.dpiPolicy) {
  const { w, h } = streamSize(win, settings);
  return Math.round((Math.min(w, h) * 160) / effectiveDpi(win, settings, policy));
}

/**
 * Bölüm rayı: o an "okunan" bölüm. `tops` = her çapanın kaydırma görünümüne göre üst kenarı (px), `line` = yapışkan
 * başlığın alt çizgisi (+ küçük pay). Üst kenarı çizgiyi geçmiş son çapa etkindir; en alta inildiyse son çapa.
 */
export function activeAnchorIndex(tops, line, atBottom) {
  if (!tops.length) return -1;
  if (atBottom) return tops.length - 1;
  let active = 0;
  tops.forEach((top, i) => {
    if (top <= line) active = i;
  });
  return active;
}

/** Pencere sekmesinin hedefi: odaktaki uygulama; yoksa PC'de açık ilk pencere; o da yoksa ilk açık uygulama. */
export function resolveTarget(openApps, focusedId) {
  return openApps.find((w) => w.id === focusedId) ?? openApps.find((w) => w.location === 'pc') ?? openApps[0] ?? null;
}

/** Pil çubuğu tonu: < 10 kırmızı, < 20 amber. */
export function batteryTone(level) {
  if (level < 10) return 'critical';
  if (level < 20) return 'warning';
  return 'ok';
}

/** Telefon sekmesindeki amber nokta: pil < 15, ısı ≥ 42 °C ya da gecikme ≥ 60 ms. */
export function phoneNeedsAttention(device) {
  return device.battery < 15 || device.tempC >= 42 || device.latencyMs >= 60;
}

/** Başlığın alt satırı. */
export function headerSubline({ device, conn, insecure5555, background }) {
  if (conn === 'connecting') return { tone: 'muted', text: 'Bağlanıyor…' };
  if (conn === 'lost') return { tone: 'warning', text: 'Bağlantı koptu' };
  if (conn !== 'connected') return { tone: 'muted', text: 'Son bağlantı: 12 dk önce' };
  if (insecure5555) return { tone: 'warning', text: 'Kablosuz · 5555 açık' };
  const parts = [device.transport === 'usb' ? 'USB' : 'Wi-Fi', 'şifreli', `%${device.battery}`];
  if (background) parts.push('beklemede');
  return { tone: 'muted', text: parts.join(' · ') };
}

/** Bir açık uygulamanın durum satırı (Pencere sekmesi, hedef kartı). */
export function windowStatus(win, settings) {
  if (win.location === 'phone') return win.playing ? 'Telefonda · ses çalıyor' : 'Telefonda · arka planda';
  if (win.minimized) return `Bilgisayarda · simge durumunda`;
  const { w, h } = streamSize(win, settings);
  return `Bilgisayarda · ${w}×${h} · ${effectiveDpi(win, settings)} DPI · ${settings.fps} FPS`;
}
