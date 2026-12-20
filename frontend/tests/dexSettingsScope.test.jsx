// DeX ayar paneli (Ctrl+Alt+D), tepsi panelinin dilinde: üç sekme (Pencere · Genel · Sistem), odaktaki pencereye bağlı pencere
// sayfası, yerinde açılan bölümler, üstüne gelinen seçeneğin anlamı ve panelin kaldığı yerden açılması.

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
const pane = (id) => document.querySelector(`#dex-pane-${id}`);
const head = (id) => document.querySelector(`[data-section="${id}"]`);
const body = (id) => head(id).closest('section');
const open = (id) => {
  if (head(id).getAttribute('aria-expanded') !== 'true') fireEvent.click(head(id));
};
const tile = (id, name) => within(body(id)).getByRole('button', { name });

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

describe('DexSettings — sayfa yüksekliği', () => {
  it('sayfa alanı PAGE_PX: Sistem sayfası bir satırı açıkken tam sığar (beş satır varsayıldı; satır eklenirse yeniden hesaplanır)', async () => {
    const { PAGE_PX } = await import('../src/taskbar/DexSettings.jsx');
    const { systemRows, generalRows } = await import('../src/flyout/settingsRows.js');
    expect(systemRows({ live: {}, save: async () => true })).toHaveLength(5);
    const general = generalRows({ live: {}, save: async () => true, apply: () => {} });
    expect([general.switches.length, general.choices.length]).toEqual([4, 5]);
    // 20 + 2×44 (clipboard, appearance) + 5×44 + 76 + 4 + 64 + 8×6 + 12
    expect(PAGE_PX).toBe(20 + 2 * 44 + 5 * 44 + 76 + 4 + 64 + 8 * 6 + 12);
    renderPanel();
    expect(pane('system').parentElement.className).toContain(`basis-[${PAGE_PX}px]`);
  });
});

