// Uygulamalar sekmesinin saf kuralları (React bilmez; appsModel.test.js).
// Kaynaklar: Windows 11 Başlat (Kategori / Izgara / Liste, "en az 3 uygulama yoksa Diğer", grupta en çok kullanılan başa),
// Pixel Launcher (son + sık kullanımdan öneri satırı, öneri gizlenebilir), Raycast (frecency: sıklık × yakınlık),
// iOS Uygulama Arşivi (A–Z listede kenar harf rayı).

export const DAY = 86_400_000;
const HOUR = 3_600_000;

/**
 * Frecency puanı (Firefox/Raycast yaklaşımı): kullanım sayısı × yakınlık ağırlığı.
 *   son 1 saat ×4 · son 1 gün ×2 · son 1 hafta ×1 · daha eski ×0.5 · hiç kullanılmamış 0
 */
export function frecency(entry, now) {
  if (!entry || !entry.count) return 0;
  const age = now - (entry.last ?? 0);
  const weight = age < HOUR ? 4 : age < DAY ? 2 : age < 7 * DAY ? 1 : 0.5;
  return entry.count * weight;
}

/** Önerilen uygulamalar: frecency'ye göre ilk `n`; açık olanlar, sabitlenenler ve gizlenenler tekrar etmez. */
export function suggestions(apps, usage, { exclude = [], hidden = [], now, n = 5 }) {
  const skip = new Set([...exclude, ...hidden]);
  return apps
    .filter((a) => !a.hidden && !skip.has(a.pkg) && frecency(usage[a.pkg], now) > 0)
    .sort((a, b) => frecency(usage[b.pkg], now) - frecency(usage[a.pkg], now) || a.name.localeCompare(b.name, 'tr'))
    .slice(0, n);
}

// Android'in kendi kategorileri (ApplicationInfo.category, API 26+; ACCESSIBILITY API 31+). Uygulamayı yayımlayan belirler;
// belirtmeyen uygulama UNDEFINED → "Diğer".
export const CATEGORIES = {
  social: 'Sosyal ve iletişim',
  productivity: 'Verimlilik',
  audio: 'Müzik ve ses',
  video: 'Video',
  image: 'Fotoğraf',
  news: 'Haberler',
  maps: 'Harita ve ulaşım',
  game: 'Oyunlar',
  accessibility: 'Erişilebilirlik',
  other: 'Diğer',
};
export const MIN_CATEGORY = 3; // Windows kuralı: 3'ten az uygulamalı kategori "Diğer"e düşer

/**
 * Kategori görünümü: [{ id, label, apps }] — kullanıcı düzeltmesi (`overrides`) Android kategorisinin önüne geçer.
 * Grup içinde en çok kullanılan başa (Windows), eşitlikte ad. Gruplar büyükten küçüğe; "Diğer" hep sonda.
 */
export function categorize(apps, { overrides = {}, usage = {}, now }) {
  const groups = new Map();
  for (const app of apps) {
    if (app.hidden) continue;
    const id = overrides[app.pkg] ?? app.category ?? 'other';
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(app);
  }
  const other = groups.get('other') ?? [];
  groups.delete('other');
  for (const [id, list] of [...groups]) {
    if (list.length < MIN_CATEGORY) {
      other.push(...list);
      groups.delete(id);
    }
  }
  const byUse = (a, b) => frecency(usage[b.pkg], now) - frecency(usage[a.pkg], now) || a.name.localeCompare(b.name, 'tr');
  const result = [...groups].map(([id, list]) => ({ id, label: CATEGORIES[id] ?? id, apps: list.sort(byUse) })).sort((a, b) => b.apps.length - a.apps.length);
  if (other.length) result.push({ id: 'other', label: CATEGORIES.other, apps: other.sort(byUse) });
  return result;
}

/** Türkçe alfabe (A–Z rayı): uygulaması olmayan harf soluk görünür, tıklanınca sıradaki dolu harfe gider. */
export const ALPHABET = [
  'A',
  'B',
  'C',
  'Ç',
  'D',
  'E',
  'F',
  'G',
  'Ğ',
  'H',
  'I',
  'İ',
  'J',
  'K',
  'L',
  'M',
  'N',
  'O',
  'Ö',
  'P',
  'R',
  'S',
  'Ş',
  'T',
  'U',
  'Ü',
  'V',
  'Y',
  'Z',
  '#',
];

export const letterOf = (name) => {
  const ch = String(name).charAt(0).toLocaleUpperCase('tr');
  return ALPHABET.includes(ch) ? ch : /\p{L}/u.test(ch) ? ch : '#';
};

/** Bir harfin gideceği yer: kendisi doluysa kendisi, değilse alfabede SONRAKİ ilk dolu harf (yoksa önceki). */
export function letterTarget(letter, present) {
  if (present.has(letter)) return letter;
  const i = ALPHABET.indexOf(letter);
  for (let j = i + 1; j < ALPHABET.length; j++) if (present.has(ALPHABET[j])) return ALPHABET[j];
  for (let j = i - 1; j >= 0; j--) if (present.has(ALPHABET[j])) return ALPHABET[j];
  return null;
}

/**
 * Baş harf eşleşmesi (Raycast tarzı): sorgu, ARDIŞIK kelimelerin başlarından alınmış parçalara bölünebiliyor mu?
 *   "hm" → [h]esap [m]akinesi · "ytm" → [yt] [m]usic · "wb" → [w]hatsApp [b]usiness
 * Döner: eşleşen aralıklar [[başlangıç, uzunluk], …] ya da null. `name` ve `q` önceden katlanmış (fold) olmalı.
 */
export function acronymRanges(name, q) {
  const words = [];
  const re = /[^\s\-.]+/g;
  let m;
  while ((m = re.exec(name))) words.push({ at: m.index, text: m[0] });
  if (words.length < 2 || !q) return null;
  const walk = (wi, qi) => {
    if (qi === q.length) return [];
    if (wi >= words.length) return null;
    const w = words[wi].text;
    // Bu kelimeden en uzun ön ekten başlayarak dene (yt|m önce, y|tm sonra).
    for (let len = Math.min(w.length, q.length - qi); len >= 1; len--) {
      if (w.slice(0, len) !== q.slice(qi, qi + len)) continue;
      const rest = walk(wi + 1, qi + len);
      if (rest) return [[words[wi].at, len], ...rest];
    }
    return null;
  };
  const ranges = walk(0, 0);
  // En az iki kelimeye dokunmalı (tek kelime ön eki zaten "adın başı" kuralıdır).
  return ranges && ranges.length >= 2 ? ranges : null;
}
