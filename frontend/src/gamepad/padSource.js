// The one reader of controllers in this page: the ones the PC has, and the one drawn on the screen (VirtualPad.jsx). Everything else
// subscribes here. It looks once per frame, and only while somebody subscribes and there is a controller.
import { create } from 'zustand';
import { BRAND_NAMES, REST, brandOf, isAtRest, readPad, samePad } from './padModel.js';

/**
 * connected  { id, brand, name } of the controller that was touched last, or null
 * virtual    the drawn controller is on the screen
 * answer     what the phone said about a real controller: null (not asked) | 'ready' | 'denied' | 'old_android'
 * hand       what the player used last: 'keys' | 'pad' — the badges over the game show that one
 */
export const usePadStore = create(() => ({ connected: null, virtual: false, hand: 'keys', answer: null }));

export const setHand = (hand) => { if (usePadStore.getState().hand !== hand) usePadStore.setState({ hand }); };
export const setVirtual = (virtual) => {
  if (!virtual) drive(REST);
  usePadStore.setState({ virtual });
};

const subscribers = new Set();
const states = new Map();          // index → last state of a real one
let drawn = REST;                  // of the drawn one
let current = REST;
let frame = 0;

const pads = () => {
  try { return [...(navigator.getGamepads?.() || [])].filter((p) => p?.connected); } catch { return []; }
};
const about = (pad) => {
  const brand = brandOf(pad.id);
  return { id: pad.id, brand, name: BRAND_NAMES[brand] || pad.id.replace(/\s*\(.*$/, '').trim() || 'Gamepad' };
};

function publish(next) {
  if (samePad(current, next)) return;
  const before = current;
  current = next;
  if (!isAtRest(next)) setHand('pad');
  for (const listener of [...subscribers]) listener(next, before);
}

function look() {
  frame = 0;
  const all = pads();
  let active = null;
  for (const pad of all) {
    const before = states.get(pad.index) || REST;
    const now = readPad(pad, before);
    states.set(pad.index, now);
    if (!samePad(before, now) && !isAtRest(now)) active = pad;
  }
  // Two controllers: the one that was touched last. A second one lying on the table does not hold the first one's place.
  if (active && usePadStore.getState().connected?.id !== active.id) usePadStore.setState({ connected: about(active) });
  const chosen = all.find((p) => p.id === usePadStore.getState().connected?.id) || all[0];
  publish(isAtRest(drawn) && chosen ? states.get(chosen.index) : drawn);
  if (all.length) schedule();
}
const schedule = () => { if (!frame && subscribers.size && typeof requestAnimationFrame !== 'undefined') frame = requestAnimationFrame(look); };

/** Listens to every change: `listener(state, before)`. Returns the way out. */
export function subscribePad(listener) {
  subscribers.add(listener);
  if (pads().length) schedule();
  return () => {
    subscribers.delete(listener);
    if (subscribers.size) return;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    current = REST;
  };
}

export const padState = () => current;

/** The drawn controller's state. */
export function drive(state) {
  drawn = state;
  publish(isAtRest(state) ? REST : state);
  if (pads().length) schedule();
}

if (typeof window !== 'undefined') {
  // The browser tells of a controller when one of its buttons is pressed for the first time.
  window.addEventListener('gamepadconnected', (e) => {
    usePadStore.setState({ connected: about(e.gamepad) });
    schedule();
  });
  window.addEventListener('gamepaddisconnected', (e) => {
    states.delete(e.gamepad.index);
    const left = pads()[0];
    usePadStore.setState({ connected: left ? about(left) : null });
    if (!left) publish(drawn);
  });
}
