// The settings say which video codecs the connected phone encodes and which this computer decodes: in full on the settings page, in one
// line in the quick settings. A codec the phone cannot encode cannot be chosen; while the phone has not said, nothing is blocked.

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

let report = null;
vi.mock('../src/lib/api.js', async (original) => ({
  ...(await original()),
  api: { get: vi.fn(async (path) => (path === '/api/system/codecs' ? report : null)), post: vi.fn(async () => ({})), put: vi.fn(async () => ({})) },
}));
let server = {};
vi.mock('../src/settings/settingsApi.js', () => ({
  getSettings: vi.fn(async () => ({ ...server })),
  saveSettings: vi.fn(async (patch) => ({ ...server, ...patch })),
  subscribeSettings: vi.fn(() => () => {}),
}));

import { handleEvent } from '../src/events/eventStream.js';
import { ThemeProvider } from '../src/state/ThemeContext.jsx';
import { useSystemStore } from '../src/state/systemStore.js';
import { useWindowStore } from '../src/window/windowStore.js';
import SettingsPanel from '../src/settings/SettingsPanel.jsx';
import { saveSettings } from '../src/settings/settingsApi.js';
import { recommendations, sectionSummary } from '../src/settings/settingsModel.js';
import { resetLiveSettingsForTests } from '../src/settings/liveSettings.js';
import { DexSettings, resetDexPanelMemory } from '../src/taskbar/DexSettings.jsx';

const ALL = ['h265', 'h264', 'av1'];
const USED = { auto: 'h265', h265: 'h265', h264: 'h264', av1: 'av1' };
/** H.264 and H.265 by its chip, no AV1 encoder. */
const POCO = { phone: 'known', encoders: { h264: 'hw', h265: 'hw' }, decodable: ALL, used: { ...USED, av1: 'h265' } };
/** H.264 by its chip, H.265 in software only. */
const A15 = { phone: 'known', encoders: { h264: 'hw', h265: 'sw' }, decodable: ALL, used: { ...USED, auto: 'h264', av1: 'h264' } };
const unknown = (phone) => ({ phone, encoders: null, decodable: ALL, used: USED });

async function settingsPage(says, live = {}) {
  report = says;
  server = { dynamic_resolution_enabled: true, resolution_mode: 'dynamic_fix', video_codec: 'auto', ...live };
  render(<ThemeProvider><SettingsPanel /></ThemeProvider>);
  await act(async () => {});
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Ayar bölümleri' })).getByRole('button', { name: 'Yayın' }));
  await act(async () => {});
}
const card = (value) => document.querySelector(`[data-setting-id="codec"] [data-option-value="${value}"]`);
const row = (codec) => document.querySelector(`[data-setting-id="codec"] [data-codec="${codec}"]`);
const meaning = () => within(document.querySelector('[data-setting-id="codec"]')).getByTestId('choice-meaning');
const push = (payload) => act(() => handleEvent({ type: 'video_codecs_update', payload }));

async function quickSettings(says, live = {}) {
  report = says;
  server = { dynamic_resolution_enabled: true, video_codec: 'auto', ...live };
  render(<ThemeProvider><DexSettings onClose={() => {}} /></ThemeProvider>);
  await act(async () => {});
  fireEvent.click(document.querySelector('[data-morph="picture"]'));
  return within(document.querySelector('[data-section="codec"]'));
}

beforeEach(() => {
  localStorage.setItem('opendex.settings.advanced', '1');
  Element.prototype.scrollTo ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  Object.defineProperty(window, 'innerWidth', { value: 1400, configurable: true, writable: true });
  resetLiveSettingsForTests();
  resetDexPanelMemory();
  saveSettings.mockClear();
  useWindowStore.setState({ windows: [] });
  useSystemStore.setState({ settingsOpen: true, settingsMinimized: false, settingsMaximized: false, settingsFocused: true, connectionState: 'connected' });
});
afterEach(cleanup);

