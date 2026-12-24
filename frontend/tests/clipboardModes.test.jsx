// Pano: üç şık — Kapalı (elle), Otomatik, Bağlantı öner (varsayılan). Backend: clipboard/sync.py.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));

import { api } from '../src/lib/api.js';
import { useSystemStore } from '../src/state/systemStore.js';
import ClipboardRow from '../src/clipboard/ClipboardRow.jsx';
import { CLIPBOARD_OPTIONS } from '../src/settings/settingsModel.js';

const state = (mode) => ({ mode, supported: true, last: null });

beforeEach(() => {
  vi.clearAllMocks();
  useSystemStore.setState({ connectionState: 'connected', pushToast: vi.fn() });
});
afterEach(cleanup);

describe('the settings list', () => {
  it('has three choices in this order, and the default is the one that suggests links', () => {
    expect(CLIPBOARD_OPTIONS.map((o) => o.value)).toEqual(['manual', 'auto', 'links']);
    expect(CLIPBOARD_OPTIONS.map((o) => o.label)).toEqual(['Kapalı', 'Otomatik', 'Bağlantı öner']);
    expect(CLIPBOARD_OPTIONS.filter((o) => o.tag).map((o) => o.value)).toEqual(['links']);
    expect(CLIPBOARD_OPTIONS.every((o) => o.description)).toBe(true);
  });

  it('says what "Bağlantı öner" does and what it does not (nothing is written to the PC clipboard)', () => {
    const links = CLIPBOARD_OPTIONS.find((o) => o.value === 'links');
    expect(links.description).toMatch(/PC panosuna hiçbir şey yazılmaz/);
  });
});

describe('the clipboard pill', () => {
  const radios = () => within(screen.getByRole('radiogroup')).getAllByRole('radio');

  it('offers the same three choices, the current one checked', async () => {
    api.get.mockResolvedValue(state('links'));
    render(<ClipboardRow />);
    await screen.findByRole('radiogroup');
    expect(radios().map((r) => r.getAttribute('aria-label'))).toEqual(['Kapalı', 'Otomatik', 'Bağlantı öner']);
    expect(radios().map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
  });

  it('choosing one tells the backend', async () => {
    api.get.mockResolvedValue(state('manual'));
    api.put.mockResolvedValue(state('links'));
    render(<ClipboardRow />);
    await screen.findByRole('radiogroup');
    fireEvent.click(screen.getByRole('radio', { name: 'Bağlantı öner' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/clipboard/mode', { mode: 'links' }));
  });

  it('"Kapalı" and "Bağlantı öner" both keep the two hand buttons (nothing moves by itself there); "Otomatik" has none', async () => {
    const hand = () => [screen.queryByRole('button', { name: 'Bilgisayardakini telefona kopyala' }), screen.queryByRole('button', { name: 'Telefondakini bilgisayara kopyala' })];
    for (const [mode, expected] of [['manual', true], ['links', true], ['auto', false]]) {
      api.get.mockResolvedValue(state(mode));
      const { unmount } = render(<ClipboardRow />);
      await screen.findByRole('radiogroup');
      expect(hand().every(Boolean)).toBe(expected);
      expect(hand().some(Boolean)).toBe(expected);
      unmount();
    }
  });

  it('writes no status text next to the buttons (it was cut off), whichever the mode', async () => {
    for (const mode of ['manual', 'links', 'auto']) {
      api.get.mockResolvedValue({ mode, supported: true, last: { direction: 'to_pc', kind: 'text', at: 1_700_000_000 } });
      const { container, unmount } = render(<ClipboardRow />);
      await screen.findByRole('radiogroup');
      expect(container.textContent).not.toMatch(/Kopyalayın|kopyalayın|Telefondan,|Bilgisayardan,/);
      unmount();
    }
  });

  it('"Otomatik" tells what was last synced in its own tooltip — no native title box, no extra element', async () => {
    api.get.mockResolvedValue({ mode: 'auto', supported: true, last: { direction: 'to_pc', kind: 'text', at: 1_700_000_000 } });
    const { container } = render(<ClipboardRow />);
    await screen.findByRole('radiogroup');
    expect(screen.getByRole('radio', { name: 'Otomatik' }).getAttribute('data-tooltip')).toMatch(/^Otomatik · Telefondan, /);
    expect(screen.getByRole('radio', { name: 'Kapalı' }).getAttribute('data-tooltip')).toBe('Kapalı');
    expect(container.querySelectorAll('[title]')).toHaveLength(0);
  });
});

describe('what was last copied across, told in the tooltip of the way that is on', () => {
  const tip = (name) => screen.getByRole('radio', { name }).getAttribute('data-tooltip');

  it('a link offered from an app: the app, the time and the SITE — not the address', async () => {
    api.get.mockResolvedValue({ mode: 'links', supported: true, last: { direction: 'offered', kind: 'text', at: 1_700_000_000, package: 'com.android.chrome', host: 'chatgpt.com' } });
    render(<ClipboardRow />);
    await screen.findByRole('radiogroup');
    expect(tip('Bağlantı öner')).toMatch(/^Bağlantı öner · Telefondan \(Chrome\), \d{1,2}:\d{2}(?:\s?[AP]M)? · chatgpt\.com$/);
    expect(tip('Kapalı')).toBe('Kapalı');                       // only the way that is on carries it
  });

  it('automatic: from the phone with the app; from this PC without one', async () => {
    api.get.mockResolvedValue({ mode: 'auto', supported: true, last: { direction: 'to_pc', kind: 'text', at: 1_700_000_000, package: 'com.whatsapp', host: null } });
    const { unmount } = render(<ClipboardRow />);
    await screen.findByRole('radiogroup');
    expect(tip('Otomatik')).toMatch(/^Otomatik · Telefondan \(.+\), \d{1,2}:\d{2}(?:\s?[AP]M)?$/);
    unmount();
    api.get.mockResolvedValue({ mode: 'auto', supported: true, last: { direction: 'to_phone', kind: 'text', at: 1_700_000_000, package: null, host: 'reddit.com' } });
    render(<ClipboardRow />);
    await screen.findByRole('radiogroup');
    expect(tip('Otomatik')).toMatch(/^Otomatik · Bilgisayardan, \d{1,2}:\d{2}(?:\s?[AP]M)? · reddit\.com$/);
  });

  it('an app that is not known is never shown as a package name; nothing copied yet: no extra words', async () => {
    api.get.mockResolvedValue({ mode: 'links', supported: true, last: { direction: 'offered', kind: 'text', at: 1_700_000_000, package: 'com.acme.notes_app', host: null } });
    const { unmount } = render(<ClipboardRow />);
    await screen.findByRole('radiogroup');
    expect(tip('Bağlantı öner')).not.toMatch(/com\.acme/);
    unmount();
    api.get.mockResolvedValue({ mode: 'links', supported: true, last: null });
    render(<ClipboardRow />);
    await screen.findByRole('radiogroup');
    expect(tip('Bağlantı öner')).toBe('Bağlantı öner');
  });
});
