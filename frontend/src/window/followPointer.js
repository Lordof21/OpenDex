// A drag of ours outside any OS window: the pointer is followed until it is let go. At most one `onMove` per screen frame (a fast mouse
// reports several times a frame, and each step writes the store), and the last place always arrives before `onEnd`.

/**
 * @param host      the window the drag happens in
 * @param onMove    (event) → the drag's next place
 * @param onEnd     () → let go
 * @param onCancel  () → taken away (a touch the system claimed): the drag did not happen
 * @returns stops following without calling either
 */
export function followPointer(host, { onMove, onEnd, onCancel = onEnd }) {
  let last = null;
  let raf = 0;
  const flush = () => {
    if (raf) host.cancelAnimationFrame(raf);
    raf = 0;
    const event = last;
    last = null;
    if (event) onMove(event);
  };
  const move = (event) => {
    last = event;
    if (!raf) raf = host.requestAnimationFrame(() => { raf = 0; flush(); });
  };
  const stop = () => {
    if (raf) host.cancelAnimationFrame(raf);
    raf = 0;
    host.removeEventListener('pointermove', move);
    host.removeEventListener('pointerup', up);
    host.removeEventListener('pointercancel', cancel);
  };
  const up = () => { flush(); stop(); onEnd(); };
  const cancel = () => { stop(); onCancel(); };
  host.addEventListener('pointermove', move);
  host.addEventListener('pointerup', up);
  host.addEventListener('pointercancel', cancel);
  return stop;
}
