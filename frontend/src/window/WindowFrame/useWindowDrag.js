import { TASKBAR_H, clampDragY, modeOf, useWindowStore } from '../windowStore.js';

/** Dragging a window by its title bar: transform on the DOM node while the pointer moves, snap zones, one store commit on release. */
export function useWindowDrag({
  win, pipWindow, frameRef, dragRef, focusWindow, dragWindow, dragRestoreWindow, setIsDragging, setIsSettling,
}) {
  const onDragStart = (e) => {
    if (e.button !== 0 || pipWindow) return;
    const startMode = modeOf(win);
    if (startMode === 'fullscreen') return; // mutlak tam ekran sürüklenemez
    focusWindow(win.id);
    const elem = e.currentTarget;
    try {
      elem.setPointerCapture(e.pointerId);
    } catch {}
    dragRef.current = {
      x0: e.clientX,
      y0: e.clientY,
      wx: win.x ?? 80,
      wy: win.y ?? 60,
      dx: 0,
      dy: 0,
      // Kaplanmış / snap'li pencere: 4 px eşik aşılınca eski boyuta döner, imleç başlıktaki göreli konumunu korur.
      needsRestore: startMode === 'maximized' || startMode === 'snapped',
    };
    setIsDragging(true);

    const targetWindow = frameRef.current?.ownerDocument?.defaultView || window;
    document.body.style.userSelect = 'none';
    if (frameRef.current) {
      frameRef.current.style.willChange = 'transform';
      frameRef.current.style.transition = 'none';
    }

    let moveRaf = null;

    const onMove = (ev) => {
      const d = dragRef.current;
      if (!d) return;
      d.dx = ev.clientX - d.x0;
      d.dy = ev.clientY - d.y0;
      const clientX = ev.clientX;
      const clientY = ev.clientY;

      if (moveRaf) return;
      moveRaf = requestAnimationFrame(() => {
        moveRaf = null;
        const cur = dragRef.current;
        if (!cur || !frameRef.current) return;
        if (cur.needsRestore) {
          if (Math.hypot(cur.dx, cur.dy) < 4) return; // eşik altı: henüz bir sürükleme değil
          const box = dragRestoreWindow(win.id, { x: clientX, y: clientY });
          cur.needsRestore = false;
          if (box) {
            cur.wx = box.x;
            cur.wy = box.y;
            cur.x0 = clientX;
            cur.y0 = clientY;
            cur.dx = 0;
            cur.dy = 0;
          }
        }
        const y = clampDragY(cur.wy + cur.dy);
        frameRef.current.style.transform = `translate3d(${cur.wx + cur.dx}px, ${y}px, 0)`;

        // Real-time edge and corner snap zone detection (Windows 11 snap behavior)
        const currentSnap = useWindowStore.getState().snapSide;
        const vw = window.innerWidth;
        const vh = window.innerHeight - TASKBAR_H;

        const CORNER_DIST = 44;
        const EDGE_DIST = 22;
        const TOP_DIST = 16;

        let nextSnap = null;
        const isNearTop = clientY <= CORNER_DIST;
        const isNearBottom = clientY >= vh - CORNER_DIST;

        if (clientX <= CORNER_DIST && isNearTop) {
          nextSnap = 'tl';
        } else if (clientX >= vw - CORNER_DIST && isNearTop) {
          nextSnap = 'tr';
        } else if (clientX <= CORNER_DIST && isNearBottom) {
          nextSnap = 'bl';
        } else if (clientX >= vw - CORNER_DIST && isNearBottom) {
          nextSnap = 'br';
        } else if (clientY <= TOP_DIST) {
          nextSnap = 'top';
        } else if (clientX <= EDGE_DIST) {
          nextSnap = 'left';
        } else if (clientX >= vw - EDGE_DIST) {
          nextSnap = 'right';
        }

        if (nextSnap !== currentSnap) {
          useWindowStore.getState().setSnapSide(nextSnap);
        }
      });
    };

    const onUp = (ev) => {
      if (moveRaf) {
        cancelAnimationFrame(moveRaf);
        moveRaf = null;
      }
      document.body.style.userSelect = '';
      if (frameRef.current) {
        frameRef.current.style.willChange = '';
        frameRef.current.style.transition = '';
        frameRef.current.style.transform = '';
      }
      try {
        elem.releasePointerCapture(ev.pointerId);
      } catch {}
      elem.removeEventListener('pointermove', onMove);
      elem.removeEventListener('pointerup', onUp);
      elem.removeEventListener('pointercancel', onUp);
      targetWindow.removeEventListener('pointermove', onMove);
      targetWindow.removeEventListener('pointerup', onUp);
      targetWindow.removeEventListener('pointercancel', onUp);

      const d = dragRef.current;
      dragRef.current = null;
      setIsDragging(false);

      const activeSnap = useWindowStore.getState().snapSide;
      useWindowStore.getState().setSnapSide(null);

      if (activeSnap) {
        setIsSettling(true);
        useWindowStore.getState().snapWindowToSide(win.id, activeSnap);
      } else if (d && !d.needsRestore) {
        // needsRestore hâlâ true ⇒ eşik hiç aşılmadı (tıklama/çift tık): pencere yerinde kalır.
        setIsSettling(false);
        dragWindow(win.id, d.wx + d.dx, clampDragY(d.wy + d.dy));
      }
    };

    elem.addEventListener('pointermove', onMove);
    elem.addEventListener('pointerup', onUp);
    elem.addEventListener('pointercancel', onUp);
    targetWindow.addEventListener('pointermove', onMove);
    targetWindow.addEventListener('pointerup', onUp);
    targetWindow.addEventListener('pointercancel', onUp);
  };

  return onDragStart;
}
