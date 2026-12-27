// Güncellemeler uygulaması: ekran durumları, hata durumları (son bilinen korunur), ayarlar, bildirimler, pencere ve simge.
// OpenDeX yalnızca BİLGİLENDİRİR: hiçbir testte indirme/kurulum yok — en çok "sürüm sayfasını aç" var.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));
vi.mock('../src/lib/openExternal.js', () => ({ openExternal: vi.fn(() => Promise.resolve(true)) }));

import { api } from '../src/lib/api.js';
import { openExternal } from '../src/lib/openExternal.js';
import { resetLiveSettingsForTests } from '../src/settings/liveSettings.js';
import { useSystemStore } from '../src/state/systemStore.js';
import { useWindowStore } from '../src/window/windowStore.js';
import { useUpdatesStore } from '../src/updates/updatesStore.js';
import { isUpdatesWindow } from '../src/window/updatesWindow.js';
import { isFrontendOnlyWindow } from '../src/window/frontendOnly.js';
import UpdatesApp from '../src/updates/UpdatesApp.jsx';
import UpdateAvailableDialog from '../src/updates/UpdateAvailableDialog.jsx';
import AppIcon from '../src/ui/AppIcon.jsx';
import { AboutSection } from '../src/settings/sections/system.jsx';

const NOW = Date.now();
const release = (version, over = {}) => ({
  version, tag: `v${version}`, name: `OpenDeX ${version}`, published_at: '2026-11-15T11:46:50Z', prerelease: false, security: false,
  notes_md: '**New**\n- **Güzel şey** geldi\n\n**Fixed**\n- Bir hata gitti', html_url: `https://github.com/o/r/releases/tag/v${version}`,
  size: 48_316_416, ...over,
});
const snap = (over = {}) => ({
  current: '0.9.3', install: { kind: 'msi', location: 'C:\\Program Files\\OpenDeX' }, phase: 'idle', status: 'uptodate',
  latest: null, newer: [], current_release: release('0.9.3'), recent: [], skipped_version: null, latest_skipped: false,
  last_checked_at: (NOW - 60_000) / 1000, last_ok_at: (NOW - 60_000) / 1000, next_check_at: null, error: null, auto_check: true,
  channel: 'stable', policy_disabled: false, updated_from: null, dev_fake_current: false,
  releases_url: 'https://github.com/o/r/releases', ...over,
});
const available = (over = {}) => snap({ status: 'available', latest: release('0.9.4'), newer: [release('0.9.4')], ...over });

let server;            // what GET /api/updates answers
let afterCheck;        // what POST /api/updates/check answers
let settings;
let getFails;

function installApi() {
  api.get.mockImplementation((path) => {
    if (path === '/api/updates') return getFails ? Promise.reject(new Error('down')) : Promise.resolve(server);
    if (path === '/api/settings') return Promise.resolve(settings);
    return Promise.resolve(null);
  });
  api.post.mockImplementation((path, body) => {
    if (path === '/api/updates/check') { server = afterCheck ?? server; return Promise.resolve(server); }
    if (path === '/api/updates/skip') { server = { ...server, skipped_version: body.version, latest_skipped: true }; return Promise.resolve(server); }
    if (path === '/api/updates/unskip') { server = { ...server, skipped_version: null, latest_skipped: false }; return Promise.resolve(server); }
    if (path === '/api/updates/acknowledge') { server = { ...server, updated_from: null }; return Promise.resolve(server); }
    return Promise.resolve(null);
  });
  api.patch.mockImplementation((path, body) => { settings = { ...settings, ...body }; return Promise.resolve(settings); });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetLiveSettingsForTests();
  useUpdatesStore.setState({ snap: null, loaded: false, checking: false, unreachable: false, announced: null });
  useSystemStore.setState({ toasts: [] });
  useWindowStore.setState({ windows: [] });
  server = snap();
  afterCheck = null;
  getFails = false;
  settings = { update_check_enabled: true, update_channel: 'stable' };
  installApi();
});
afterEach(cleanup);

const heroTitle = async () => (await screen.findByTestId('updates-hero-title')).textContent;

