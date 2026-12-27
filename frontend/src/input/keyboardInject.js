// Keyboard injection client — decides the path per key event.
//
// IMPORTANT layering: windowStore.handleWindowManagerShortcut() runs BEFORE any
// call into this module; the shortcuts it consumes never get here. isWindowManagerShortcut
// is the single source of truth for that check — it reads the SAME table the store applies
// (window/wmShortcuts.js), so a shortcut can never be applied AND forwarded to the phone.

import { api } from '../lib/api.js';
import { matchWmShortcut } from '../window/wmShortcuts.js';
import { pcKeys } from './macKeys.js';

export const NAMED_KEYS = new Set([
  'Enter', 'Backspace', 'Delete', 'Escape', 'Tab',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Home', 'End', 'PageUp', 'PageDown',
]);

// Matches backend keyboard_control keycode table: ASCII letters, digits and
// common punctuation go the keycode path; everything else (ç, ğ, ı, ö, ş, ü…)
// goes the clipboard path — NO backup, by audited decision.
const ASCII_RE = /^[a-zA-Z0-9 .,\-=/;'[\]\\`\n\t]$/;

/** `options.game`: pencere oyun kipinde (aktif tuş düzeni) — Ctrl+W / Ctrl+M oyuna gider (bkz. wmShortcuts.matchWmShortcut). */
export function isWindowManagerShortcut(domEvent, options) {
  return matchWmShortcut(domEvent, options) !== null;
}

/** AltGr arrives as Ctrl+Alt on Windows: "@", "€", "{" are typed with it — characters, not shortcuts. */
const isAltGr = (e) => Boolean(e.getModifierState?.('AltGraph')) || (e.ctrlKey && e.altKey && !/^[a-z0-9]$/i.test(e.key));

export function resolveKeyEvent(event) {
  const domEvent = pcKeys(event);
  const altGr = domEvent.key.length === 1 && isAltGr(domEvent);
  const held = altGr ? [] : [['ctrl', domEvent.ctrlKey], ['shift', domEvent.shiftKey], ['alt', domEvent.altKey]]
    .filter(([, on]) => on)
    .map(([name]) => name);
  if (domEvent.ctrlKey && !altGr && domEvent.key.length === 1) {
    return { type: 'shortcut', payload: { modifiers: held, key: domEvent.key.toLowerCase() } };
  }
  if (NAMED_KEYS.has(domEvent.key)) {
    const key = domEvent.key.toLowerCase();
    // With a modifier the key means something else: Ctrl+← a word back, Shift+← select, Ctrl+Backspace delete the word.
    return held.length ? { type: 'shortcut', payload: { modifiers: held, key } } : { type: 'keycode', payload: { key } };
  }
  if (domEvent.key.length === 1) {
    return ASCII_RE.test(domEvent.key)
      ? { type: 'ascii', payload: { char: domEvent.key } }
      : { type: 'special', payload: { char: domEvent.key } };
  }
  return null; // modifier-only presses etc. — nothing to inject
}

/** A key that waited this long behind an unanswered one is dropped: it must not land on the phone after a lost link comes back. */
const STALE_MS = 2000;
const lines = new Map();   // window id → the last key on its way

/**
 * One key after the other, per window. Each key is a request of its own, and requests sent side by side may overtake each
 * other: "wifi" typed fast arrived as "wfii" (device 2026-12-27).
 */
function sendKey(windowId, body) {
  const asked = Date.now();
  const send = () => (Date.now() - asked > STALE_MS ? undefined : api.post('/api/input/key', { window_id: windowId, ...body }));
  const before = lines.get(windowId);
  const mine = before ? before.then(send, send) : send();
  lines.set(windowId, mine);
  const leave = () => { if (lines.get(windowId) === mine) lines.delete(windowId); };
  Promise.resolve(mine).then(leave, leave);
  return mine;
}

export async function sendKeycode(windowId, key) {
  await sendKey(windowId, { kind: 'keycode', key });
}

export async function sendChar(windowId, char) {
  await sendKey(windowId, { kind: 'char', char });
}

export async function sendSpecialChar(windowId, char) {
  // Backend inject_special_char(): clipboard write + paste, NO BACKUP (audit fix).
  await sendChar(windowId, char);
}

/** Finished text of an input method or of Windows (phoneTextField.js). */
export async function sendText(windowId, text) {
  await sendKey(windowId, { kind: 'text', text });
}

export async function sendShortcut(windowId, modifiers, key) {
  await sendKey(windowId, { kind: 'shortcut', modifiers, key });
}

/** Routes a DOM keydown to the right injection call. Real-time: one call per
 *  keystroke, never batched. Tek bir yol var,
 *  transport-özel bir "fast path" yok.
 *
 *  Nothing about a key is logged: the log ring goes into the diagnostics report and, on errors, into the backend's log
 *  file, and passwords are typed through here. */
export async function injectDomKeyEvent(windowId, domEvent) {
  const resolved = resolveKeyEvent(domEvent);
  if (!resolved) return false;

  const { type, payload } = resolved;
  try {
    if (type === 'shortcut') await sendShortcut(windowId, payload.modifiers, payload.key);
    else if (type === 'keycode') await sendKeycode(windowId, payload.key);
    else await sendChar(windowId, payload.char);
    return true;
  } catch (err) {
    console.error(
      `%c[Keyboard:FAILED ❌]%c win=${windowId} type=${type}`,
      'color: #ef4444; font-weight: bold;',
      'color: inherit;',
      err
    );
    throw err;
  }
}