describe('DexSettings — sekmeler ve kapsam', () => {
  it('üç sekme; ayarlanabilir pencere odaktaysa Pencere açılır; sayfalar yan yana durur, klavyeyle de gezilir', () => {
    const { getAllByRole, getByRole } = renderPanel();
    const names = getAllByRole('tab').map((tab) => tab.textContent);
    expect(names).toEqual([expect.stringContaining('Pencere'), 'Genel', 'Sistem']);
    expect(getByRole('tab', { name: /Pencere/ })).toHaveAttribute('aria-selected', 'true');
    expect(pane('window')).not.toHaveAttribute('aria-hidden');
    expect(pane('system')).toHaveAttribute('aria-hidden', 'true');

    fireEvent.click(getByRole('tab', { name: 'Sistem' }));
    expect(pane('system')).not.toHaveAttribute('aria-hidden');
    expect(pane('window')).toHaveAttribute('aria-hidden', 'true');
    fireEvent.keyDown(getByRole('tablist'), { key: 'ArrowLeft' });
    expect(getByRole('tab', { name: 'Genel' })).toHaveAttribute('aria-selected', 'true');
  });

  it('odaklı pencere yokken Genel açılır; Pencere sayfası nedenini söyler', () => {
    setWindows([]);
    const { getByRole } = renderPanel();
    expect(getByRole('tab', { name: 'Genel' })).toHaveAttribute('aria-selected', 'true');
    expect(pane('window')).toHaveTextContent('Açık pencere yok');
    expect(head('density')).toBeNull();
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

  it('pencereye özel ayarlar Pencere sayfasında; genel varsayılanlar Genel ve Sistem sayfalarında', () => {
    renderPanel();
    const inPane = (id, sections) => sections.every((section) => pane(id).querySelector(`[data-section="${section}"]`));
    expect(inPane('window', ['density', 'resolution', 'win-fit', 'win-header', 'win-prelanding', 'win-lock'])).toBe(true);
    expect(inPane('general', ['default-resolution', 'default-fit', 'bitrate', 'fps', 'codec'])).toBe(true);
    expect(inPane('system', ['handoff', 'default-prelanding', 'close-action', 'app-closed', 'windowing'])).toBe(true);
    expect(pane('general').querySelector('[data-section="win-fit"]')).toBeNull();
    // Genel sayfaların kimin için olduğu tek satırda; uzun açıklaması üstüne gelince
    expect(pane('general').querySelector('[data-scope="global"]').getAttribute('data-tooltip')).toMatch(/Genele uy/);
  });

  it('Çalışma Alanı odaktayken yoğunluk uygulanmaz; nedenini söyler', () => {
    setWindows([ECO]);
    renderPanel();
    expect(pane('window')).toHaveTextContent('kendi ⚙ menüsünden');
    expect(head('density')).toBeNull();
  });

  it('ayna penceresinde başlık seçilemez (Gizli; nedeni üstüne gelince), çözünürlük ve DP kilidi yok', () => {
    setWindows([MIRROR]);
    const { getByText } = renderPanel();
    const header = getByText('Başlık Çubuğu').closest('section');
    expect(header).toHaveTextContent('Gizli');
    expect(header.querySelector('[data-tooltip]').getAttribute('data-tooltip')).toMatch(/başlık her zaman gizlidir/);
    expect(head('resolution')).toBeNull();
    expect(head('win-lock')).toBeNull();
    expect(head('win-prelanding')).toBeNull();
    expect(head('win-fit')).not.toBeNull();
  });

  it('dişli tüm OpenDeX ayarlarını açar ve paneli kapatır', () => {
    const onClose = vi.fn();
    const { getByRole } = renderPanel(onClose);
    fireEvent.click(getByRole('button', { name: 'Tüm OpenDeX Ayarlarını Aç' }));
    expect(openOpenDexSettings).toHaveBeenCalledWith(null);
    expect(onClose).toHaveBeenCalled();
  });

  it('panel kaldığı yerden açılır: son sekme ve o sayfada açık bölüm', () => {
    const first = renderPanel();
    fireEvent.click(first.getByRole('tab', { name: 'Sistem' }));
    open('close-action');
    first.unmount();

    const again = renderPanel();
    expect(again.getByRole('tab', { name: 'Sistem' })).toHaveAttribute('aria-selected', 'true');
    expect(head('close-action')).toHaveAttribute('aria-expanded', 'true');
    expect(head('handoff')).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('DexSettings — yoğunluk yalnız odaktaki pencereye', () => {
  it('Elle kipinde (Dinamik DP kapalı) hazır değer önce taslak olur; «Uygula» YALNIZ odaktaki pencereye yazar; odak değişince öteki pencereye', () => {
    setWindows([{ ...WIN_A, dpiPolicy: { mode: 'custom', dpi: 200 } }, { ...WIN_B, dpiPolicy: { mode: 'custom', dpi: 200 } }]);
    renderPanel();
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
    const spy = spyOn('setWindowDpiPolicy');
    const label = within(pane('window')).getByLabelText(/^Etkin DPI: \d+ DPI$/).getAttribute('aria-label');
    const shownDpi = Number(label.match(/(\d+) DPI$/)[1]);
    fireEvent.click(within(pane('window')).getByRole('button', { name: 'Elle' }));
    expect(spy).toHaveBeenCalledWith('wa', { mode: 'custom', dpi: shownDpi });
    expect(within(pane('window')).queryByRole('button', { name: 'Uygula' })).toBeNull();
    expect(pane('window')).not.toHaveTextContent('Önizleme');
  });

  it('Gerçek Çözünürlük kapalıysa yoğunluğun uygulanmadığı açıkça söylenir', async () => {
    const { getSettings } = await import('../src/settings/settingsApi.js');
    getSettings.mockResolvedValueOnce({ dynamic_resolution_enabled: false });
    renderPanel();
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
    await act(async () => {});
    open('resolution');
    fireEvent.click(tile('resolution', /^Dinamik‑Fix/));
    expect(spy).toHaveBeenCalledWith('wa', 'resolution_mode', 'dynamic_fix', { apply: true });
    expect(saveSettings).not.toHaveBeenCalledWith(expect.objectContaining({ resolution_mode: expect.anything() }));
    fireEvent.click(tile('resolution', /^Genele uy/));
    expect(spy).toHaveBeenLastCalledWith('wa', 'resolution_mode', null, { apply: true });
  });

  it('odak değişince seçili değer o pencerenin kendi değerine geçer', () => {
    setWindows([{ ...WIN_A, overrides: { resolution_mode: '1080p' } }, { ...WIN_B, overrides: {} }]);
    renderPanel();
    open('resolution');
    expect(tile('resolution', /^1080p/)).toHaveAttribute('aria-pressed', 'true');

    setWindows([{ ...WIN_A, focused: false, overrides: { resolution_mode: '1080p' } }, { ...WIN_B, focused: true, overrides: {} }]);
    expect(tile('resolution', /^1080p/)).toHaveAttribute('aria-pressed', 'false');
    expect(tile('resolution', /^Genele uy/)).toHaveAttribute('aria-pressed', 'true');
  });

  it('görüntü sığdırma pencerenin kendi kipine yazılır', () => {
    const spy = spyOn('setWindowFitMode', () => {});
    renderPanel();
    open('win-fit');
    fireEvent.click(tile('win-fit', /^1\.25× yakın/));
    expect(spy).toHaveBeenCalledWith('wa', 'zoom125');
  });

  it('başlık kipi odaktaki pencereye yazılır; "Genele uy" genel değeri söyler', () => {
    const spy = spyOn('setHeaderMode');
    renderPanel();
    open('win-header');
    expect(body('win-header')).toHaveTextContent('Genel: Sabit');   // header_hover_mode=false
    fireEvent.click(tile('win-header', /^Hover/));
    expect(spy).toHaveBeenCalledWith('wa', 'hover');
  });

  it('bir seçeneğin üstüne gelmek ne yapacağını söyler; ayrılınca seçili olanın anlamı geri gelir', () => {
    renderPanel();
    open('win-prelanding');
    const meaning = () => document.querySelector('[data-testid="win-prelanding-meaning"]');
    expect(meaning()).toHaveTextContent('Genel: Otomatik');
    const on = tile('win-prelanding', /^Açık/);
    fireEvent.pointerEnter(on);
    expect(meaning()).toHaveTextContent(PRELANDING_CHOICES.find((option) => option.value === 'on').hint);
    fireEvent.pointerLeave(on);
    expect(meaning()).toHaveTextContent('Genel: Otomatik');
  });

  it('DP kilidi pencereye üç durumlu yazılır (Genele uy / Kilitli / Serbest); seçili olana basmak bir şey yazmaz', () => {
    setWindows([{ ...WIN_A, overrides: { dp_lock_enabled: true } }, WIN_B]);
    const spy = spyOn('setWindowOverride');
    renderPanel();
    open('win-lock');
    fireEvent.click(tile('win-lock', /^Kilitli/));
    expect(spy).not.toHaveBeenCalled();
    fireEvent.click(tile('win-lock', /^Serbest/));
    expect(spy).toHaveBeenLastCalledWith('wa', 'dp_lock_enabled', false, expect.anything());
    fireEvent.click(tile('win-lock', /^Genele uy/));
    expect(spy).toHaveBeenLastCalledWith('wa', 'dp_lock_enabled', null, expect.anything());
  });
});

describe('DexSettings — genel sayfalar', () => {
  it('telefona aktarma kipi Sistem sayfasında tek global ayar olarak kaydedilir', async () => {
    const { saveSettings } = await import('../src/settings/settingsApi.js');
    saveSettings.mockClear();
    const { getByRole } = renderPanel();
    await act(async () => {});
    fireEvent.click(getByRole('tab', { name: 'Sistem' }));
    fireEvent.click(tile('handoff', /^Serbest pencere/));
    expect(saveSettings).toHaveBeenCalledWith({ phone_handoff_windowing: 'freeform' });
  });

  it('kayıtlı aktarma kipi açılışta seçili gelir', async () => {
    const { getSettings } = await import('../src/settings/settingsApi.js');
    getSettings.mockResolvedValueOnce({ dynamic_resolution_enabled: true, phone_handoff_windowing: 'freeform' });
    const { getByRole } = renderPanel();
    await act(async () => {});
    fireEvent.click(getByRole('tab', { name: 'Sistem' }));
    expect(tile('handoff', /^Serbest pencere/)).toHaveAttribute('aria-pressed', 'true');
    expect(tile('handoff', /^Tam ekran/)).toHaveAttribute('aria-pressed', 'false');
  });
});
