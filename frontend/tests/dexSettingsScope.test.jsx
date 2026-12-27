// DeX ayar paneli (Ctrl+Alt+D): tek ana sayfa (pencere karosu · anahtarlar · Görüntü · Davranış), karonun büyüdüğü sayfalar, odaktaki
// pencereye bağlı pencere sayfası, üstüne gelinen seçeneğin anlamı ve panelin kaldığı yerden açılması.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn().mockResolvedValue(null), post: vi.fn().mockResolvedValue({}), put: vi.fn().mockResolvedValue({}) },
  wsUrl: (p) => `ws://test${p}`,
}));
vi.mock('../src/settings/settingsApi.js', () => ({
  getSettings: vi.fn().mockResolvedValue({ dynamic_resolution_enabled: true, header_hover_mode: false }),
  saveSettings: vi.fn().mockResolvedValue({}),
  subscribeSettings: vi.fn(() => () => {}),
}));
vi.mock('../src/settings/SettingsPanel.jsx', () => ({ openOpenDexSettings: vi.fn() }));

import { DexSettings, resetDexPanelMemory } from '../src/taskbar/DexSettings.jsx';
import { PRELANDING_CHOICES } from '../src/taskbar/dexOptions.js';
import { openOpenDexSettings } from '../src/settings/SettingsPanel.jsx';
import { ThemeProvider } from '../src/state/ThemeContext.jsx';
import { useWindowStore } from '../src/window/windowStore.js';

const WIN_A = { id: 'wa', package: 'com.app.a', title: 'Uygulama A', x: 0, y: 0, w: 900, h: 600, focused: true, minimized: false };
const WIN_B = { id: 'wb', package: 'com.app.b', title: 'Uygulama B', x: 50, y: 50, w: 900, h: 600, focused: false, minimized: false };
const MIRROR = { id: 'wm', package: 'com.opendex.screen_mirror', title: 'Telefon', x: 0, y: 0, w: 900, h: 600, focused: true, minimized: false };
const ECO = { id: 'eco', package: 'opendex.workspace', title: 'Çalışma Alanı', isEcoWorkspace: true, tasks: [], focused: true, minimized: false };

function renderPanel(onClose = () => {}) {
  return render(
    <ThemeProvider>
      <DexSettings onClose={onClose} />
    </ThemeProvider>,
  );
}

const setWindows = (windows) => act(() => useWindowStore.setState({ windows }));
const pane = (id) => document.querySelector(`[data-dex-page="${id}"]`);
const head = (id) => document.querySelector(`[data-section="${id}"]`);
const body = (id) => head(id).closest('section');
const tile = (id, name) => within(body(id)).getByRole('button', { name });
const choice = (id, name) => within(head(id)).getByRole('radio', { name });
/** Ana sayfadaki karoya basar: 'window' | 'picture' | 'behaviour' | 'footprint'. */
const go = (id) => {
  const spot = document.querySelector(`[data-morph="${id}"]`);
  fireEvent.click(spot.matches('button') ? spot : within(spot).getByRole('button', { name: /^Bu pencereyi ayarla/ }));
};

// Store eylemlerine yalnız bu testlerde casus konur; getSettings'in modül mock'u restoreAllMocks ile uygulamasını
// kaybedeceğinden casuslar tek tek geri alınır.
const spies = [];
const spyOn = (name, impl = async () => {}) => {
  const spy = vi.spyOn(useWindowStore.getState(), name).mockImplementation(impl);
  spies.push(spy);
  return spy;
};

beforeEach(() => {
  resetDexPanelMemory();
  useWindowStore.setState({ windows: [WIN_A, WIN_B] });
});
afterEach(() => {
  cleanup();
  spies.splice(0).forEach((spy) => spy.mockRestore());
});

