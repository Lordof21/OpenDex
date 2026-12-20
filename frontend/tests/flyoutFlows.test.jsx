// The tray panel's journeys (FLYOUT_TASARIM.md §5): a row changes the right thing in the right window, every sub-screen has a
// way back, Escape peels one layer at a time.
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/tauriShell.js', () => ({
  isFlyoutWebview: () => false,
  invokeShell: vi.fn().mockResolvedValue(false),
  emitShell: vi.fn().mockResolvedValue(true),
  listenShell: vi.fn(() => () => {}),
}));
vi.mock('../src/lib/apiToken.js', async (orig) => ({ ...(await orig()), ensureApiToken: vi.fn().mockResolvedValue('t') }));
vi.mock('../src/events/eventStream.js', async (orig) => ({ ...(await orig()), connectEventStream: vi.fn() }));
vi.mock('../src/lib/api.js', async (orig) => ({ ...(await orig()), api: { get: vi.fn(async (path) => (path === '/api/device/footprint' ? { connected: true, read: true, items: [], managed: 0, active: 0 } : [])), post: vi.fn().mockResolvedValue({ ok: true }), put: vi.fn().mockResolvedValue({}), patch: vi.fn().mockResolvedValue({}), delete: vi.fn().mockResolvedValue({}) } }));

import FlyoutApp from '../src/flyout/FlyoutApp.jsx';
import { ThemeProvider } from '../src/state/ThemeContext.jsx';
import { useFlyoutStore } from '../src/flyout/flyoutStore.js';
import { continueItems } from '../src/flyout/flyoutModel.js';
import { MIRRORED_ACTIONS } from '../src/flyout/protocol.js';
import { placeDropdown } from '../src/ui/menuPosition.js';
import { emitShell } from '../src/lib/tauriShell.js';
import { api } from '../src/lib/api.js';
import { useWindowStore } from '../src/window/windowStore.js';
import { useSystemStore } from '../src/state/systemStore.js';

const WIN = { id: 'w1', package: 'com.example.music', title: 'Music', focused: true, zIndex: 3, canvasW: 1280, canvasH: 800 };
const commands = () => emitShell.mock.calls.map(([, command]) => command).filter(Boolean);
const stored = (name) => commands().filter((c) => c.type === 'store' && c.name === name).map((c) => c.args);
const press = async (element) => { await act(async () => { fireEvent.click(element); }); };
const windowTab = () => press(screen.getByRole('tab', { name: /Pencere/ }));
const pane = () => within(document.querySelector('#fly-pane-window'));
const openSection = (id) => press(document.querySelector(`[data-section="${id}"]`));
const FIXED_DPI = { ...WIN, dpiPolicy: { mode: 'custom', dpi: 200 } };

const original = useWindowStore.getState();

async function openPanel({ windows = [WIN], connectionState = 'connected' } = {}) {
  useSystemStore.setState({ connectionState, activeDevice: { model: 'POCO', transport: 'usb' }, batteryInfo: { level: 74, is_charging: false } });
  const view = render(<ThemeProvider><FlyoutApp /></ThemeProvider>);
  // The panel's window store is a copy whose actions are forwarded (desktopMirror.js): windows arrive from the main window.
  await act(async () => { useWindowStore.setState({ windows }); });
  return view;
}

