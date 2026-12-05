import { describe, expect, it } from 'vitest';
import { APPS } from '../mock/apps.js';
import {
  activeAnchorIndex,
  addPending,
  batteryTone,
  customSizeOf,
  effectiveDpi,
  smallestWidthDp,
  streamSize,
  TABS,
  windowStatus,
  fold,
  frequentApps,
  groupByLetter,
  headerSubline,
  initialTab,
  launchBatches,
  nextTarget,
  phoneNeedsAttention,
  resolveTarget,
  searchApps,
} from './model.js';

describe('fold', () => {
  it('Türkçe harfleri katlar ve uzunluğu korur', () => {
    expect(fold('Kişiler')).toBe('kisiler');
    expect(fold('İstanbul')).toBe('istanbul');
    expect(fold('ÇĞIÖŞÜ')).toBe('cgiosu');
    for (const word of ['Kişiler', 'İnce', 'Işık', 'Ğüzel']) expect(fold(word)).toHaveLength(word.length);
  });
});

describe('searchApps', () => {
  it('adın başıyla eşleşeni öne alır, eşitlikte sık kullanılan önce', () => {
    const names = searchApps(APPS, 'wh').map((r) => r.app.name);
    expect(names).toEqual(['WhatsApp', 'WhatsApp Business']);
  });
  it('kelime başı eşleşmesi içerik eşleşmesinden önce gelir', () => {
    const names = searchApps(APPS, 'mus').map((r) => r.app.name);
    expect(names[0]).toBe('YT Music');
  });
  it('aksansız yazınca da bulur ve eşleşme aralığı verir', () => {
    const [first] = searchApps(APPS, 'kisi');
    expect(first.app.name).toBe('Kişiler');
    expect(first.ranges).toEqual([[0, 4]]);
  });
  it('baş harflerle bulur: hm → Hesap Makinesi, ytm → YT Music', () => {
    expect(searchApps(APPS, 'hm')[0].app.name).toBe('Hesap Makinesi');
    expect(searchApps(APPS, 'ytm')[0].app.name).toBe('YT Music');
  });
  it('eşitlikte verilen frecency puanı belirler', () => {
    const names = searchApps(APPS, 'wh', { score: (a) => (a.name === 'WhatsApp Business' ? 99 : 1) }).map((r) => r.app.name);
    expect(names[0]).toBe('WhatsApp Business');
  });
  it('boş arama sonuç döndürmez, gizli uygulamalar çıkmaz', () => {
    expect(searchApps(APPS, '   ')).toEqual([]);
    expect(searchApps([{ name: 'Telefon ekranı', hidden: true }], 'tel')).toEqual([]);
  });
});

describe('groupByLetter', () => {
  it('Türkçe sırayla gruplar', () => {
    const letters = groupByLetter(APPS).map((g) => g.letter);
    expect(letters.indexOf('H')).toBeLessThan(letters.indexOf('I'));
    expect(letters.indexOf('K')).toBeLessThan(letters.indexOf('L'));
    expect(new Set(letters).size).toBe(letters.length);
  });
});

describe('frequentApps', () => {
  it('en çok kullanılan beşi verir', () => {
    expect(frequentApps(APPS).map((a) => a.name)).toEqual(['WhatsApp', 'Chrome', 'YouTube', 'Instagram', 'YT Music']);
  });
});

describe('initialTab (F3 revizyonu)', () => {
  it('panel her zaman Telefon ile açılır; sekme sırası Telefon · Uygulamalar · Pencere', () => {
    expect(initialTab()).toBe('phone');
    expect(initialTab({ viaShortcut: false })).toBe('phone');
    expect(TABS).toEqual(['phone', 'apps', 'window']);
  });
  it('kısayolla açılınca Uygulamalar', () => {
    expect(initialTab({ viaShortcut: true })).toBe('apps');
  });
});