describe('DexSettings — ana sayfa ve sayfalar', () => {
  it('ana sayfa iki adlı gruptur: üstte BU pencere, altta TÜM pencereler; özel olan genelin arasında durmaz', () => {
    renderPanel();
    const names = [...pane('home').querySelectorAll('h3')].map((h) => h.textContent);
    expect(names[0]).toBe('Bu pencere');
    expect(names[1]).toContain('Tüm pencereler');
    const order = [...pane('home').querySelectorAll('h3, [data-morph]')].map((el) => el.dataset.morph ?? 'grup');
    expect(order).toEqual(['grup', 'window', 'grup', 'picture', 'behaviour', 'footprint']);
    // Gerçek çözünürlük ve yazı boyutu kilidi hızlı panelde yok: Ayarlar'da dururlar.
    expect([...document.querySelectorAll('[data-switch]')].map((el) => el.dataset.switch)).toEqual(['screen-off']);
  });

  it('sekme yok: karoya basınca sayfası açılır, altındaki ana sayfa kapanır; Geri ve Esc ana sayfaya döner', () => {
    const { queryAllByRole, getByRole } = renderPanel();
    expect(queryAllByRole('tab')).toHaveLength(0);
    expect(pane('window')).toBeNull();
    go('behaviour');
    expect(pane('behaviour')).toBeVisible();
    expect(pane('home')).not.toBeVisible();
    expect(pane('home').closest('[inert]')).not.toBeNull();
    fireEvent.click(getByRole('button', { name: 'Geri' }));
    expect(pane('behaviour')).toBeNull();
    expect(pane('home')).toBeVisible();

    go('picture');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(pane('picture')).toBeNull();
    expect(pane('home')).toBeVisible();
  });

  it('karolar ne durumda olduğunu söyler', async () => {
    renderPanel();
    await act(async () => {});
    expect(document.querySelector('[data-morph="picture"]')).toHaveTextContent('60 FPS');
    expect(document.querySelector('[data-morph="behaviour"]')).toHaveTextContent('Tam ekran');
    expect(document.querySelector('[data-morph="window"]')).toHaveTextContent('Uygulama A');
  });

  it('açık pencere yokken nedenini söyler; ayarlanacak pencere yoktur', () => {
    setWindows([]);
    renderPanel();
    expect(pane('home')).toHaveTextContent('Açık pencere yok');
    expect(document.querySelector('[data-morph="window"]')).toBeNull();
    expect(head('density')).toBeNull();
  });

  it('sayfası açık pencere kapanırsa ana sayfaya dönülür', () => {
    renderPanel();
    go('window');
    expect(pane('window')).not.toBeNull();
    setWindows([]);
    expect(pane('window')).toBeNull();
    expect(pane('home')).toBeVisible();
  });

  it('pencere çipleri odaktaki pencerenin ADINI taşır; odak değişince anında geçer; başka çipe basmak onu odaklar', () => {
    const { getByRole } = renderPanel();
    const chips = () => document.querySelector('[data-scope="window"]');
    expect(chips()).toHaveTextContent('Uygulama A');
    expect(chips()).not.toHaveTextContent('Uygulama B');

    setWindows([{ ...WIN_A, focused: false }, { ...WIN_B, focused: true }]);
    expect(chips()).toHaveTextContent('Uygulama B');
    expect(chips()).not.toHaveTextContent('Uygulama A');

    const focus = spyOn('focusWindow', () => {});
    fireEvent.click(getByRole('button', { name: 'Uygulama A' }));
    expect(focus).toHaveBeenCalledWith('wa');
  });

  it('pencereye özel ayarlar pencerenin sayfasında; genel varsayılanlar Görüntü ve Davranış sayfalarında', () => {
    const { getByRole } = renderPanel();
    const inPane = (id, sections) => sections.every((section) => pane(id).querySelector(`[data-section="${section}"]`));
    const back = () => fireEvent.click(getByRole('button', { name: 'Geri' }));
    go('window');
    expect(inPane('window', ['density', 'resolution'])).toBe(true);
    // Sığdırma, başlık ve ön-iniş pencerenin Hub'ında; burada ikinci kez durmaz
    for (const id of ['win-fit', 'win-header', 'win-prelanding', 'win-lock']) expect(head(id)).toBeNull();
    back();
    go('picture');
    expect(inPane('picture', ['default-resolution', 'default-fit', 'bitrate', 'fps', 'codec'])).toBe(true);
    // Genel sayfaların kimin için olduğu başlıkta; uzun açıklaması üstüne gelince
    expect(pane('picture').querySelector('[data-scope="global"]').getAttribute('data-tooltip')).toMatch(/Genele uy/);
    back();
    go('behaviour');
    expect(inPane('behaviour', ['header', 'handoff', 'default-prelanding', 'close-action', 'app-closed', 'windowing'])).toBe(true);
  });

  it('Çalışma Alanı odaktayken yoğunluk uygulanmaz; nedenini söyler', () => {
    setWindows([ECO]);
    renderPanel();
    go('window');
    expect(pane('window')).toHaveTextContent('kendi ⚙ menüsünden');
    expect(head('density')).toBeNull();
  });

  it('ayna penceresinde çözünürlük seçilmez (telefonunki yazar)', () => {
    setWindows([MIRROR]);
    renderPanel();
    go('window');
    expect(within(body('resolution')).queryByRole('button')).toBeNull();
    expect(body('resolution')).toHaveTextContent('Telefon ekranı');
  });

  it('dişli tüm OpenDeX ayarlarını açar ve paneli kapatır', () => {
    const onClose = vi.fn();
    const { getByRole } = renderPanel(onClose);
    fireEvent.click(getByRole('button', { name: 'Tüm OpenDeX Ayarlarını Aç' }));
    expect(openOpenDexSettings).toHaveBeenCalledWith(null);
    expect(onClose).toHaveBeenCalled();
  });

  it('panel kaldığı sayfada açılır', () => {
    const first = renderPanel();
    go('behaviour');
    first.unmount();
    renderPanel();
    expect(pane('behaviour')).toBeVisible();
  });
});