beforeEach(() => {
  useWindowStore.setState(original, true);
  useFlyoutStore.setState({ tab: 'phone', view: null, search: '', hiddenAt: 0, section: 'density' });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('window tab', () => {
  it('a resolution strategy reaches that window in the main window (it was written to the panel’s copy before)', async () => {
    expect(MIRRORED_ACTIONS).toContain('setWindowOverride');
    await openPanel();
    await windowTab();
    await openSection('resolution');
    await press(pane().getByRole('button', { name: /1080p/ }));
    expect(stored('setWindowOverride').map((args) => args.slice(0, 3))).toEqual([['w1', 'resolution_mode', '1080p']]);
  });

  it('a density preset (dynamic DP is off) is a draft; Apply sends it to that window', async () => {
    await openPanel({ windows: [FIXED_DPI] });
    await windowTab();
    await press(pane().getByRole('button', { name: /220 DPI/ }));
    expect(stored('setWindowDpiPolicy')).toEqual([]);
    await press(pane().getByRole('button', { name: 'Uygula' }));
    expect(stored('setWindowDpiPolicy')).toEqual([['w1', { mode: 'custom', dpi: 220 }]]);
  });

  it('the slider (dynamic DP off) settles a draft when it is let go; Apply asks once', async () => {
    await openPanel({ windows: [FIXED_DPI] });
    await windowTab();
    const slider = pane().getByRole('slider', { name: /Özel DPI/ });
    await act(async () => { fireEvent.change(slider, { target: { value: '240' } }); });
    await act(async () => { fireEvent.change(slider, { target: { value: '260' } }); });
    expect(stored('setWindowDpiPolicy')).toEqual([]);
    await act(async () => { fireEvent.pointerUp(slider); });
    expect(stored('setWindowDpiPolicy')).toEqual([]);                                  // let go: a draft, not yet sent
    await press(pane().getByRole('button', { name: 'Uygula' }));
    expect(stored('setWindowDpiPolicy')).toEqual([['w1', { mode: 'custom', dpi: 260 }]]);
  });

  it('one section is open at a time, and only the density way in force has its controls', async () => {
    await openPanel();
    await windowTab();
    expect(pane().queryByRole('slider', { name: /Özel DPI/ })).toBeNull();        // automatic: no slider
    expect(pane().queryByRole('button', { name: /1080p/ })).toBeNull();
    // Pressing another way puts it in force at once, at the DPI shown now: no "Apply", and the picture does not jump.
    const shownDpi = Number(pane().getByLabelText(/^Etkin DPI: \d+ DPI$/).getAttribute('aria-label').match(/(\d+) DPI$/)[1]);
    await press(pane().getByRole('button', { name: 'Elle' }));
    expect(pane().getByRole('slider', { name: /Özel DPI/ })).toBeTruthy();
    expect(pane().queryByRole('button', { name: 'Uygula' })).toBeNull();
    expect(stored('setWindowDpiPolicy')).toEqual([['w1', { mode: 'custom', dpi: shownDpi }]]);
    await press(pane().getByRole('button', { name: /220 DPI/ }));
    expect(stored('setWindowDpiPolicy').at(-1)).toEqual(['w1', { mode: 'custom', dpi: 220 }]);
    // Area starts at the dp that draws that same picture; Automatic at its level nearest to it.
    await press(pane().getByRole('button', { name: 'Alan' }));
    expect(stored('setWindowDpiPolicy').at(-1)).toEqual(['w1', { mode: 'target', dp: expect.any(Number) }]);
    await press(pane().getByRole('button', { name: 'Otomatik' }));
    expect(stored('setWindowDpiPolicy').at(-1)).toEqual(['w1', { mode: 'auto', density: expect.stringMatching(/^(close|medium|wide)$/) }]);
    await openSection('resolution');
    expect(pane().getByRole('button', { name: /1080p/ })).toBeTruthy();
    expect(pane().queryByRole('group', { name: 'Yoğunluk kipi' })).toBeNull();
  });

  it('a size of one’s own is made in the place of the fixed tiles', async () => {
    await openPanel();
    await windowTab();
    await openSection('resolution');
    await press(pane().getByRole('button', { name: 'Özel boyut' }));
    expect(pane().queryByRole('button', { name: /1080p/ })).toBeNull();
    await act(async () => {
      fireEvent.change(pane().getByRole('spinbutton', { name: 'W' }), { target: { value: '600' } });
      fireEvent.change(pane().getByRole('spinbutton', { name: 'H' }), { target: { value: '700' } });
    });
    await press(pane().getByRole('button', { name: /Ekle/ }));
    expect(stored('setWindowOverride').map((args) => args.slice(0, 3))).toEqual([['w1', 'resolution_mode', 'custom_600x700']]);
    await press(pane().getByRole('button', { name: 'Geri' }));
    expect(pane().getByRole('button', { name: /1080p/ })).toBeTruthy();
  });

  it('what the window’s Hub already offers is not repeated here', async () => {
    await openPanel();
    await windowTab();
    for (const gone of ['Görüntü Sığdırma', 'Başlık Çubuğu', 'Flex DP Kilidi', 'Telefona Aktarırken Ön-İniş']) expect(pane().queryByText(gone)).toBeNull();
    expect(pane().queryByRole('button', { name: 'Üstte tut' })).toBeNull();
  });

  it('where the window is, is chosen in one place; on the phone the volume is the phone’s and nothing tunes the picture', async () => {
    useSystemStore.setState({ volumeStreams: [{ id: 3, current: 10, max: 30 }] });
    await openPanel({ windows: [{ ...WIN, handoffToPhone: true }] });
    await press(screen.getByRole('tab', { name: /Pencere/ }));
    expect(screen.getByRole('slider', { name: 'Telefon sesi' })).toBeTruthy();
    expect(pane().queryByText('Yoğunluk')).toBeNull();
    expect(document.querySelector('[data-section="resolution"]')).toBeNull();
    await press(screen.getByRole('radio', { name: 'Bilgisayarda' }));
    expect(stored('reclaimWindow')).toEqual([['w1']]);
  });

  it('a second window is one press away and becomes the managed one', async () => {
    await openPanel({ windows: [WIN, { ...WIN, id: 'w2', title: 'Maps', focused: false }] });
    await press(screen.getByRole('tab', { name: /Pencere/ }));
    await press(within(screen.getByRole('group', { name: 'Pencere seç' })).getByRole('button', { name: 'Maps' }));
    expect(stored('focusWindow')).toEqual([['w2']]);
  });

});

describe('ways back', () => {
  it('the media screen has its round back button, and it returns', async () => {
    await openPanel();
    await act(async () => { useFlyoutStore.getState().setView('media'); });
    expect(screen.queryByRole('tablist', { name: 'OpenDeX hızlı panel' })).toBeNull();
    const back = screen.getByRole('button', { name: 'Geri' });
    expect(back.className).toContain('z-20');                 // it floats over the cover, above it
    await press(back);
    expect(useFlyoutStore.getState().view).toBeNull();
  });

  it('settings open without a window; phone settings return to them, then to the tabs', async () => {
    await openPanel({ windows: [] });
    await press(screen.getByRole('tab', { name: /Pencere/ }));
    await press(screen.getByRole('button', { name: /Tüm pencerelerin ayarları/ }));
    expect(useFlyoutStore.getState().view).toBe('settings');
    await act(async () => { useFlyoutStore.getState().setView('footprint'); });
    await act(async () => { fireEvent.keyDown(document.body, { key: 'Escape' }); });
    expect(useFlyoutStore.getState().view).toBe('settings');
    await act(async () => { fireEvent.keyDown(document.body, { key: 'Escape' }); });
    expect(useFlyoutStore.getState()).toMatchObject({ view: null, tab: 'window' });
  });

  it('settings open in place: one section at a time, a tile saves, no menus', async () => {
    await openPanel();
    await act(async () => { useFlyoutStore.getState().setView('settings'); });
    expect(screen.queryByRole('button', { name: '12 Mbps' })).toBeNull();
    await openSection('bitrate');
    expect(document.querySelector('[data-section="default-resolution"]').getAttribute('aria-expanded')).toBe('false');
    await press(screen.getByRole('button', { name: '12 Mbps' }));
    expect(api.put).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ video_bit_rate: 12_000_000 }));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('a short drop keeps the tabs, greyed out, instead of the connect page', async () => {
    await openPanel({ connectionState: 'reconnecting' });
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    expect(document.querySelector('[inert]')).not.toBeNull();
  });
});

describe('jump back in', () => {
  const apps = [
    { package: 'com.opendex.files', display_name: 'Dosyalar' },
    { package: 'a', display_name: 'Alfa' },
    { package: 'b', display_name: 'Beta' },
    { package: 'com.example.music', display_name: 'Music' },
  ];

  it('open windows first, then what was used; OpenDeX’s own tools do not pad the row', () => {
    const items = continueItems({ windows: [WIN], apps, usage: { b: { score: 5, lastUsed: Date.now(), at: Date.now() } }, limit: 5 });
    expect(items.map((item) => item.app.package)).toEqual(['com.example.music', 'b', 'a']);
    expect(items[0].window).toBe(WIN);
  });

  it('a tile of an open window brings that window forward', async () => {
    await openPanel();
    await press(screen.getByRole('button', { name: 'Music' }));
    expect(commands()).toContainEqual({ type: 'reveal', id: 'w1' });
  });
});

describe('a row’s menu', () => {
  const under = (top) => ({ getBoundingClientRect: () => ({ top, bottom: top + 32, left: 12, right: 364, width: 352 }) });
  const place = (top, height) => placeDropdown({ anchor: under(top), width: 236, height, vw: 376, vh: 560 });

  it('opens under its row and scrolls there rather than turning upward', () => {
    // 480 px of choices, 227 px of room below the row.
    expect(place(289, 480)).toMatchObject({ top: 325, maxHeight: 227 });
  });

  it('turns upward only when there is no useful room below, and never covers its row', () => {
    const up = place(449, 96);
    expect(up.top + 96).toBeLessThanOrEqual(449);
    expect(up.maxHeight).toBe(437);
  });

  it('a short list that fits below stays below, even near the bottom', () => {
    expect(place(449, 60).top).toBe(485);
  });
});
