// Brings the controller to one window: as a real controller on the phone, or as fingers on the window's key layout (padModel.routeOf).
import { useEffect, useRef } from 'react';
import { t } from '../i18n/index.js';
import { useKeymapStore } from '../keymapper/keymapStore.js';
import { handlePadInput, releaseLook, turnByStick } from '../keymapper/keymapperEngine.js';
import { useSystemStore } from '../state/systemStore.js';
import { REST, isAtRest, routeOf } from './padModel.js';
import { padState, subscribePad, usePadStore } from './padSource.js';

/** The stick is let go of this long before the look finger is lifted: a short pause while aiming does not put it down anew. */
const LOOK_AWAY_MS = 260;
const toast = (text) => useSystemStore.getState().pushToast?.(text);

const ANSWERS = { denied: 'pad.izin_yok', old_android: 'pad.eski_android' };

/** The way the controller goes for this app and layout, now. */
export function usePadRoute(pkg, nodes) {
  const choice = useKeymapStore((s) => s.padChoice[pkg] || 'auto');
  const answer = usePadStore((s) => s.answer);
  return routeOf(choice, nodes, answer);
}

/**
 * @param {object} p
 * @param p.canvasRef  the picture (its document has to have the focus)
 * @param p.targetId   key of the engine's state (window or Workspace task)
 * @param p.pkg        the app, for its choice of the way
 * @param p.nodes      the active key layout
 * @param p.live       the window takes input
 * @param p.getFrame   the box of the layout, in the touch socket's space
 * @param p.getTouch   the window's WindowTouchSocket
 */
export function usePad({ canvasRef, targetId, pkg, nodes, live, sensitivity = 1, getFrame, getTouch }) {
  const route = usePadRoute(pkg, nodes);
  const latest = useRef({});
  latest.current = { nodes, sensitivity, getFrame, getTouch };
  const on = live && route !== 'off' && Boolean(targetId);

  useEffect(() => {
    if (!on) return undefined;
    const focused = () => canvasRef.current?.ownerDocument.hasFocus() !== false;
    if (route === 'native') {
      let used = false;
      const told = (answer) => {
        usePadStore.setState({ answer });
        if (ANSWERS[answer]) toast(t(ANSWERS[answer]));
      };
      const stop = subscribePad((state) => {
        const touch = latest.current.getTouch();
        if (!touch || !focused()) return;
        used = true;
        touch.onPadAnswer = told;
        touch.pad(state);
      });
      return () => {
        stop();
        // Not taken away: the window has only lost the focus, and the game would say "controller disconnected".
        if (used) latest.current.getTouch()?.pad(REST);
      };
    }

    let frame = 0;
    let last = 0;
    let away = 0;
    let sent = REST;
    const liftLook = () => releaseLook(targetId, latest.current.getTouch(), latest.current.nodes.find((n) => n.type === 'look')?.id);
    const turn = (now) => {
      frame = 0;
      const L = latest.current;
      const box = L.getFrame();
      const again = box && focused()
        && turnByStick(padState(), last ? now - last : 16, targetId, L.nodes, L.getTouch(), box.w, box.h, box, L.sensitivity);
      last = now;
      if (again) {
        frame = requestAnimationFrame(turn);
        return;
      }
      last = 0;
      // Lifted where it is, not put back in the middle first: a touch that only comes and goes there would be a tap in the game.
      away = setTimeout(liftLook, LOOK_AWAY_MS);
    };
    const play = (state) => {
      const L = latest.current;
      const box = L.getFrame();
      if (!box) return;
      handlePadInput(state, sent, targetId, L.nodes, L.getTouch(), box.w, box.h, box);
      sent = state;
    };
    const stop = subscribePad((state) => {
      if (!focused()) return;
      play(state);
      const look = latest.current.nodes.find((n) => n.type === 'look' && n.pad);
      const pushed = look && (look.pad === 'left' ? state.x || state.y : state.rx || state.ry);
      if (!pushed) return;
      clearTimeout(away);
      if (!frame) frame = requestAnimationFrame(turn);
    });
    return () => {
      stop();
      if (frame) cancelAnimationFrame(frame);
      clearTimeout(away);
      if (!isAtRest(sent)) play(REST);
      if (last || away) liftLook();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, route, targetId, canvasRef]);

  // A choice other than the real controller takes the one on the phone away; a window that only lost the focus keeps it.
  const wasNative = useRef(false);
  useEffect(() => {
    if (route === 'native') wasNative.current = true;
    else if (wasNative.current) {
      wasNative.current = false;
      latest.current.getTouch()?.padOff();
    }
  }, [route]);

  // Said by the window in front, where the player looks.
  useEffect(() => {
    if (!live) return undefined;
    return usePadStore.subscribe((now, before) => {
      if (now.connected?.id === before.connected?.id) return;
      if (now.connected) toast(t('pad.baglandi', { name: now.connected.name }));
      else toast(t('pad.koptu', { name: before.connected.name }));
    });
  }, [live]);

  return route;
}

export default usePad;
