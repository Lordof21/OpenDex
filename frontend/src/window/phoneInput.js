// Input from a canvas that shows the phone, to the phone — THE one implementation, shared by every surface that mirrors it:
// the DeX window (VideoCanvas), the Workspace (WorkspaceCanvas) and a Workspace task's own window (WorkspaceTaskPipView).
// Each surface only says how a point on its canvas maps to the phone and when input is its; pressing, dragging, letting go,
// typing, pasting and lifting everything when input can no longer reach it are the same everywhere.

import { useEffect, useRef } from 'react';
import { injectDomKeyEvent, isWindowManagerShortcut, sendText } from '../input/keyboardInject.js';
import { isSystemKey } from '../input/macKeys.js';
import { createPhoneTextField } from '../input/phoneTextField.js';
import { isImeKey } from '../lib/ime.js';
import { setWindowThumbnail, thumbnailWanted } from '../state/windowThumbnailCache.js';

/** The app's own text fields keep their keys and paste. */
const isOwnTextField = (target) => Boolean(target?.closest?.('input, textarea, select, [contenteditable]'));

/** What keeps the keyboard when the phone's window gets it: a text field of ours, an open menu or dialog. */
const KEEPS_FOCUS = 'input, textarea, select, [contenteditable], [role="menu"], [role="dialog"], [role="alertdialog"]';

const OWN_BOX = '[role="menu"], [role="dialog"], [role="alertdialog"]';
const FRAME = '[data-window-frame-id]';   // a window of ours calls itself a dialog too; it is no box that asks for keys

/** Does this element take its keys itself: a text field, or anything inside an open menu, dialog or card? */
export const keepsItsKeys = (el) => {
  if (isOwnTextField(el)) return true;
  const box = el?.closest?.(OWN_BOX);
  return Boolean(box) && !box.matches(FRAME);
};

/** A question over everything (not one inside a window, as the preview in Files) is open: no key goes past it. */
const modalOpen = (doc) => [...doc.querySelectorAll('[aria-modal="true"]')].some((box) => !box.closest(FRAME));

const ownerWindowOf = (canvasRef) => canvasRef.current?.ownerDocument?.defaultView || window;

/**
 * One finger: press → (after `dragMinPx`) move, coalesced to one per frame → lift. The lift is sent wherever the pointer is let go
 * (also outside the canvas, and when the window loses focus mid-drag).
 *
 * @param toPhone   (clientX, clientY) → { x, y } on the phone's stream
 * @param blocked   () → true while input belongs to something else (the key editor): no press, move or lift is sent
 * @param hover     useHoverInject() result (optional): a move with no finger down is a hover
 * @returns { begin(event, ready?), end(event|null), handlers }  `begin` is called by the surface's own onPointerDown once it has
 *          decided the press is a touch; `ready` (a promise) holds the finger back until it settles (a task being raised first).
 */
