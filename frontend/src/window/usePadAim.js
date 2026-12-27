// Which window the mouse pointer is over, and where, told to the backend: two fingers on the phone app's touchpad then become two
// fingers in that app instead of a mouse wheel (backend app/input/pad_hand.py). In the desktop and in the small window alike.
import { useEffect, useRef } from 'react';

const EVERY_MS = 40;            // the pointer rests before two fingers begin, so the last place is always there in time

/** Phone pixels in one CSS pixel, measured around the middle of the picture: beside it a place is pulled to its edge. */
export function scaleOf(canvas, getDeviceCoords) {
  const rect = canvas.getBoundingClientRect();
  const y = rect.top + rect.height / 2;
  const x = rect.left + rect.width / 2;
  const half = Math.min(100, rect.width / 8);
  if (!(half > 0)) return 1;
  const at = (clientX) => getDeviceCoords({ clientX, clientY: y }, canvas, rect).x;
  return (at(x + half) - at(x - half)) / (2 * half) || 1;
}

/** `enabled`: off while the pointer belongs to a game (mouse look) or to the layout editor. A layout alone is no reason: two fingers in
 *  YouTube scroll the same with and without one. */
export function usePadAim({ canvasRef, touchRef, getDeviceCoords, enabled = true, deps = [] }) {
  const latest = useRef(getDeviceCoords);
  latest.current = getDeviceCoords;
  const resting = useRef(null);       // where the pointer was when aiming was switched off: it may still lie there

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !enabled) return undefined;
    let timer = null;
    let place = null;
    const tell = () => {
      timer = null;
      const rect = canvas.getBoundingClientRect();
      const { x, y } = latest.current(place, canvas, rect);
      touchRef.current?.aim?.(x, y, scaleOf(canvas, latest.current));
    };
    const onMove = (event) => {
      if (event.pointerType === 'touch') return;
      const isFirst = place === null;
      place = { clientX: event.clientX, clientY: event.clientY };
      if (isFirst) tell();
      else if (timer === null) timer = setTimeout(tell, EVERY_MS);
    };
    const onLeave = () => {
      clearTimeout(timer);
      timer = null;
      if (place !== null) touchRef.current?.aimOff?.();
      place = null;
    };
    // What was switched off comes back without waiting for the mouse to move: two fingers do not move it.
    if (resting.current && canvas.matches(':hover')) {
      place = resting.current;
      tell();
    }
    resting.current = null;
    canvas.addEventListener('pointermove', onMove, { passive: true });
    canvas.addEventListener('pointerleave', onLeave);
    return () => {
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      const last = place;
      onLeave();
      resting.current = last;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ...deps]);
}
