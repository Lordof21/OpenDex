// @vitest-environment jsdom
// Duman testi: sahneyi gerçekten çizer, paneli açar, sekmeleri ve bütün hâlleri dolaşır. Amaç görsel doğrulama değil;
// çalışma anı hatası (undefined, yanlış prop, React uyarısı) kalmadığını göstermek.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFly } from '../flyout/store.js';
import { Stage } from './Stage.jsx';

beforeAll(() => {
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  Element.prototype.setPointerCapture ??= function setPointerCapture() {};
});

let errors;
beforeEach(() => {
  useFly.getState().reset();
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  errors.mockRestore();
});

const openPanel = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'OpenDeX — hızlı panel' }));
  return screen.findByRole('dialog', { name: 'OpenDeX hızlı panel' });
};

describe('hızlı panel', () => {
  it('açılır, üç sekmeyi gezer, arar, ayrıntıya girer', async () => {
    render(<Stage />);
    const panel = await openPanel();
    const tabs = within(panel).getAllByRole('tab');
    expect(tabs.map((t) => t.getAttribute('aria-label') ?? t.textContent)).toEqual(['Telefon', 'Uygulamalar', 'Pencere: Chrome']);
    // Panel Telefon ile açılır (ana sayfa).
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');

    // Arama: "wh" → WhatsApp önce
    fireEvent.click(tabs[1]);
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Uygulama ara' }), { target: { value: 'wh' } });
    const options = within(panel).getAllByRole('option');
    expect(options[0].textContent).toContain('WhatsApp');

    // Telefon sekmesi + Wi-Fi ayrıntısı + geri
    fireEvent.click(tabs[0]);
    fireEvent.click(within(panel).getByRole('button', { name: 'Wi-Fi ayrıntıları' }));
    expect(await within(panel).findByText('Kullanılabilir ağlar')).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Geri' }));
    expect(await within(panel).findByRole('navigation', { name: 'Kısayollar' })).toBeTruthy();

    // Pencere sekmesi: Chrome'u telefona aktar
    fireEvent.click(tabs[2]);
    fireEvent.click(within(panel).getByRole('radio', { name: 'Telefonda' }));
    await waitFor(() => expect(useFly.getState().windows.find((w) => w.pkg === 'com.android.chrome').location).toBe('phone'), { timeout: 2000 });

    expect(errors).not.toHaveBeenCalled();
  });

  it('bağlı değilken sekmeler gizlenir; görev çubuğundan en çok 3 bekleyen', async () => {
    render(<Stage />);
    act(() => useFly.getState().setConn('disconnected'));
    const panel = await openPanel();
    expect(within(panel).queryByRole('tablist')).toBeNull();
    expect(within(panel).getByText('Telefon bağlı değil')).toBeTruthy();

    for (const name of ['YouTube', 'WhatsApp', 'Chrome']) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name} — telefon uygulaması`) }));
    }
    expect(useFly.getState().pending).toHaveLength(3);
    expect(await within(panel).findByText('Bağlanınca açılacak')).toBeTruthy();

    act(() => useFly.getState().queueApp('com.instagram.android'));
    expect(useFly.getState().pending).toHaveLength(3);

    act(() => useFly.getState().setConn('connecting'));
    expect(await within(panel).findByText('Bağlanıyor…')).toBeTruthy();
    expect(errors).not.toHaveBeenCalled();
  });

  it('koptu, 5555, koyu tema, masaüstü modu ve çıkış hâlleri çizilir', async () => {
    render(<Stage />);
    const s = useFly.getState();
    act(() => {
      s.set5555(true);
      s.setTheme('dark');
      s.setBattery(9);
    });
    const panel = await openPanel();
    expect(within(panel).getByText('Kablosuz · 5555 açık')).toBeTruthy();
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    act(() => s.setConn('lost'));
    expect(await within(panel).findByText(/Bağlantı koptu — yeniden deneniyor/)).toBeTruthy();

    act(() => {
      s.setConn('connected');
      s.setMode('desktop');
    });
    expect(await screen.findByRole('region', { name: 'OpenDeX masaüstü' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Masaüstünü kapat/ }));
    expect(await screen.findByText('OpenDeX arka planda çalışıyor')).toBeTruthy();

    act(() => s.quitApp());
    expect(screen.queryByRole('button', { name: 'OpenDeX — hızlı panel' })).toBeNull();
    expect(errors).not.toHaveBeenCalled();
  });

  it('klavye: her açılış Telefon, yaz-ara, Ctrl+3, Esc kapatır', async () => {
    render(<Stage />);
    act(() => useFly.getState().setTab('window'));
    const panel = await openPanel();
    expect(useFly.getState().tab).toBe('phone');
    fireEvent.keyDown(panel, { key: '3', ctrlKey: true });
    expect(useFly.getState().tab).toBe('window');
    fireEvent.keyDown(within(panel).getAllByRole('tab')[2], { key: 'k' });
    expect(useFly.getState().tab).toBe('apps');
    expect(useFly.getState().search).toBe('k');
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(useFly.getState().search).toBe('');
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(useFly.getState().open).toBe(false);
    expect(errors).not.toHaveBeenCalled();
  });

  it('Pencere › Yoğunluk / Görüntü / Genel: Hızlı DeX ayarları uygulamaya yazılır ve durum satırına yansır', async () => {
    render(<Stage />);
    const panel = await openPanel();
    fireEvent.click(within(panel).getByRole('tab', { name: 'Pencere: Chrome' }));
    const chrome = () => useFly.getState().windows.find((w) => w.pkg === 'com.android.chrome');

    fireEvent.click(within(panel).getByRole('tab', { name: 'Yoğunluk' }));
    fireEvent.click(await within(panel).findByRole('radio', { name: /240 DPI/ }));
    expect(chrome().dpiPolicy).toEqual({ mode: 'custom', dpi: 240 });
    fireEvent.click(within(panel).getByRole('radio', { name: /720 dp/ }));
    expect(chrome().dpiPolicy).toEqual({ mode: 'target', dp: 720 });
    fireEvent.keyDown(within(panel).getByRole('slider', { name: 'Mantıksal alan (Target DP)' }), { key: 'ArrowRight' });
    expect(chrome().dpiPolicy).toEqual({ mode: 'target', dp: 730 });

    fireEvent.click(within(panel).getByRole('tab', { name: 'Görüntü' }));
    fireEvent.click(await within(panel).findByRole('radio', { name: /2K Masaüstü/ }));
    expect(chrome().overrides.resolution_mode).toBe('2k');
    expect(within(panel).getByText('Bilgisayarda · 2560×1440 · 316 DPI · 60 FPS')).toBeTruthy();

    fireEvent.click(within(panel).getByRole('tab', { name: 'Genel' }));
    fireEvent.click(await within(panel).findByRole('radio', { name: /30 FPS/ }));
    expect(useFly.getState().settings.fps).toBe('30');
    // Bölüm rayı: Genel'in 14 alt bölümü çapa, her biri ad + grup + canlı değer taşır.
    const anchors = [...panel.querySelector('#fly-pane-window').querySelectorAll('[data-rail-anchor]')];
    expect(anchors).toHaveLength(14);
    expect(anchors.find((el) => el.dataset.railLabel === 'Maksimum FPS').dataset.railValue).toBe('30 FPS');
    expect(new Set(anchors.map((el) => el.dataset.railGroup))).toEqual(new Set(['Genel', 'Akış', 'Sistem']));
    expect(errors).not.toHaveBeenCalled();
  });

  it('ses balonu kaydırma alanının dışına, panelin kök katmanına çizilir (kırpılmaz)', async () => {
    render(<Stage />);
    const panel = await openPanel();
    fireEvent.focus(within(panel).getByRole('button', { name: 'Ses' }));
    const slider = await within(panel).findByRole('slider', { name: 'Telefon medya sesi' });
    expect(slider.closest('[role="tabpanel"]')).toBeNull();
    expect(panel.contains(slider)).toBe(true);
    expect(errors).not.toHaveBeenCalled();
  });

  it('alt şerit yok; DeX geçişi başlıkta: düğme ve Ctrl+D masaüstünü açar/kapatır, bağlı değilken gizli', async () => {
    render(<Stage />);
    let panel = await openPanel();
    expect(within(panel).queryByText('Pencere modu')).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: "DeX'e geç" }));
    expect(useFly.getState().mode).toBe('desktop');
    panel = await openPanel();
    expect(within(panel).getByRole('button', { name: "DeX'ten çık" })).toBeTruthy();
    fireEvent.keyDown(panel, { key: 'd', ctrlKey: true });
    expect(useFly.getState().mode).toBe('window');
    act(() => useFly.getState().setConn('disconnected'));
    expect(within(panel).queryByRole('button', { name: /DeX/ })).toBeNull();
    expect(errors).not.toHaveBeenCalled();
  });

  it('medya: kart → Medya görünümü (DeX Medya Merkezi eşdeğeri): sahneye al, K, tümünü duraklat, ses yolu', async () => {
    render(<Stage />);
    const panel = await openPanel();
    const media = () => useFly.getState().media;

    // Kart (DeX görev çubuğu kartı): sahnedeki oturum + kapağın köşesinde oturum sayısı → Medya merkezi
    expect(within(panel).getByText('Yağmur Sonrası')).toBeTruthy();
    expect(within(panel).getByTitle('3 aktif medya oturumu')).toBeTruthy();
    fireEvent.click(within(panel).getAllByRole('button', { name: /Medya merkezini aç/ })[0]);
    expect(await within(panel).findByRole('region', { name: 'Medya merkezi' })).toBeTruthy();
    expect(await within(panel).findByRole('list', { name: 'Diğer akışlar' })).toBeTruthy();

    // Diğer akışı sahneye al
    fireEvent.click(within(panel).getByRole('button', { name: /Haftanın teknoloji özeti.*Ana oynatıcıya taşı/ }));
    expect(media().activeId).toBe('yt');

    // K = oynat (sahnedeki), artık iki şey çalıyor → "Tümünü duraklat"
    fireEvent.keyDown(within(panel).getByRole('group', { name: 'Oynatma denetimi' }), { key: 'k' });
    expect(media().sessions.find((m) => m.id === 'yt').playing).toBe(true);
    fireEvent.click(await within(panel).findByRole('button', { name: /Tümünü duraklat/ }));
    expect(media().sessions.every((m) => !m.playing)).toBe(true);

    // Ses yolu: tık = Telefon ⇄ Bilgisayar
    fireEvent.click(within(panel).getByRole('button', { name: /Ses telefonda. Bilgisayarda yap/ }));
    expect(media().sessions.find((m) => m.id === 'yt').route).toBe('pc');

    // Esc → Telefon sekmesine geri
    fireEvent.keyDown(within(panel).getByRole('region', { name: 'Medya merkezi' }), { key: 'Escape' });
    expect(useFly.getState().phoneView).toBeNull();
    expect(errors).not.toHaveBeenCalled();
  });

  it('Uygulamalar: Önerilen (tekrarsız), Kategori/Izgara/Liste (hatırlanır), baş harf araması, simgeler ekran okuyucuya okunmaz', async () => {
    localStorage.removeItem('opendex-flyout-apps-view');
    act(() => useFly.getState().setAppsView('category'));
    render(<Stage />);
    const panel = await openPanel();
    fireEvent.click(within(panel).getByRole('tab', { name: 'Uygulamalar' }));
    const pane = panel.querySelector('#fly-pane-apps');

    // Önerilen: açık (Chrome, YT Music, WhatsApp) ve sabitlenmiş uygulamalar tekrar etmez
    const suggested = within(pane).getByRole('region', { name: /Önerilen/ }) ?? null;
    const names = within(suggested).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(n).not.toMatch(/^(Chrome|WhatsApp|YT Music|YouTube|Instagram),/);

    // Kategori görünümü: Android kategorileri + "Diğer" sonda
    const groups = within(pane).getAllByRole('group').map((g) => g.getAttribute('aria-label'));
    expect(groups).toContain('Sosyal ve iletişim');
    expect(groups.at(-1)).toBe('Diğer');

    // Liste görünümü: harf başlığı yok, satırlar; seçim hatırlanır
    fireEvent.click(within(pane).getByRole('radio', { name: 'Liste' }));
    expect(useFly.getState().appsView).toBe('list');
    expect(localStorage.getItem('opendex-flyout-apps-view')).toBe('list');
    const list = within(pane).getByRole('list', { name: /A'dan Z'ye/ });
    expect(within(list).getAllByRole('listitem')).toHaveLength(37);
    expect(pane.querySelectorAll('[data-letter-anchor]').length).toBeGreaterThan(10);

    // Erişilebilirlik: harf simgesi okunmaz ("N Netflix" değil)
    expect(within(list).getByRole('button', { name: 'Netflix: pencerede aç' })).toBeTruthy();
    expect(within(list).getByRole('button', { name: 'Chrome, pencerede açık: pencerede aç' })).toBeTruthy();

    // Baş harf araması
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Uygulama ara' }), { target: { value: 'hm' } });
    expect(within(panel).getAllByRole('option')[0].getAttribute('aria-label')).toBe('Hesap Makinesi');
    expect(errors).not.toHaveBeenCalled();
  });
});
