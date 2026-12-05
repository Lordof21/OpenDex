// Güncellemeler: saf mantık — sürüm notu çözücüsü (güvenlik dahil) ve ekranın söyleyeceği (başlık/ton/eylem/hata metni).
// Arka uç kodları (github.py) tek tek, ekran karşılığıyla sınanır: bir kod eklenip metni unutulursa burada kırılır.
import { describe, expect, it } from 'vitest';
import { noteSections, parseBlocks, parseInline } from '../src/updates/markdownLite.js';
import {
  ERROR_CODES, clockTime, errorCopy, formatBytes, formatDate, hasUpdateBadge, heroModel, installKindLabel, notesFor, releaseBadges, timeAgo,
} from '../src/updates/updatesModel.js';
import tr from '../src/locales/tr.json';

const NOW = Date.UTC(2026, 11, 4, 12, 0, 0);
const sec = (ms) => ms / 1000;

const release = (version, over = {}) => ({
  version, tag: `v${version}`, name: `OpenDeX ${version}`, published_at: '2026-11-15T11:46:50Z', prerelease: false, security: false,
  notes_md: '', html_url: `https://github.com/o/r/releases/tag/v${version}`, size: 48_316_416, ...over,
});
const snap = (over = {}) => ({
  current: '0.9.3', install: { kind: 'msi', location: 'C:\\Program Files\\OpenDeX' }, phase: 'idle', status: 'uptodate',
  latest: null, newer: [], current_release: release('0.9.3'), recent: [], skipped_version: null, latest_skipped: false,
  last_checked_at: sec(NOW - 5 * 60_000), last_ok_at: sec(NOW - 5 * 60_000), next_check_at: null, error: null, auto_check: true,
  channel: 'stable', policy_disabled: false, updated_from: null, dev_fake_current: false,
  releases_url: 'https://github.com/o/r/releases', ...over,
});
const available = (over = {}) => snap({ status: 'available', latest: release('0.9.4'), newer: [release('0.9.4')], ...over });

// ───────────────────────────────────────────────────────────────────────────────────────────── Markdown

describe('markdownLite: satır içi', () => {
  it('kalın, kod ve https köprüsü tanınır', () => {
    expect(parseInline('a **b** `c` [d](https://x.io/y) e')).toEqual([
      { type: 'text', text: 'a ' }, { type: 'bold', text: 'b' }, { type: 'text', text: ' ' }, { type: 'code', text: 'c' },
      { type: 'text', text: ' ' }, { type: 'link', text: 'd', href: 'https://x.io/y' }, { type: 'text', text: ' e' },
    ]);
  });

  it('https dışı köprü (javascript:, http:, data:) köprü OLMAZ — yalnız görünen metin kalır', () => {
    for (const href of ['javascript:alert(1)', 'http://x.io', 'data:text/html,hi', 'file:///c:/x']) {
      const parts = parseInline(`[tıkla](${href})`);
      expect(parts).toEqual([{ type: 'text', text: 'tıkla' }]);
    }
  });

  it('adresinde parantez olan https köprüsü kesilmeden tek köprü olur', () => {
    expect(parseInline('[w](https://en.wikipedia.org/wiki/Foo_(bar)) sonra')).toEqual([
      { type: 'link', text: 'w', href: 'https://en.wikipedia.org/wiki/Foo_(bar)' }, { type: 'text', text: ' sonra' },
    ]);
  });

  it('ham HTML düz metin kalır (hiçbir etiket üretilmez)', () => {
    const parts = parseInline('<img src=x onerror=alert(1)> <script>alert(1)</script>');
    expect(parts.every((p) => p.type === 'text')).toBe(true);
    expect(parts.map((p) => p.text).join('')).toContain('<script>');
  });
});

describe('markdownLite: bloklar', () => {
  it('paragraf, madde işareti (devam satırıyla), kod bloğu, başlık', () => {
    const blocks = parseBlocks('# Başlık\n\nİlk satır\nikinci satır\n\n- bir\n- iki\n  devam\n\n```\nkod\nsatırı\n```\n');
    expect(blocks.map((b) => b.type)).toEqual(['h', 'p', 'ul', 'code']);
    expect(blocks[1].inline.map((p) => p.text).join('')).toBe('İlk satır ikinci satır');
    expect(blocks[2].items).toHaveLength(2);
    expect(blocks[2].items[1].map((p) => p.text).join('')).toContain('devam');
    expect(blocks[3].text).toBe('kod\nsatırı');
  });

  it('HTML yorumu (güvenlik işareti dahil) atılır, CRLF çalışır', () => {
    const blocks = parseBlocks('Düzeltme.\r\n<!-- opendex:security -->\r\n');
    expect(blocks).toHaveLength(1);
    expect(blocks[0].inline[0].text).toBe('Düzeltme.');
  });

  it('boş / null girdi çökmez', () => {
    expect(parseBlocks('')).toEqual([]);
    expect(parseBlocks(null)).toEqual([]);
  });
});