export function usePhoneGesture({ canvasRef, touchRef, toPhone, blocked = () => false, hover = null, fps = 0, dragMinPx = 6 }) {
  const gestureRef = useRef(null);
  const rafRef = useRef(null);
  const latest = useRef(null);
  latest.current = { toPhone, blocked, hover, fps };

  const cancelMove = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
  };
  useEffect(() => cancelMove, []);

  const end = (event) => {
    const g = gestureRef.current;
    if (!g) return;
    gestureRef.current = null;
    // A move still waiting for its frame goes first: a flick let go within the frame keeps its last stretch.
    if (rafRef.current && g.started && g.last) {
      const m = latest.current.toPhone(g.last.clientX, g.last.clientY);
      touchRef.current?.move(m.x, m.y);
    }
    cancelMove();
    const from = event || g.last;
    const p = latest.current.toPhone(from?.clientX ?? g.startX, from?.clientY ?? g.startY);
    try {
      if (event?.pointerId) canvasRef.current?.releasePointerCapture(event.pointerId);
    } catch { /* already released */ }
    // Let go while the press still waits (`ready`): the lift follows the press, never overtakes it.
    if (g.ready && !g.started) g.ready.then(() => touchRef.current?.up(p.x, p.y));
    else touchRef.current?.up(p.x, p.y);
  };

  const begin = (event, ready = null) => {
    try { canvasRef.current?.setPointerCapture(event.pointerId); } catch { /* not capturable */ }
    const p = latest.current.toPhone(event.clientX, event.clientY);
    const g = { startX: event.clientX, startY: event.clientY, last: null, moved: false, started: false, ready };
    gestureRef.current = g;
    const press = () => {
      if (g.started) return;
      g.started = true;
      touchRef.current?.down(p.x, p.y);
    };
    if (ready) ready.then(press);
    else press();

    const host = ownerWindowOf(canvasRef);
    const detach = () => {
      host.removeEventListener('pointerup', onUp);
      host.removeEventListener('pointercancel', onUp);
      host.removeEventListener('blur', onBlur);
    };
    const onUp = (ev) => { detach(); end(ev); };
    const onBlur = () => { detach(); end(null); };
    host.addEventListener('pointerup', onUp);
    host.addEventListener('pointercancel', onUp);
    host.addEventListener('blur', onBlur);
  };

  const onPointerMove = (event) => {
    const { blocked: isBlocked, hover: hv, fps: rate, toPhone: map } = latest.current;
    if (isBlocked()) return;
    const g = gestureRef.current;
    if (!g) {
      hv?.move(event, () => map(event.clientX, event.clientY), rate);
      return;
    }
    event.preventDefault();
    if (!g.moved && Math.hypot(event.clientX - g.startX, event.clientY - g.startY) < dragMinPx) return;
    g.moved = true;
    g.last = event;
    if (!g.started || rafRef.current) return;   // no move before the press; one move per frame
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const cur = gestureRef.current;
      if (!cur?.last) return;
      const p = latest.current.toPhone(cur.last.clientX, cur.last.clientY);
      touchRef.current?.move(p.x, p.y);
    });
  };

  const onLift = (event) => {
    if (!latest.current.blocked()) end(event);
  };

  return {
    begin,
    end,
    isActive: () => Boolean(gestureRef.current),
    handlers: { onPointerMove, onPointerUp: onLift, onPointerCancel: onLift, onLostPointerCapture: onLift, onPointerLeave: () => hover?.cancel() },
  };
}

/**
 * Keys and paste go to the phone (`targetId`'s input socket) while this surface owns the keyboard. A key the surface's key layout
 * maps (`keymap(event, isDown)` → true) becomes a touch instead. Window-manager shortcuts (Ctrl+W, …) and Ctrl+K stay with the app.
 * Composed text (Korean, Japanese, Chinese, the emoji panel) comes through a field of its own, except in a game: there a key is a key.
 *
 * @param enabled     the effect runs at all (a live stream, not frozen)
 * @param owns(host)  → true when this surface owns the keyboard now; `host` is the window the canvas lives in
 * @param blocked()   → true while the key editor owns the keyboard
 * @param game()      → { game, layout } for isWindowManagerShortcut (game mode hands Ctrl+W to the game)
 */
