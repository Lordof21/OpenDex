// Ctrl+Tab (last used first), and the list F1 shows: every row is a key that does something.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn(async () => ({})), post: vi.fn(async () => ({})), put: vi.fn(async () => ({})) },
  wsUrl: (p) => `ws://test${p}`,
}));

import AltTabSwitcher from '../src/window/AltTabSwitcher.jsx';
import ShortcutsDialog from '../src/window/ShortcutsDialog.jsx';
import { SHORTCUTS, WM_ACTIONS, matchWmShortcut } from '../src/window/wmShortcuts.js';
import { useWindowStore } from '../src/window/windowStore.js';
import { useSystemStore } from '../src/state/systemStore.js';

const win = (id, zIndex, more = {}) => ({ id, package: `com.${id}`, title: id, zIndex, minimized: false, focused: false, x: 0, y: 0, w: 400, h: 300, ...more });
const press = (init) => act(() => { useWindowStore.getState().handleWindowManagerShortcut(new KeyboardEvent('keydown', init)); });
const focusedId = () => useWindowStore.getState().windows.find((w) => w.focused)?.id;

beforeEach(() => {
  useSystemStore.setState({ settingsOpen: false, shortcutsOpen: false });
  useWindowStore.setState({ switcher: null, nextZ: 10, windows: [win('old', 1), win('now', 5, { focused: true }), win('before', 3)] });
});
afterEach(cleanup);

describe('Ctrl+Tab', () => {
  it('once goes to the window used before this one, twice to the one before that', () => {
    render(<AltTabSwitcher />);
    press({ key: 'Tab', ctrlKey: true });
    expect(focusedId()).toBe('now');                       // nothing moves while the key is held
    fireEvent.keyUp(window, { key: 'Control' });
    expect(focusedId()).toBe('before');

    useWindowStore.setState({ windows: [win('old', 1), win('now', 5, { focused: true }), win('before', 3)] });
    press({ key: 'Tab', ctrlKey: true });
    press({ key: 'Tab', ctrlKey: true });
    fireEvent.keyUp(window, { key: 'Control' });
    expect(focusedId()).toBe('old');
  });

  it('Esc, and a release nobody saw, change nothing', () => {
    render(<AltTabSwitcher />);
    press({ key: 'Tab', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useWindowStore.getState().switcher).toBeNull();
    press({ key: 'Tab', ctrlKey: true });
    fireEvent.blur(window);
    expect(useWindowStore.getState().switcher).toBeNull();
    expect(focusedId()).toBe('now');
  });

  it('belongs to the game while a key layout is on, and is not shown for a single window', () => {
    const ev = (init) => new KeyboardEvent('keydown', init);
    expect(matchWmShortcut(ev({ key: 'Tab', ctrlKey: true }), { game: true })).toBeNull();
    expect(matchWmShortcut(ev({ key: 'F1' }), { game: true })).toBeNull();
    useWindowStore.setState({ windows: [win('now', 5, { focused: true })] });
    press({ key: 'Tab', ctrlKey: true });
    expect(useWindowStore.getState().switcher).toBeNull();
  });
});

describe('the list of shortcuts', () => {
  const eventOf = (keys) => {
    const key = keys.at(-1);
    return new KeyboardEvent('keydown', {
      key: { '←': 'ArrowLeft', '↑': 'ArrowUp', '↓': 'ArrowDown' }[key] || key,
      ctrlKey: keys.includes('Ctrl'), altKey: keys.includes('Alt'), shiftKey: keys.includes('Shift'),
    });
  };
  it.each(SHORTCUTS.filter((s) => s.action))('$keys is recognised as $action', ({ keys, action }) => {
    expect(matchWmShortcut(eventOf(keys), { layout: true })).toBe(action);
  });
  it('names every action there is', () => {
    expect(new Set(SHORTCUTS.map((s) => s.action).filter(Boolean))).toEqual(
      new Set(Object.values(WM_ACTIONS).filter((action) => action !== WM_ACTIONS.leaveFullscreen)));   // Esc: known to everyone
  });
  it('F1 opens and closes it', () => {
    render(<ShortcutsDialog />);
    press({ key: 'F1' });
    expect(screen.getByRole('dialog', { name: 'Kısayollar' })).toBeInTheDocument();
    expect(screen.getByText('Pencereler arasında geç')).toBeInTheDocument();
    press({ key: 'F1' });
    expect(useSystemStore.getState().shortcutsOpen).toBe(false);
  });
});