const GITHUB_BODY = [
  'Windows (x64): installer (.msi) or portable (.zip). Changes since v0.9.2:',
  '',
  '**New**',
  '- **No adb on the computer?** The start-up screen now says so.',
  '- **"Refresh" on the desktop** reloads the app list.',
  '',
  '**Fixed**',
  '- **Windows no longer close when the adb server restarts.**',
  '',
  '**Other**',
  '- New settings: `OPENDEX_ADB_PATH`.',
  '',
  'Licence texts and third-party notices are included in both packages.',
  '',
  'SHA-256 checksums:',
  '',
  '```',
  '1b12295c4365dbbb00994a1e592b81631a6c0c159c98d09c0b82d04121f1f757  OpenDeX_0.9.3_windows-x64_portable.zip',
  '```',
].join('\n');

describe('noteSections: gerçek bir GitHub sürüm notu', () => {
  const { sections, technical } = noteSections(GITHUB_BODY);

  it('New / Fixed / Other bölümlerine ayrılır, maddeler yerinde', () => {
    expect(sections.map((s) => s.title)).toEqual(['New', 'Fixed', 'Other']);
    expect(sections[0].blocks[0].items).toHaveLength(2);
    expect(sections[1].blocks[0].items).toHaveLength(1);
  });

  it('sağlama toplamı, lisans ve "Windows (x64)" satırı "teknik" bölüme gider', () => {
    const text = technical.map((b) => (b.type === 'code' ? b.text : b.inline.map((p) => p.text).join(''))).join('\n');
    expect(text).toContain('Windows (x64)');
    expect(text).toContain('Licence texts');
    expect(text).toContain('1b12295c');
    expect(JSON.stringify(sections)).not.toContain('1b12295c');
  });

  it('başlıksız serbest metin tek bölümde (başlık null) kalır', () => {
    const plain = noteSections('Sadece bir cümle.\n\n- madde');
    expect(plain.sections).toHaveLength(1);
    expect(plain.sections[0].title).toBeNull();
  });

  it('boş not → bölüm yok', () => {
    expect(noteSections('').sections).toEqual([]);
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────── biçimleme

describe('biçimleme', () => {
  it('boyut Windows gibi 1024 tabanlı', () => {
    expect(formatBytes(48_316_416)).toBe('46 MB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(0)).toBe('');
    expect(formatBytes(null)).toBe('');
  });

  it('tarih okunamazsa boş', () => {
    expect(formatDate('')).toBe('');
    expect(formatDate('çöp')).toBe('');
    expect(formatDate('2026-11-15T11:46:50Z')).toMatch(/2026/);
  });

  it('"ne kadar önce"', () => {
    expect(timeAgo(sec(NOW - 10_000), NOW)).toBe('az önce');
    expect(timeAgo(sec(NOW - 5 * 60_000), NOW)).toBe('5 dk önce');
    expect(timeAgo(sec(NOW - 3 * 3600_000), NOW)).toBe('3 sa önce');
    expect(timeAgo(sec(NOW - 2 * 86400_000), NOW)).toBe('2 gün önce');
    expect(timeAgo(null, NOW)).toBe('hiç');
  });

  it('saat HH:MM', () => {
    expect(clockTime(sec(new Date(2026, 0, 1, 9, 5).getTime()))).toBe('09:05');
    expect(clockTime(null)).toBe('');
  });

  it('kurulum biçimi kelimeyle', () => {
    expect(installKindLabel('msi')).toBe('yüklü (MSI)');
    expect(installKindLabel('portable')).toBe('taşınabilir');
    expect(installKindLabel('dev')).toBe('geliştirme');
    expect(installKindLabel('x')).toBe('');
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────── hata metinleri

describe('errorCopy: arka uçtaki her kod ekranda KENDİ sözüyle söylenir', () => {
  const BACKEND_CODES = ['offline', 'unreachable', 'timeout', 'tls', 'proxy_auth', 'rate_limited', 'server_error', 'not_found', 'bad_response', 'unexpected', 'disabled_by_policy'];

  it('model, arka ucun bütün kodlarını bilir', () => {
    expect([...ERROR_CODES].sort()).toEqual([...BACKEND_CODES].sort());
  });

  it.each(BACKEND_CODES)('%s: çevrilmiş başlık + ipucu, ham anahtar sızmaz', (code) => {
    const copy = errorCopy({ code, detail: 'ham' }, { nowMs: NOW });
    expect(copy.code).toBe(code);
    for (const text of [copy.title, copy.hint]) {
      expect(text).toBeTruthy();
      expect(text).not.toMatch(/^updates\./);
      expect(text).not.toMatch(/\{\{/);
    }
    expect(copy.detail).toBe('ham');
  });

  it('başlıklar birbirinden FARKLI (çevrimdışı ≠ GitHub çöktü ≠ çok sık denedin)', () => {
    const titles = BACKEND_CODES.map((code) => errorCopy({ code }, { nowMs: NOW }).title);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it('bilinmeyen kod "beklenmeyen" gibi söylenir; boş hata null', () => {
    expect(errorCopy({ code: 'yeni_bir_kod' }).code).toBe('unexpected');
    expect(errorCopy(null)).toBeNull();
  });

  it('hız sınırı: geri denenebileceği saati söyler; geçmiş/eksik zamanda "biraz sonra"', () => {
    const at = sec(new Date(2026, 11, 4, 14, 32).getTime());
    const nowMs = new Date(2026, 11, 4, 13, 0).getTime();
    expect(errorCopy({ code: 'rate_limited', retry_at: at }, { nowMs }).hint).toContain('14:32');
    expect(errorCopy({ code: 'rate_limited', retry_at: sec(nowMs - 1000) }, { nowMs }).hint).toContain('biraz sonra');
    expect(errorCopy({ code: 'rate_limited' }, { nowMs }).hint).toContain('biraz sonra');
  });

  it('yalnız çevrimdışı/ulaşılamıyor bağlantı gelince kendiliğinden yeniden denenir; politika kapalıysa yeniden deneme yok', () => {
    expect(errorCopy({ code: 'offline' }).autoRetry).toBe(true);
    expect(errorCopy({ code: 'unreachable' }).autoRetry).toBe(true);
    expect(errorCopy({ code: 'tls' }).autoRetry).toBe(false);
    expect(errorCopy({ code: 'rate_limited' }).autoRetry).toBe(false);
    expect(errorCopy({ code: 'disabled_by_policy' }).retryable).toBe(false);
    expect(errorCopy({ code: 'offline' }).retryable).toBe(true);
  });

  it('her hata metni anahtarı Türkçe sözlükte var', () => {
    for (const code of BACKEND_CODES) {
      const copy = errorCopy({ code }, { nowMs: NOW });
      expect(Object.values(tr)).toContain(copy.title);
    }
  });
});

// ───────────────────────────────────────────────────────────────────────────────────────────── ana kart

describe('heroModel', () => {
  const hero = (s, opts = {}) => heroModel(s, { nowMs: NOW, ...opts });

  it('anlık görüntü henüz yokken "yükleniyor" (boş değil)', () => {
    const h = hero(null);
    expect(h.id).toBe('loading');
    expect(h.checking).toBe(true);
  });

  it('hiç denetlenmemiş + denetim sürüyor → "denetleniyor"', () => {
    const h = hero(snap({ status: 'unknown', last_ok_at: null, last_checked_at: null, phase: 'checking' }));
    expect(h.id).toBe('checking');
    expect(h.actions).toEqual([]);
  });

  it('hiç denetlenmemiş + durgun → "henüz denetlenmedi" + Şimdi denetle', () => {
    const h = hero(snap({ status: 'unknown', last_ok_at: null, last_checked_at: null }));
    expect(h.id).toBe('unknown');
    expect(h.primary).toBe('check');
  });

  it('güncel: başarı tonu, sürüm + son denetim', () => {
    const h = hero(snap());
    expect(h).toMatchObject({ id: 'uptodate', tone: 'success', primary: 'check' });
    expect(h.title).toBe('OpenDeX güncel');
    expect(h.detail).toContain('0.9.3');
    expect(h.detail).toContain('5 dk önce');
    expect(h.detail).not.toContain('kapalı');
  });

  it('güncel + otomatik denetim kapalı → bunu söyler', () => {
    expect(hero(snap({ auto_check: false })).detail).toContain('otomatik denetim kapalı');
  });

  it('yeni sürüm: başlık, boyut, tarih, kurulu sürüm; birincil eylem sürüm sayfasını açmak', () => {
    const h = hero(available());
    expect(h).toMatchObject({ id: 'available', tone: 'primary', primary: 'open_download' });
    expect(h.title).toBe('OpenDeX 0.9.4 hazır');
    expect(h.detail).toContain('46 MB');
    expect(h.detail).toContain('0.9.3');
    expect(h.actions).toEqual(['open_download', 'skip', 'check']);
  });

  it('yeni sürüm boyut bilinmiyorsa boyutsuz cümle; tarih bilinmiyorsa tarihsiz', () => {
    expect(hero(available({ latest: release('0.9.4', { size: null }) })).detail).not.toContain('MB');
    expect(hero(available({ latest: release('0.9.4', { published_at: '' }) })).detail).toBe('Kurulu sürüm: 0.9.3');
  });

  it('güvenlik güncellemesi başlıkta söylenir', () => {
    expect(hero(available({ latest: release('0.9.4', { security: true }) })).title).toContain('güvenlik güncellemesi');
  });

  it('atlanan sürüm: sakin, "Atlamayı kaldır" birincil', () => {
    const h = hero(available({ latest_skipped: true, skipped_version: '0.9.4' }));
    expect(h).toMatchObject({ id: 'skipped', tone: 'neutral', primary: 'unskip' });
    expect(h.title).toBe('0.9.4 atlandı');
  });

  it('politika kapalı: eylem yok, nedeni söyler', () => {
    const h = hero(snap({ policy_disabled: true, status: 'unknown', last_ok_at: null }));
    expect(h).toMatchObject({ id: 'policy', actions: [] });
    expect(h.detail).toContain('OPENDEX_UPDATE_CHECK=0');
  });

  it('SON BİLİNEN YOKKEN hata: ana kart hatanın kendisi (çevrimdışı → uyarı, Tekrar dene)', () => {
    const h = hero(snap({ status: 'unknown', last_ok_at: null, error: { code: 'offline', detail: 'ad çözülemedi' } }));
    expect(h).toMatchObject({ id: 'error', tone: 'warning', primary: 'retry', banner: null });
    expect(h.title).toBe('İnternet bağlantısı yok');
    expect(h.actions).toEqual(['retry', 'open_release']);
  });

  it('SON BİLİNEN VARKEN hata: ana kart son bilinen sonuçta KALIR, hata üstte şerit olur', () => {
    const h = hero(available({ error: { code: 'offline', detail: 'x' } }));
    expect(h.id).toBe('available');
    expect(h.title).toBe('OpenDeX 0.9.4 hazır');
    expect(h.banner.code).toBe('offline');
    const g = hero(snap({ error: { code: 'timeout' } }));
    expect(g.id).toBe('uptodate');
    expect(g.banner.code).toBe('timeout');
  });

  it('tls/proxy gibi ciddi hatalar "tehlike" tonunda', () => {
    expect(hero(snap({ status: 'unknown', last_ok_at: null, error: { code: 'tls' } })).tone).toBe('danger');
    expect(hero(snap({ status: 'unknown', last_ok_at: null, error: { code: 'rate_limited' } })).tone).toBe('warning');
  });

  it('bu penceredeki denetim sürerken düğmeler "denetleniyor" durumunda', () => {
    expect(hero(snap(), { checking: true }).checking).toBe(true);
    expect(hero(snap({ phase: 'checking' })).checking).toBe(true);
    expect(hero(snap()).checking).toBe(false);
  });
});

describe('rozet ve notlar', () => {
  it('simge noktası: yeni sürüm var VE atlanmadı', () => {
    expect(hasUpdateBadge(available())).toBe(true);
    expect(hasUpdateBadge(available({ latest_skipped: true }))).toBe(false);
    expect(hasUpdateBadge(snap())).toBe(false);
    expect(hasUpdateBadge(null)).toBe(false);
    expect(hasUpdateBadge(snap({ status: 'unknown' }))).toBe(false);
  });

  it('notlar: yeni sürümler varsa onlar (en yeni üstte), yoksa kurulu sürümün notu', () => {
    const many = available({ newer: [release('0.9.5'), release('0.9.4')], latest: release('0.9.5') });
    expect(notesFor(many).releases.map((r) => r.version)).toEqual(['0.9.5', '0.9.4']);
    expect(notesFor(many).heading).toBe('Yenilikler');
    const current = notesFor(snap());
    expect(current.releases.map((r) => r.version)).toEqual(['0.9.3']);
    expect(current.heading).toBe('Bu sürümde neler var');
    expect(notesFor(snap({ current_release: null })).releases).toEqual([]);
    expect(notesFor(null).releases).toEqual([]);
  });

  it('sürüm rozetleri: güvenlik ve ön sürüm', () => {
    expect(releaseBadges(release('0.9.4', { security: true, prerelease: true })).map((b) => b.id)).toEqual(['security', 'prerelease']);
    expect(releaseBadges(release('0.9.4'))).toEqual([]);
  });
});