describe('ekran durumları', () => {
  it('güncel: "OpenDeX güncel" + sürüm + son denetim', async () => {
    render(<UpdatesApp />);
    expect(await heroTitle()).toBe('OpenDeX güncel');
    expect(screen.getByTestId('updates-hero')).toHaveAttribute('data-state', 'uptodate');
    expect(screen.getByTestId('updates-hero-detail').textContent).toContain('0.9.3');
    expect(screen.getByTestId('updates-footer').textContent).toContain('Sürüm 0.9.3');
    expect(screen.getByTestId('updates-footer').textContent).toContain('yüklü (MSI)');
  });

  it('yeni sürüm: başlık, boyut ve "İndirme sayfasını aç" sürüm sayfasını AÇAR (indirme/kurulum yok)', async () => {
    server = available();
    render(<UpdatesApp />);
    expect(await heroTitle()).toBe('OpenDeX 0.9.4 hazır');
    expect(screen.getByTestId('updates-hero-detail').textContent).toContain('46 MB');
    fireEvent.click(screen.getByRole('button', { name: 'İndirme sayfasını aç' }));
    expect(openExternal).toHaveBeenCalledWith('https://github.com/o/r/releases/tag/v0.9.4');
    expect(api.post).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /kur\b|indir$/i })).toBeNull();
  });

  it('"Şimdi denetle": GitHub\'a sorar, sonuç ekrana yansır', async () => {
    afterCheck = available();
    render(<UpdatesApp />);
    await heroTitle();
    fireEvent.click(screen.getByRole('button', { name: 'Şimdi denetle' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/updates/check'));
    await waitFor(async () => expect(await heroTitle()).toBe('OpenDeX 0.9.4 hazır'));
  });

  it('birden çok sürüm atlanmışsa notlar birikimli, en yeni üstte', async () => {
    server = available({ newer: [release('0.9.5', { notes_md: '**New**\n- beş' }), release('0.9.4', { notes_md: '**New**\n- dört' })], latest: release('0.9.5') });
    render(<UpdatesApp />);
    await heroTitle();
    const articles = screen.getAllByTestId(/^release-/);
    expect(articles.map((a) => a.getAttribute('data-testid'))).toEqual(['release-0.9.5', 'release-0.9.4']);
  });

  it('atlanan sürüm: sakin kart + ayarlarda "Atlamayı kaldır"', async () => {
    server = available({ latest_skipped: true, skipped_version: '0.9.4' });
    render(<UpdatesApp />);
    expect(await heroTitle()).toBe('0.9.4 atlandı');
    expect(screen.getByTestId('updates-skipped').textContent).toContain('0.9.4');
    fireEvent.click(within(screen.getByTestId('updates-skipped')).getByRole('button', { name: 'Atlamayı kaldır' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/updates/unskip'));
  });

  it('"Bu sürümü atla" sürüm numarasını arka uca bildirir', async () => {
    server = available();
    render(<UpdatesApp />);
    await heroTitle();
    fireEvent.click(screen.getByRole('button', { name: 'Bu sürümü atla' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/updates/skip', { version: '0.9.4' }));
    await waitFor(async () => expect(await heroTitle()).toBe('0.9.4 atlandı'));
  });

  it('dev: sahte kurulu sürüm uyarısı', async () => {
    server = snap({ current: '0.9.0', dev_fake_current: true });
    render(<UpdatesApp />);
    await heroTitle();
    expect(screen.getByText(/Geliştirici modu/)).toBeInTheDocument();
  });
});

describe('hata durumları — son bilinen sonuç asla kaybolmaz', () => {
  it('hiç denetlenmemiş + çevrimdışı: ana kart hatanın kendisi', async () => {
    server = snap({ status: 'unknown', last_ok_at: null, last_checked_at: (NOW - 1000) / 1000, current_release: null, error: { code: 'offline', detail: 'ad çözülemedi', retry_at: null } });
    render(<UpdatesApp />);
    expect(await heroTitle()).toBe('İnternet bağlantısı yok');
    expect(screen.getByTestId('updates-hero')).toHaveAttribute('data-state', 'error');
    expect(screen.getByTestId('updates-hero-technical').textContent).toBe('ad çözülemedi');
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sürüm sayfasını aç' })).toBeInTheDocument();
  });

  it('daha önce denetlenmiş + çevrimdışı: ana kart SON BİLİNEN, üstte hata şeridi', async () => {
    server = available({ error: { code: 'offline', detail: 'x', retry_at: null } });
    render(<UpdatesApp />);
    expect(await heroTitle()).toBe('OpenDeX 0.9.4 hazır');
    const banner = screen.getByRole('alert');
    expect(banner.textContent).toContain('İnternet bağlantısı yok');
    expect(banner.textContent).toContain('son bilinen');
  });

  it('bağlantı geri gelince (online olayı) çevrimdışı hatası kendiliğinden yeniden denenir', async () => {
    server = snap({ status: 'unknown', last_ok_at: null, current_release: null, error: { code: 'offline', detail: '' } });
    afterCheck = snap();
    render(<UpdatesApp />);
    await heroTitle();
    act(() => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/updates/check'));
    await waitFor(async () => expect(await heroTitle()).toBe('OpenDeX güncel'));
  });

  it('TLS gibi hatalarda online olayı yeniden denemez', async () => {
    server = snap({ status: 'unknown', last_ok_at: null, current_release: null, error: { code: 'tls', detail: '' } });
    render(<UpdatesApp />);
    expect(await heroTitle()).toBe('Güvenli bağlantı kurulamadı');
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(api.post).not.toHaveBeenCalled();
  });

  it('hız sınırı: ne zaman tekrar denenebileceğini söyler', async () => {
    const at = new Date(); at.setHours(at.getHours() + 2, 32, 0, 0);
    server = snap({ status: 'unknown', last_ok_at: null, current_release: null, error: { code: 'rate_limited', detail: 'HTTP 403', retry_at: at.getTime() / 1000 } });
    render(<UpdatesApp />);
    expect(await heroTitle()).toBe('Çok sık denetlendi');
    expect(screen.getByTestId('updates-hero-detail').textContent).toContain(':32');
  });

  it('OpenDeX\'in KENDİ arka ucu yanıt vermezse bu GitHub hatasından ayrı söylenir', async () => {
    getFails = true;
    render(<UpdatesApp />);
    expect(await screen.findByText("OpenDeX'in arka ucuna ulaşılamıyor")).toBeInTheDocument();
    expect(screen.getByText(/GitHub ile ilgili değil/)).toBeInTheDocument();
  });

  it('politika kapalıysa: açıklama + anahtar kilitli, denetle düğmesi yok', async () => {
    server = snap({ policy_disabled: true, auto_check: false, status: 'unknown', last_ok_at: null, current_release: null });
    render(<UpdatesApp />);
    expect(await heroTitle()).toBe('Güncelleme denetimi kapalı');
    expect(within(screen.getByTestId('updates-auto')).getByRole('switch')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Şimdi denetle' })).toBeNull();
  });

  it('denetim sürerken düğme kilitli ve "Denetleniyor…" der', async () => {
    let release_;
    api.post.mockImplementationOnce(() => new Promise((resolve) => { release_ = resolve; }));
    render(<UpdatesApp />);
    await heroTitle();
    fireEvent.click(screen.getByRole('button', { name: 'Şimdi denetle' }));
    const busy = await screen.findByRole('button', { name: 'Denetleniyor…' });
    expect(busy).toBeDisabled();
    await act(async () => { release_(snap()); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Şimdi denetle' })).toBeEnabled());
  });
});

describe('ayarlar', () => {
  it('otomatik denetim anahtarı ayarı kaydeder', async () => {
    render(<UpdatesApp />);
    await heroTitle();
    const toggle = within(screen.getByTestId('updates-auto')).getByRole('switch');
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ update_check_enabled: false })));
  });

  it('ön sürüm anahtarı kanalı beta yapar', async () => {
    render(<UpdatesApp />);
    await heroTitle();
    fireEvent.click(within(screen.getByTestId('updates-beta')).getByRole('switch'));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ update_channel: 'beta' })));
  });

  it('açıklama, hiçbir şeyin indirilmediğini/kurulmadığını söyler', async () => {
    render(<UpdatesApp />);
    await heroTitle();
    expect(screen.getByTestId('updates-auto').textContent).toContain('Hiçbir şey indirilmez ya da kurulmaz');
  });
});

describe('sürüm notları güvenli çizilir', () => {
  it('HTML ve javascript: köprüsü çalışmaz; https köprü kullanıcının tarayıcısında açılır', async () => {
    server = available({
      latest: release('0.9.4', { notes_md: '**New**\n- <script>window.__pwned = 1</script> [kötü](javascript:alert(1)) [iyi](https://example.com/x)' }),
      newer: [release('0.9.4', { notes_md: '**New**\n- <script>window.__pwned = 1</script> [kötü](javascript:alert(1)) [iyi](https://example.com/x)' })],
    });
    const { container } = render(<UpdatesApp />);
    await heroTitle();
    expect(container.querySelector('script')).toBeNull();
    expect(window.__pwned).toBeUndefined();
    expect([...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['https://example.com/x']);
    fireEvent.click(screen.getByRole('link', { name: 'iyi' }));
    expect(openExternal).toHaveBeenCalledWith('https://example.com/x');
    expect(container.textContent).toContain('<script>');       // metin olarak görünür, çalışmaz
  });

  it('bölümler (New/Fixed) ve "teknik ayrıntılar" ayrı; sağlama toplamı notların içinde görünmez', async () => {
    server = available({
      newer: [release('0.9.4', { notes_md: '**New**\n- a\n\n**Fixed**\n- b\n\nSHA-256 checksums:\n\n```\n' + 'a'.repeat(64) + '  x.zip\n```' })],
    });
    render(<UpdatesApp />);
    await heroTitle();
    const article = screen.getByTestId('release-0.9.4');
    expect(within(article).getByText('New')).toBeInTheDocument();
    expect(within(article).getByText('Fixed')).toBeInTheDocument();
    expect(within(article).getByText('Teknik ayrıntılar')).toBeInTheDocument();
  });

  it('güvenlik güncellemesi ve ön sürüm rozetleri', async () => {
    server = available({ newer: [release('0.9.5-beta.1', { security: true, prerelease: true })], latest: release('0.9.5-beta.1', { security: true }), channel: 'beta' });
    render(<UpdatesApp />);
    await heroTitle();
    const article = screen.getByTestId('release-0.9.5-beta.1');
    expect(within(article).getByText('Güvenlik güncellemesi')).toBeInTheDocument();
    expect(within(article).getByText('Ön sürüm')).toBeInTheDocument();
  });
});

describe('"yeni sürüm hazır — tekrar hatırlatılsın mı?" penceresi', () => {
  const announce = async (over = {}, payload = { version: '0.9.4', security: false }) => {
    server = available(over);
    await act(async () => { await useUpdatesStore.getState().onAvailable(payload); });
  };

  it('hiçbir ilk açılış sorusu yok: bildirim yokken pencere görünmez', async () => {
    await act(async () => { await useUpdatesStore.getState().load(); });
    render(<UpdateAvailableDialog />);
    expect(screen.queryByTestId('update-dialog-title')).toBeNull();
  });

  it('update_available olayı: sürümü söyler, hiçbir şeyin indirilmediğini/kurulmadığını söyler ve hatırlatılsın mı diye sorar', async () => {
    await announce();
    render(<UpdateAvailableDialog />);
    expect(await screen.findByTestId('update-dialog-title')).toHaveTextContent('OpenDeX 0.9.4 hazır');
    expect(screen.getByText(/hiçbir şeyi kendiliğinden indirmez ya da kurmaz/)).toBeInTheDocument();
    expect(screen.getByText(/Tekrar hatırlatılsın mı\?/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hatırlat' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hatırlatma' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ayrıntılar' })).toBeInTheDocument();
  });

  it('güvenlik güncellemesi başlıkta söylenir', async () => {
    await announce({ latest: release('0.9.4', { security: true }) }, { version: '0.9.4', security: true });
    render(<UpdateAvailableDialog />);
    expect(await screen.findByTestId('update-dialog-title')).toHaveTextContent('güvenlik güncellemesi');
  });

  it('"Hatırlat": pencere kapanır, hiçbir şey kaydedilmez (bir sonraki açılışta yine sorulur)', async () => {
    await announce();
    render(<UpdateAvailableDialog />);
    fireEvent.click(await screen.findByRole('button', { name: 'Hatırlat' }));
    await waitFor(() => expect(screen.queryByTestId('update-dialog-title')).toBeNull());
    expect(api.post).not.toHaveBeenCalled();
    expect(useUpdatesStore.getState().announced).toBeNull();
  });

  it('Esc = "Hatırlat" (güvenli varsayılan); dış tıklama kapatmaz', async () => {
    await announce();
    const { container } = render(<UpdateAvailableDialog />);
    await screen.findByTestId('update-dialog-title');
    fireEvent.click(container.firstChild ?? document.body);
    expect(screen.getByTestId('update-dialog-title')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('update-dialog-title')).toBeNull());
    expect(api.post).not.toHaveBeenCalled();
  });

  it('"Hatırlatma": sürüm atlanır (arka uca bildirilir), pencere kapanır', async () => {
    await announce();
    render(<UpdateAvailableDialog />);
    fireEvent.click(await screen.findByRole('button', { name: 'Hatırlatma' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/updates/skip', { version: '0.9.4' }));
    await waitFor(() => expect(screen.queryByTestId('update-dialog-title')).toBeNull());
    expect(useUpdatesStore.getState().snap.latest_skipped).toBe(true);
  });

  it('"Ayrıntılar": Güncellemeler açılır, pencere kapanır, atlama kaydedilmez', async () => {
    await announce();
    render(<UpdateAvailableDialog />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ayrıntılar' }));
    await waitFor(() => expect(useWindowStore.getState().windows.some(isUpdatesWindow)).toBe(true));
    await waitFor(() => expect(screen.queryByTestId('update-dialog-title')).toBeNull());
    expect(api.post).not.toHaveBeenCalledWith('/api/updates/skip', expect.anything());
  });

  it('kullanıcı o sürümü atladıysa pencere açılmaz', async () => {
    await announce({ latest_skipped: true, skipped_version: '0.9.4' });
    expect(useUpdatesStore.getState().announced).toBeNull();
  });

  it('olaydaki sürüm artık en yeni değilse (arada daha yenisi çıktı/kayboldu) eski sürüm için sormaz', async () => {
    await announce({}, { version: '0.9.3' });
    expect(useUpdatesStore.getState().announced).toBeNull();
  });
});

describe('"güncellendi" bildirimi', () => {
  it('bir kez gösterilir ve arka uca bildirilir; dokununca Güncellemeler açılır', async () => {
    server = snap({ updated_from: '0.9.0' });
    await useUpdatesStore.getState().load();
    await useUpdatesStore.getState().announceUpdated();
    const toast = useSystemStore.getState().toasts[0];
    expect(toast.message).toBe('OpenDeX 0.9.0 → 0.9.3 sürümüne güncellendi ✓ — yenilikler için dokun');
    expect(api.post).toHaveBeenCalledWith('/api/updates/acknowledge');
    await act(async () => { toast.onClick(); await new Promise((r) => setTimeout(r, 30)); });
    expect(useWindowStore.getState().windows.some(isUpdatesWindow)).toBe(true);
    useSystemStore.setState({ toasts: [] });
    await useUpdatesStore.getState().announceUpdated();
    expect(useSystemStore.getState().toasts).toHaveLength(0);
  });
});

describe('pencere ve simge', () => {
  it('tek örnek: ikinci açış var olanı öne getirir; yalnız ön yüz penceresi', () => {
    const first = useWindowStore.getState().openUpdatesWindow();
    const second = useWindowStore.getState().openUpdatesWindow();
    expect(second).toBe(first);
    const wins = useWindowStore.getState().windows.filter(isUpdatesWindow);
    expect(wins).toHaveLength(1);
    expect(wins[0]).toMatchObject({ package: 'com.opendex.updates', title: 'Güncellemeler', resolutionLocked: true, wsUrl: null });
    expect(isFrontendOnlyWindow(wins[0])).toBe(true);
  });

  it('uygulama listesinden (paket adıyla) açılır', async () => {
    await useWindowStore.getState().openWindow({ package: 'com.opendex.updates', display_name: 'Güncellemeler' });
    expect(useWindowStore.getState().windows.filter(isUpdatesWindow)).toHaveLength(1);
  });

  it('simgede "yeni sürüm" noktası: yalnız yeni sürüm var ve atlanmadıysa', async () => {
    const { rerender } = render(<AppIcon pkg="com.opendex.updates" size={44} />);
    expect(screen.queryByTestId('updates-badge')).toBeNull();
    act(() => { useUpdatesStore.setState({ snap: available() }); });
    expect(screen.getByTestId('updates-badge')).toBeInTheDocument();
    act(() => { useUpdatesStore.setState({ snap: available({ latest_skipped: true }) }); });
    rerender(<AppIcon pkg="com.opendex.updates" size={44} />);
    expect(screen.queryByTestId('updates-badge')).toBeNull();
  });
});

describe('Ayarlar › Hakkında', () => {
  it('gerçek sürümü, kurulum biçimini ve durumu gösterir; Güncellemeler\'e kapı olur', async () => {
    server = available();
    render(<AboutSection />);
    await waitFor(() => expect(screen.getByTestId('about-version').textContent).toBe('v0.9.3'));
    expect(screen.getByText('Yeni sürüm: 0.9.4')).toBeInTheDocument();
    expect(screen.getByText('yüklü (MSI)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: "Güncellemeler'i aç" }));
    await waitFor(() => expect(useWindowStore.getState().windows.some(isUpdatesWindow)).toBe(true));
  });
});