export function usePhoneKeyboard({ canvasRef, touchRef, targetId, enabled = true, owns, blocked = () => false, keymap = null, game = () => undefined }) {
  const latest = useRef(null);
  latest.current = { owns, blocked, keymap, game, targetId };
  const fieldRef = useRef(null);
  const wroteRef = useRef(false);

  const writes = (host) => latest.current.owns(host) && !latest.current.blocked() && !latest.current.game()?.game;

  useEffect(() => {
    if (!enabled || !targetId) return undefined;
    const host = ownerWindowOf(canvasRef);
    const accepts = (e) => !keepsItsKeys(e.target) && !modalOpen(host.document) && !latest.current.blocked() && latest.current.owns(host);

    const field = createPhoneTextField(host.document, (text) => {
      // Never the text itself: passwords are typed here too.
      sendText(latest.current.targetId, text).catch((err) => console.error('[Keyboard:ERR ❌] Failed to send text:', err?.name));
    });
    fieldRef.current = field;
    const onPointerDown = (e) => {
      if (e.target !== canvasRef.current || !writes(host)) return;
      field.moveTo(e.clientX, e.clientY);
      // After the browser's own handling of the press, which takes the focus away.
      setTimeout(() => { if (fieldRef.current === field && writes(host)) field.take(); }, 0);
    };
    host.addEventListener('pointerdown', onPointerDown);

    const onKeyDown = (e) => {
      if (!accepts(e)) return;
      if (isImeKey(e)) return;                                                 // the input method's: its text follows
      if (host.document.activeElement === host.document.body && writes(host)) field.take();   // for the keys after this one
      if (isWindowManagerShortcut(e, latest.current.game())) return;
      if (isSystemKey(e)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') return;
      if (latest.current.keymap?.(e, true)) return;
      e.preventDefault();
      injectDomKeyEvent(latest.current.targetId, e).catch((err) => console.error('[Keyboard:ERR ❌] Failed to inject:', err));
    };
    // Let go is let go, also when a menu opened meanwhile: the layout lifts only what it holds.
    const onKeyUp = (e) => {
      if (!latest.current.blocked() && latest.current.owns(host)) latest.current.keymap?.(e, false);
    };
    const onPaste = (e) => {
      if (!accepts(e)) return;
      const text = e.clipboardData?.getData('text/plain');
      if (text && touchRef.current) {
        e.preventDefault();
        touchRef.current.sendClipboard(text, true);
      }
    };
    host.addEventListener('keydown', onKeyDown);
    host.addEventListener('keyup', onKeyUp);
    host.addEventListener('paste', onPaste);
    return () => {
      host.removeEventListener('keydown', onKeyDown);
      host.removeEventListener('keyup', onKeyUp);
      host.removeEventListener('paste', onPaste);
      host.removeEventListener('pointerdown', onPointerDown);
      fieldRef.current = null;
      wroteRef.current = false;
      field.remove();
    };
  }, [enabled, targetId]); // eslint-disable-line react-hooks/exhaustive-deps -- the rest is read fresh through `latest`

  // The window came to the front, or left it: `owns` has no event of its own, so it is looked at after every render.
  useEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    const host = ownerWindowOf(canvasRef);
    const now = Boolean(writes(host));
    if (now === wroteRef.current) return;
    wroteRef.current = now;
    if (!now) field.release();
    else if (!host.document.activeElement?.closest?.(KEEPS_FOCUS)) field.take();
  });
}

/**
 * Keeps the taskbar's preview of `winId` fresh from the canvas: twice a second while a preview is open (a full-size downscale
 * nobody looks at is not made), and only when a new frame was drawn (`markDirty`) and the page is visible. The last frame is always
 * kept when the window goes away or is minimized: that is the picture a minimized window's preview shows. Returns `markDirty`.
 */
export function useWindowThumbnail(canvasRef, winId, enabled) {
  const dirtyRef = useRef(false);
  useEffect(() => {
    if (!enabled) return undefined;
    const capture = (force) => {
      if (!force && (!dirtyRef.current || document.hidden || !thumbnailWanted())) return;
      const canvas = canvasRef.current;
      if (canvas && canvas.width > 0 && canvas.height > 0) {
        dirtyRef.current = false;
        setWindowThumbnail(winId, canvas);
      }
    };
    capture(true);
    const interval = setInterval(() => capture(false), 500);
    return () => {
      clearInterval(interval);
      capture(true);
    };
  }, [winId, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return () => { dirtyRef.current = true; };
}

/**
 * A 2D canvas keeps its (GPU) pixels until the garbage collector reaches the element — minutes after the window closed. Zero size
 * frees the backing store at unmount. (Only then: while the window lives, a decoder restart keeps the last frame.)
 */
export function useFreeCanvasesOnUnmount(...refs) {
  useEffect(() => {
    // Refs are already null when the cleanup runs: the elements are captured now.
    const canvases = refs.map((ref) => ref.current);
    return () => {
      for (const canvas of canvases) {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