describe('görüntü yoğunluğu', () => {
  const settings = { resolution: 'dynamic_fix', fps: '60' };
  const chrome = { orientation: 'landscape', overrides: {}, dpiPolicy: { mode: 'auto', density: 'medium' } };

  it('Oto: 1280×800 akışta ~206 DPI ve ~621 dp; Yakın daha büyük, Geniş daha küçük yazı', () => {
    expect(streamSize(chrome, settings)).toEqual({ w: 1280, h: 800 });
    expect(effectiveDpi(chrome, settings)).toBe(206);
    expect(smallestWidthDp(chrome, settings)).toBe(621);
    const close = effectiveDpi(chrome, settings, { mode: 'auto', density: 'close' });
    const wide = effectiveDpi(chrome, settings, { mode: 'auto', density: 'wide' });
    expect(close).toBeGreaterThan(206);
    expect(wide).toBeLessThan(206);
  });
  it('Özel DPI ve Target DP', () => {
    expect(effectiveDpi(chrome, settings, { mode: 'custom', dpi: 240 })).toBe(240);
    expect(smallestWidthDp(chrome, settings, { mode: 'target', dp: 720 })).toBeCloseTo(720, -1);
  });
  it('pencerenin kendi çözünürlüğü genel ayarı ezer; özel boyut okunur', () => {
    expect(streamSize({ ...chrome, overrides: { resolution_mode: '2k' } }, settings)).toEqual({ w: 2560, h: 1440 });
    expect(streamSize({ ...chrome, overrides: { resolution_mode: 'custom_1200x900' } }, settings)).toEqual({ w: 1200, h: 900 });
    expect(customSizeOf('1080p')).toBeNull();
  });
  it('durum satırı canlı değerleri taşır', () => {
    expect(windowStatus({ ...chrome, location: 'pc' }, settings)).toBe('Bilgisayarda · 1280×800 · 206 DPI · 60 FPS');
  });
});

describe('bekleyenler (K14)', () => {
  it('en çok 3 uygulama bekler, aynısı iki kez eklenmez', () => {
    let state = { pending: [] };
    for (const pkg of ['a', 'b', 'a', 'c']) state = addPending(state.pending, pkg);
    expect(state.pending).toEqual(['a', 'b', 'c']);
    const full = addPending(state.pending, 'd');
    expect(full.result).toBe('full');
    expect(full.pending).toBe(state.pending);
  });
  it('aynı anda en çok 2 başlatılır', () => {
    expect(launchBatches(['a', 'b', 'c'])).toEqual([['a', 'b'], ['c']]);
    expect(launchBatches([])).toEqual([]);
  });
});

describe('nextTarget', () => {
  const open = [
    { id: 'w1', location: 'pc' },
    { id: 'w2', location: 'phone' },
    { id: 'w3', location: 'pc' },
  ];
  it('en son odaklanan PC penceresine geçer', () => {
    expect(nextTarget(open, 'w3', ['w1', 'w2', 'w3'])).toBe('w1');
  });
  it('PC penceresi kalmadıysa ilk açık uygulamaya, hiç yoksa null', () => {
    expect(nextTarget([{ id: 'w2', location: 'phone' }, { id: 'w9', location: 'pc' }], 'w9', ['w9'])).toBe('w2');
    expect(nextTarget([{ id: 'w1', location: 'pc' }], 'w1', ['w1'])).toBeNull();
  });
});

describe('activeAnchorIndex (bölüm rayı)', () => {
  it('çizgiyi geçmiş son çapa etkin; en altta son çapa; hiç çapa yoksa -1', () => {
    expect(activeAnchorIndex([90, 300, 700], 88, false)).toBe(0);
    expect(activeAnchorIndex([-400, -20, 60, 500], 88, false)).toBe(2);
    expect(activeAnchorIndex([-400, -20, 60, 500], 88, true)).toBe(3);
    expect(activeAnchorIndex([], 88, false)).toBe(-1);
  });
});

describe('resolveTarget', () => {
  const open = [
    { id: 'p', location: 'phone' },
    { id: 'c', location: 'pc' },
  ];
  it('odaktakini, yoksa PC penceresini, o da yoksa ilkini seçer', () => {
    expect(resolveTarget(open, 'p').id).toBe('p');
    expect(resolveTarget(open, 'yok').id).toBe('c');
    expect(resolveTarget([{ id: 'p', location: 'phone' }], null).id).toBe('p');
    expect(resolveTarget([], 'c')).toBeNull();
  });
});

describe('durum yardımcıları', () => {
  it('pil tonu', () => {
    expect([batteryTone(74), batteryTone(18), batteryTone(6)]).toEqual(['ok', 'warning', 'critical']);
  });
  it('Telefon sekmesi rozeti', () => {
    expect(phoneNeedsAttention({ battery: 74, tempC: 36, latencyMs: 4 })).toBe(false);
    expect(phoneNeedsAttention({ battery: 12, tempC: 36, latencyMs: 4 })).toBe(true);
    expect(phoneNeedsAttention({ battery: 74, tempC: 44, latencyMs: 4 })).toBe(true);
  });
  it('başlık alt satırı', () => {
    const device = { transport: 'usb', battery: 74 };
    expect(headerSubline({ device, conn: 'connected' }).text).toBe('USB · şifreli · %74');
    expect(headerSubline({ device, conn: 'connected', background: true }).text).toBe('USB · şifreli · %74 · beklemede');
    expect(headerSubline({ device, conn: 'connected', insecure5555: true })).toEqual({ tone: 'warning', text: 'Kablosuz · 5555 açık' });
  });
});
