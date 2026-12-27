import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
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

  describe('fast typing', () => {
    const chars = () => api.post.mock.calls.map(([, body]) => body.char).join('');
    const answers = [];
    beforeEach(() => {
      answers.length = 0;
      api.post.mockImplementation(() => new Promise((ok, no) => answers.push({ ok, no })));
    });
    afterEach(() => {
      vi.useRealTimers();
      api.post.mockReset().mockResolvedValue({ status: 'ok' });
    });
    const settle = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };

    test('a key waits for the one before it, also after a failed one; another window does not wait', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const typed = [...'wif'].map((key) => injectDomKeyEvent('fast', { key }).catch(() => 'failed'));
      injectDomKeyEvent('other', { key: 'z' });
      expect(chars()).toBe('wz');
      answers[0].no(new Error('x')); await settle();
      expect(chars()).toBe('wzi');
      answers[2].ok(); await settle();
      expect(chars()).toBe('wzif');
      answers[3].ok(); answers[1].ok();
      expect(await Promise.all(typed)).toEqual(['failed', true, true]);
    });

    test('keys held up by a lost link are not typed later', async () => {
      vi.useFakeTimers();
      injectDomKeyEvent('gone', { key: 'a' });
      const late = injectDomKeyEvent('gone', { key: 'b' });
      vi.advanceTimersByTime(5000);
      answers[0].ok(); await late;
      expect(chars()).toBe('a');
      injectDomKeyEvent('gone', { key: 'c' });
      expect(chars()).toBe('ac');
    });
  });
});
