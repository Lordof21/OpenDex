// "Press what you want": the editor waits for one press, on whatever the player has in the hand. The keyboard or the mouse fills the
// point's key, the controller its pad button; which of the two fields was clicked makes no difference. It goes on waiting for the other
// one, so that both can be pressed one after the other. Esc ends it (and only it: the editor stays open).
import { useEffect, useRef, useState } from 'react';
import { pushEscapeHandler } from '../../lib/escapeStack.js';
import { canAssign, changes } from '../../gamepad/padModel.js';
import { subscribePad } from '../../gamepad/padSource.js';
import { MOUSE_KEYS, keyFromEvent } from '../model.js';

const MOUSE_NAME = Object.fromEntries(Object.entries(MOUSE_KEYS).map(([name, button]) => [button, name]));

// While a key is awaited the editor's own shortcuts (arrows, Delete …) are off: the key that is to be assigned must not run one.
let waitingForKey = 0;
export const isWaitingForKey = () => waitingForKey > 0;

/** `onCancel`: after Esc. `onKey(name)` / `onPad(name)`; without `onPad` only a key of the keyboard is asked for (the walking key). */
export function useListen({ onKey, onPad, onCancel, autoStart = false }) {
  const [waits, setWaits] = useState(() => ({ key: autoStart, pad: autoStart && Boolean(onPad) }));
  const [refused, setRefused] = useState(false);
  const latest = useRef({});
  latest.current = { onKey, onPad, onCancel };
  const stop = () => {
    setRefused(false);
    setWaits({ key: false, pad: false });
  };

  useEffect(() => {
    if (!waits.key) return undefined;
    waitingForKey += 1;
    const got = (name) => {
      setRefused(false);
      setWaits((w) => ({ ...w, key: false }));
      latest.current.onKey(name);
    };
    const swallow = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const typing = (e) => e.target?.closest?.('input, textarea, select');
    const key = (e) => {
      if (e.key === 'Escape' || typing(e)) return;
      swallow(e);
      if (e.repeat) return;
      const name = keyFromEvent(e);
      if (name) got(name);
      else setRefused(true);
    };
    // Only on the free picture: a press on the editor's own parts or on a point is meant for those.
    const elsewhere = (e) => !latest.current.onPad || e.target?.closest?.('[data-workbench-chrome], [data-node-id], [role="dialog"]');
    // The left button goes on meaning "away from here"; as an input it is picked from the list.
    const pointer = (e) => {
      if (e.button === 0 || elsewhere(e) || !MOUSE_NAME[e.button]) return;
      swallow(e);
      got(MOUSE_NAME[e.button]);
    };
    const wheel = (e) => {
      if (elsewhere(e) || !e.deltaY) return;
      swallow(e);
      got(e.deltaY < 0 ? 'WheelUp' : 'WheelDown');
    };
    const side = (e) => { if (e.button >= 3) e.preventDefault(); };       // the side buttons would leave the page
    const listeners = [['keydown', key], ['pointerdown', pointer], ['wheel', wheel], ['mouseup', side], ['auxclick', side]];
    for (const [type, listener] of listeners) window.addEventListener(type, listener, { capture: true, passive: false });
    return () => {
      waitingForKey -= 1;
      for (const [type, listener] of listeners) window.removeEventListener(type, listener, true);
    };
  }, [waits.key]);

  useEffect(() => {
    if (!waits.pad) return undefined;
    return subscribePad((state, before) => {
      const name = changes(before, state).down.find(canAssign);
      if (!name) return;
      setWaits((w) => ({ ...w, pad: false }));
      latest.current.onPad(name);
    });
  }, [waits.pad]);

  const waiting = waits.key || waits.pad;
  useEffect(() => (waiting ? pushEscapeHandler(() => { stop(); latest.current.onCancel?.(); }) : undefined), [waiting]);
  return { waits, refused, stop };
}
