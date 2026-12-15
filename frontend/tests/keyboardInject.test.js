import { describe, test, expect, vi, beforeEach } from 'vitest';
import {
  isWindowManagerShortcut,
  resolveKeyEvent,
  injectDomKeyEvent,
} from '../src/input/keyboardInject.js';
import { api } from '../src/lib/api.js';
import { logger } from '../src/lib/logger.js';

vi.mock('../src/lib/api.js', () => ({
  api: {
    post: vi.fn().mockResolvedValue({ status: 'ok' }),
  },
}));

describe('keyboardInject', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('isWindowManagerShortcut correctly identifies WM shortcuts', () => {
    expect(isWindowManagerShortcut({ altKey: true, key: 'Tab' })).toBe(true);
    expect(isWindowManagerShortcut({ ctrlKey: true, altKey: false, key: 'w' })).toBe(true);
    expect(isWindowManagerShortcut({ ctrlKey: true, altKey: false, key: 'W' })).toBe(true);

    expect(isWindowManagerShortcut({ key: 'a' })).toBe(false);
    expect(isWindowManagerShortcut({ ctrlKey: true, key: 'k' })).toBe(false);
  });

  test('resolveKeyEvent classifies keys correctly', () => {
    expect(resolveKeyEvent({ key: 'Enter' })).toEqual({
      type: 'keycode',
      payload: { key: 'enter' },
    });

    expect(resolveKeyEvent({ key: 'a' })).toEqual({
      type: 'ascii',
      payload: { char: 'a' },
    });

    expect(resolveKeyEvent({ key: 'ç' })).toEqual({
      type: 'special',
      payload: { char: 'ç' },
    });

    expect(resolveKeyEvent({ ctrlKey: true, key: 'c' })).toEqual({
      type: 'shortcut',
      payload: { modifiers: ['ctrl'], key: 'c' },
    });
  });

  test('a modifier travels with the caret keys: by word, selecting, deleting a word', () => {
    const shortcut = (event) => resolveKeyEvent(event)?.payload;
    expect(shortcut({ ctrlKey: true, key: 'ArrowLeft' })).toEqual({ modifiers: ['ctrl'], key: 'arrowleft' });
    expect(shortcut({ ctrlKey: true, key: 'ArrowDown' })).toEqual({ modifiers: ['ctrl'], key: 'arrowdown' });
    expect(shortcut({ ctrlKey: true, shiftKey: true, key: 'ArrowRight' })).toEqual({ modifiers: ['ctrl', 'shift'], key: 'arrowright' });
    expect(shortcut({ shiftKey: true, key: 'End' })).toEqual({ modifiers: ['shift'], key: 'end' });
    expect(shortcut({ ctrlKey: true, key: 'Backspace' })).toEqual({ modifiers: ['ctrl'], key: 'backspace' });
    expect(resolveKeyEvent({ key: 'ArrowLeft' })).toEqual({ type: 'keycode', payload: { key: 'arrowleft' } });
  });

  test('AltGr writes its character instead of becoming a shortcut', () => {
    expect(resolveKeyEvent({ ctrlKey: true, altKey: true, key: '@' })).toEqual({ type: 'special', payload: { char: '@' } });
    expect(resolveKeyEvent({ ctrlKey: true, altKey: true, key: '€', getModifierState: (m) => m === 'AltGraph' })).toEqual({
      type: 'special',
      payload: { char: '€' },
    });
  });

  test('injectDomKeyEvent triggers API exactly once per keystroke', async () => {
    const windowId = 'win-123';
    const event = { key: 'a', length: 1 };

    const handled = await injectDomKeyEvent(windowId, event);
    expect(handled).toBe(true);
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/api/input/key', {
      window_id: windowId,
      kind: 'char',
      char: 'a',
    });
  });

  test('a keystroke leaves nothing in the log ring', async () => {
    // The ring is copied into the diagnostics report, and passwords are typed through here.
    logger.clear();
    await injectDomKeyEvent('win-123', { key: 'ş' });
    await injectDomKeyEvent('win-123', { key: 'Shift' });
    await injectDomKeyEvent('win-123', { key: 'v', ctrlKey: true });
    expect(logger.dump()).toEqual([]);
  });

});
