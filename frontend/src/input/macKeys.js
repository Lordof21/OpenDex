// A Mac's keys as the PC keys everything here is written for: Command does what Ctrl does, Option moves by word, Command with an arrow
// goes to the end of the line or the text. The physical Ctrl key keeps working as Ctrl. Off macOS an event comes back as it is.
import { isMac } from '../lib/platform.js';

const COMMAND = { ArrowLeft: ['Home', false], ArrowRight: ['End', false], ArrowUp: ['Home', true], ArrowDown: ['End', true] };
const BY_WORD = new Set(['ArrowLeft', 'ArrowRight', 'Backspace', 'Delete']);

/** Command shortcuts that belong to macOS and to the app itself: quit, hide, settings. */
export const isSystemKey = (e) => isMac() && e.metaKey && !e.ctrlKey && ['q', 'h', ','].includes(e.key?.toLowerCase());

export function pcKeys(e) {
  if (!isMac() || typeof e?.key !== 'string') return e;
  const as = (changes) => ({
    key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey,
    getModifierState: () => false, // Option types characters ("@", "ç") by itself: there is no AltGr
    ...changes,
  });
  if (e.metaKey) {
    const caret = !e.altKey && !e.ctrlKey && COMMAND[e.key];
    return caret ? as({ key: caret[0], ctrlKey: caret[1], metaKey: false }) : as({ ctrlKey: true, metaKey: false });
  }
  if (e.altKey && !e.ctrlKey && BY_WORD.has(e.key) && !(e.shiftKey && e.key.startsWith('Arrow'))) return as({ altKey: false, ctrlKey: true });
  return as({});
}
