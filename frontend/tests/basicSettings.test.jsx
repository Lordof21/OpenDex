// Settings opens on one page of at most twelve; the rest is one switch away and never out of the search's reach.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../src/settings/settingsApi.js', () => ({
  getSettings: vi.fn(async () => ({})), saveSettings: vi.fn(async (patch) => patch), subscribeSettings: vi.fn(() => () => {}),
}));

import SettingsPanel, { openOpenDexSettings } from '../src/settings/SettingsPanel.jsx';
import { ThemeProvider } from '../src/state/ThemeContext.jsx';
import { useSystemStore } from '../src/state/systemStore.js';
import { BASIC_ITEMS, SETTING_ITEMS } from '../src/settings/settingsModel.js';
import { resetLiveSettingsForTests } from '../src/settings/liveSettings.js';

const nav = () => screen.queryByRole('navigation', { name: 'Ayar bölümleri' });
beforeEach(async () => {
  localStorage.clear();
  Element.prototype.scrollTo ||= () => {};
  Element.prototype.scrollIntoView ||= () => {};
  resetLiveSettingsForTests();
  useSystemStore.setState({ settingsOpen: true, settingsMinimized: false, settingsMaximized: false, settingsFocused: true });
  Object.defineProperty(window, 'innerWidth', { value: 1400, configurable: true, writable: true });
  render(<ThemeProvider><SettingsPanel /></ThemeProvider>);
  await act(async () => {});
});
afterEach(cleanup);

describe('basic settings', () => {
  it('shows at most twelve, all of them known, and no section list', () => {
    const shown = [...document.querySelectorAll('[data-setting-id]')].map((el) => el.dataset.settingId);
    expect(shown.length).toBeLessThanOrEqual(12);
    expect(shown.every((id) => BASIC_ITEMS.includes(id))).toBe(true);
    expect(BASIC_ITEMS.length).toBeLessThanOrEqual(12);
    expect(BASIC_ITEMS.every((id) => SETTING_ITEMS[id])).toBe(true);
    expect(nav()).toBeNull();
  });

  it('the switch shows the rest and is remembered', () => {
    fireEvent.click(screen.getByRole('button', { name: 'Gelişmiş' }));
    expect(nav()).toBeInTheDocument();
    expect(localStorage.getItem('opendex.settings.advanced')).toBe('1');
  });

  it('the search finds an advanced setting and opens it, for this visit only', async () => {
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'bit hızı' } });
    fireEvent.click(screen.getAllByRole('button', { name: /Video bit hızı/i })[0]);
    expect(document.querySelector('[data-setting-id="bitrate"]')).not.toBeNull();
    expect(localStorage.getItem('opendex.settings.advanced')).toBeNull();
    await act(async () => openOpenDexSettings());
    expect(nav()).toBeNull();
  });
});