describe('DexSettings — yoğunluk yalnız odaktaki pencereye', () => {
  it('Elle kipinde (Dinamik DP kapalı) hazır değer önce taslak olur; «Uygula» YALNIZ odaktaki pencereye yazar; odak değişince öteki pencereye', () => {
    setWindows([{ ...WIN_A, dpiPolicy: { mode: 'custom', dpi: 200 } }, { ...WIN_B, dpiPolicy: { mode: 'custom', dpi: 200 } }]);
    renderPanel();
    go('window');
    const spyA = spyOn('setWindowDpiPolicy');
    fireEvent.click(within(pane('window')).getByRole('button', { name: '240 DPI' }));
    expect(spyA).not.toHaveBeenCalled();                                              // off: a value is a draft until applied
    fireEvent.click(within(pane('window')).getByRole('button', { name: 'Uygula' }));
    expect(spyA).toHaveBeenCalledTimes(1);
    expect(spyA).toHaveBeenCalledWith('wa', { mode: 'custom', dpi: 240 });

    setWindows([{ ...WIN_A, focused: false, dpiPolicy: { mode: 'custom', dpi: 200 } }, { ...WIN_B, focused: true, dpiPolicy: { mode: 'custom', dpi: 200 } }]);
    const spyB = spyOn('setWindowDpiPolicy');
    fireEvent.click(within(pane('window')).getByRole('button', { name: '220 DPI' }));
    fireEvent.click(within(pane('window')).getByRole('button', { name: 'Uygula' }));
    expect(spyB).toHaveBeenLastCalledWith('wb', { mode: 'custom', dpi: 220 });
  });

  it('başka bir kipe basmak onu HEMEN uygular, o anki DPI ile (Uygula yok, resim zıplamaz)', () => {
    renderPanel();
    go('window');
    const spy = spyOn('setWindowDpiPolicy');
    const label = within(pane('window')).getByLabelText(/^Etkin DPI: \d+ DPI$/).getAttribute('aria-label');
    const shownDpi = Number(label.match(/(\d+) DPI$/)[1]);
    fireEvent.click(within(pane('window')).getByRole('radio', { name: 'Elle' }));
    expect(spy).toHaveBeenCalledWith('wa', { mode: 'custom', dpi: shownDpi });
    expect(within(pane('window')).queryByRole('button', { name: 'Uygula' })).toBeNull();
    expect(pane('window')).not.toHaveTextContent('Önizleme');
  });

  it('Gerçek Çözünürlük kapalıysa yoğunluğun uygulanmadığı açıkça söylenir', async () => {
    const { getSettings } = await import('../src/settings/settingsApi.js');
    getSettings.mockResolvedValueOnce({ dynamic_resolution_enabled: false });
    renderPanel();
    go('window');
    await act(async () => {});
    expect(pane('window')).toHaveTextContent('«Gerçek Çözünürlük» kapalı');
  });
});

