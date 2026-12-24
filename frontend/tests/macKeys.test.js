import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({ api: { post: vi.fn() } }));

import { isWindowManagerShortcut, resolveKeyEvent } from '../src/input/keyboardInject.js';
import { isSystemKey, pcKeys } from '../src/input/macKeys.js';
import { setPlatformForTest } from '../src/lib/platform.js';

const press = (key, mods = {}) => ({ key, code: '', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods });
const sent = (key, mods) => resolveKeyEvent(press(key, mods))?.payload;

beforeEach(() => setPlatformForTest({ os: 'macos', engine: 'WKWebView' }));
afterEach(() => setPlatformForTest(null));

describe('a Mac keyboard', () => {
  it('Command is Ctrl on the phone, and the Ctrl key stays Ctrl', () => {
    expect(sent('c', { metaKey: true })).toEqual({ modifiers: ['ctrl'], key: 'c' });
    expect(sent('c', { ctrlKey: true })).toEqual({ modifiers: ['ctrl'], key: 'c' });
  });

  it('the caret goes where it goes on a Mac', () => {
    expect(sent('ArrowLeft', { metaKey: true })).toEqual({ key: 'home' });
    expect(sent('ArrowRight', { metaKey: true, shiftKey: true })).toEqual({ modifiers: ['shift'], key: 'end' });
    expect(sent('ArrowDown', { metaKey: true })).toEqual({ modifiers: ['ctrl'], key: 'end' });
    expect(sent('ArrowLeft', { altKey: true })).toEqual({ modifiers: ['ctrl'], key: 'arrowleft' });
    expect(sent('Backspace', { altKey: true })).toEqual({ modifiers: ['ctrl'], key: 'backspace' });
  });

  it('a character typed with Option is that character', () => {
    expect(resolveKeyEvent(press('@', { altKey: true }))).toEqual({ type: 'special', payload: { char: '@' } });
  });

  it('Command+W closes the window; quitting and hiding stay with macOS', () => {
    expect(isWindowManagerShortcut(press('w', { metaKey: true }))).toBe(true);
    expect(isWindowManagerShortcut(press('ArrowLeft', { altKey: true, shiftKey: true }))).toBe(true);
    expect(isSystemKey(press('q', { metaKey: true }))).toBe(true);
  });

  it('elsewhere an event is left as it is', () => {
    setPlatformForTest(null);
    const event = press('c', { metaKey: true });
    expect(pcKeys(event)).toBe(event);
    expect(isSystemKey(press('q', { metaKey: true }))).toBe(false);
  });
});