describe('the settings page', () => {
  it('says for each codec how the phone encodes it and whether this computer decodes it', async () => {
    await settingsPage(POCO);
    expect(row('h265')).toHaveTextContent('H.265DonanımlaÇözüyor');
    expect(row('h264')).toHaveTextContent('H.264DonanımlaÇözüyor');
    expect(row('av1')).toHaveTextContent('AV1Kodlayıcısı yokÇözüyor');
    expect(card('auto')).toHaveTextContent('Şimdi H.265');
  });

  it('a codec without an encoder on the phone cannot be chosen, and says why when pointed at', async () => {
    await settingsPage(POCO);
    expect(card('av1')).toHaveAttribute('aria-disabled', 'true');
    expect(card('av1')).toHaveTextContent('Telefonda yok');
    fireEvent.click(card('av1'));
    expect(saveSettings).not.toHaveBeenCalled();
    fireEvent.focus(card('av1'));
    expect(meaning()).toHaveTextContent('Bağlı telefonda AV1 kodlayıcısı yok.');
    fireEvent.click(card('h264'));
    await act(async () => {});
    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({ video_codec: 'h264' }));
  });

  it('one chosen earlier that this phone lacks stays marked and names what is used instead', async () => {
    await settingsPage(POCO, { video_codec: 'av1' });
    expect(card('av1')).toHaveAttribute('aria-pressed', 'true');
    expect(meaning()).toHaveTextContent('Bağlı telefonda AV1 kodlayıcısı yok. Pencereler şimdi H.265 ile açılıyor.');
  });

  it('follows another phone at once', async () => {
    await settingsPage(POCO);
    push(A15);
    expect(row('h265')).toHaveTextContent('Yazılımla');
    expect(card('auto')).toHaveTextContent('Şimdi H.264');
    expect(card('h265')).not.toHaveAttribute('aria-disabled');      // slow, but it can
    fireEvent.focus(card('h265'));
    expect(meaning()).toHaveTextContent('yazılımla kodluyor');
  });

  it('a codec this computer cannot decode is blocked too, with its own reason', async () => {
    await settingsPage({ ...POCO, decodable: ['h264'], used: { auto: 'h264', h265: 'h264', h264: 'h264', av1: 'h264' } });
    expect(row('h265')).toHaveTextContent('DonanımlaÇözemiyor');
    expect(card('h265')).toHaveTextContent('Bilgisayarda yok');
    expect(card('h265')).toHaveAttribute('aria-disabled', 'true');
  });

  it.each([
    ['none', 'Telefon bağlanınca'],
    ['asking', 'soruluyor'],
    ['silent', 'hiçbir seçenek kapatılmadı'],
  ])('blocks nothing while the phone has not said: %s', async (phone, note) => {
    await settingsPage(unknown(phone));
    expect(document.querySelectorAll('[data-setting-id="codec"] [aria-disabled]')).toHaveLength(0);
    expect(row('av1')).toHaveTextContent('AV1BilinmiyorÇözüyor');
    expect(within(document.querySelector('[data-setting-id="codec"]')).getByRole('status')).toHaveTextContent(note);
  });
});

describe('the quick settings', () => {
  it('mark what the phone lacks and say it in one line', async () => {
    const codec = await quickSettings(POCO);
    expect(codec.getByTestId('codec-meaning')).toHaveTextContent('Şimdi H.265');
    const av1 = codec.getByRole('radio', { name: 'AV1' });
    expect(av1).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(av1);
    expect(saveSettings).not.toHaveBeenCalled();
    fireEvent.focus(av1);
    expect(codec.getByTestId('codec-meaning')).toHaveTextContent('Bağlı telefonda AV1 kodlayıcısı yok.');
    fireEvent.focus(codec.getByRole('radio', { name: 'H.264' }));
    expect(codec.getByTestId('codec-meaning')).toHaveTextContent('Telefon: Donanımla · Bilgisayar: Çözüyor');
  });

  it('one chosen earlier that this phone lacks: that it lacks it, and what is used', async () => {
    const codec = await quickSettings(POCO, { video_codec: 'av1' });
    expect(codec.getByTestId('codec-meaning')).toHaveTextContent('Telefonda yok · Şimdi H.265');
  });

  it('do not promise H.265 under "Auto" on a phone that takes H.264', async () => {
    const codec = await quickSettings(A15);
    expect(codec.getByTestId('codec-meaning')).toHaveTextContent('Şimdi H.264');
    expect(codec.queryByRole('radio', { name: /265\)/ })).toBeNull();
  });
});

describe('what else names the codec', () => {
  it('the summary shows what a choice comes to on this phone', () => {
    const live = { video_codec: 'av1', max_fps: 60, video_bit_rate: 8_000_000 };
    expect(sectionSummary('stream', live, POCO)).toBe('AV1 → H.265 · 60 FPS · 8 Mbps');
    expect(sectionSummary('stream', { ...live, video_codec: 'h264' }, POCO)).toBe('H.264 · 60 FPS · 8 Mbps');
  });

  it('nobody is advised to leave H.264 where Automatic takes it as well', () => {
    const ids = (codecs) => recommendations({ video_codec: 'h264' }, { codecs }).map((tip) => tip.id);
    expect(ids(POCO)).toContain('codec-h264');
    expect(ids(A15)).not.toContain('codec-h264');
  });
});

it('the quick panel says it in colour: hardware green, software red', async () => {
  act(() => { push(A15); });
  resetDexPanelMemory();
  render(<ThemeProvider><DexSettings onClose={() => {}} /></ThemeProvider>);
  await act(async () => {});
  fireEvent.click(document.querySelector('[data-morph="picture"]'));
  const head = document.querySelector('[data-section="codec"]');
  const tile = (name) => within(head).getByRole('radio', { name });
  const says = () => document.querySelector('[data-testid="codec-meaning"] [data-tone]');
  fireEvent.pointerEnter(tile(/^H\.264/));
  expect(says()).toHaveTextContent('Donanımla');
  expect(says().className).toContain('text-status-active');
  fireEvent.pointerLeave(tile(/^H\.264/));
  fireEvent.pointerEnter(tile(/^H\.265/));
  expect(says()).toHaveTextContent('Yazılımla');
  expect(says().className).toContain('text-destructive');
});