describe('DexSettings — pencere başına seçimler', () => {
  it('çözünürlük seçimi YALNIZ odaktaki pencereye yazılır; genel ayar kaydedilmez', async () => {
    const { saveSettings } = await import('../src/settings/settingsApi.js');
    saveSettings.mockClear();
    const spy = spyOn('setWindowOverride');
    renderPanel();
    go('window');
    await act(async () => {});
    fireEvent.click(tile('resolution', /^Dinamik‑Fix/));
    expect(spy).toHaveBeenCalledWith('wa', 'resolution_mode', 'dynamic_fix', { apply: true });
    expect(saveSettings).not.toHaveBeenCalledWith(expect.objectContaining({ resolution_mode: expect.anything() }));
    fireEvent.click(tile('resolution', /^Genele uy/));
    expect(spy).toHaveBeenLastCalledWith('wa', 'resolution_mode', null, { apply: true });
  });

  it('odak değişince seçili değer o pencerenin kendi değerine geçer', () => {
    setWindows([{ ...WIN_A, overrides: { resolution_mode: '1080p' } }, { ...WIN_B, overrides: {} }]);
    renderPanel();
    go('window');
    expect(tile('resolution', /^1080p/)).toHaveAttribute('aria-pressed', 'true');

    setWindows([{ ...WIN_A, focused: false, overrides: { resolution_mode: '1080p' } }, { ...WIN_B, focused: true, overrides: {} }]);
    expect(tile('resolution', /^1080p/)).toHaveAttribute('aria-pressed', 'false');
    expect(tile('resolution', /^Genele uy/)).toHaveAttribute('aria-pressed', 'true');
  });

  it('bir seçeneğin üstüne gelmek ne yapacağını söyler; ayrılınca seçili olanın anlamı geri gelir', () => {
    renderPanel();
    go('behaviour');
    const meaning = () => document.querySelector('[data-testid="default-prelanding-meaning"]');
    const hint = (value) => PRELANDING_CHOICES.find((option) => option.value === value).hint;
    expect(meaning()).toHaveTextContent(hint('auto'));
    const on = choice('default-prelanding', /^Açık/);
    fireEvent.pointerEnter(on);
    expect(meaning()).toHaveTextContent(hint('on'));
    fireEvent.pointerLeave(on);
    expect(meaning()).toHaveTextContent(hint('auto'));
  });
});

describe('DexSettings — genel sayfalar', () => {
  it('başlık çubuğu iki açık seçenektir (anlamı belirsiz bir anahtar değil)', async () => {
    const { saveSettings } = await import('../src/settings/settingsApi.js');
    saveSettings.mockClear();
    renderPanel();
    await act(async () => {});
    go('behaviour');
    expect(choice('header', 'Hep görünür')).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(choice('header', 'Üstüne gelince'));
    expect(saveSettings).toHaveBeenCalledWith({ header_hover_mode: true });
  });

  it('telefona aktarma kipi Davranış sayfasında tek global ayar olarak kaydedilir', async () => {
    const { saveSettings } = await import('../src/settings/settingsApi.js');
    saveSettings.mockClear();
    renderPanel();
    await act(async () => {});
    go('behaviour');
    fireEvent.click(choice('handoff', /^Serbest pencere/));
    expect(saveSettings).toHaveBeenCalledWith({ phone_handoff_windowing: 'freeform' });
  });

  it('kayıtlı aktarma kipi açılışta seçili gelir', async () => {
    const { getSettings } = await import('../src/settings/settingsApi.js');
    getSettings.mockResolvedValueOnce({ dynamic_resolution_enabled: true, phone_handoff_windowing: 'freeform' });
    renderPanel();
    await act(async () => {});
    go('behaviour');
    expect(choice('handoff', /^Serbest pencere/)).toHaveAttribute('aria-checked', 'true');
    expect(choice('handoff', /^Tam ekran/)).toHaveAttribute('aria-checked', 'false');
  });
});
