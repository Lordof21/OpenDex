import { useRef, useEffect } from 'react';
import { REVEAL_HOLD_MS, useFastEdgeIntent } from '../pip/useFastEdgeReveal.js';
import { useHeaderHoverFailsafe } from '../useHeaderHoverFailsafe.js';
import {
  EDGE_DWELL_MS, EDGE_DWELL_PX, setContainerHeaderWins, useAnyTaskHeaderOpen, useContainerHeaderWins,
} from '../workspaceHeaderArbiter.js';

/** When an auto-hidden header opens and closes: hover, a fast move to the top edge, resting on a Workspace's top edge. */
export function useHeaderReveal({
  win, frameRef, dragRef, isResizing, isDragging, isHeaderHovered, setIsHeaderHovered, shouldAutoHideHeader,
}) {
  const headerTimerRef = useRef(null);
  const headerBoxRef = useRef(null);
  // A window that moves under a still cursor (layout picked from the maximize menu, reclaimed from the phone, resized) never sends `mouseleave`:
  // the open header is then closed by checking where the cursor really is (useHeaderHoverFailsafe).
  useHeaderHoverFailsafe({
    active: shouldAutoHideHeader && isHeaderHovered && !isResizing && !isDragging,
    elementRef: headerBoxRef,
    onClose: () => {
      if (headerTimerRef.current) clearTimeout(headerTimerRef.current);
      headerTimerRef.current = null;
      setIsHeaderHovered(false);
    },
  });

  const handleHeaderMouseEnter = () => {
    if (isResizing || isDragging || dragRef.current) return;
    if (headerTimerRef.current) {
      clearTimeout(headerTimerRef.current);
      headerTimerRef.current = null;
    }
    setIsHeaderHovered(true);
  };

  const handleHeaderMouseLeave = () => {
    if (isResizing || isDragging || dragRef.current) return;
    if (headerTimerRef.current) clearTimeout(headerTimerRef.current);
    headerTimerRef.current = setTimeout(() => {
      headerTimerRef.current = null;
      setIsHeaderHovered(false);
    }, 280);
  };

  // Üst kenardan açılan başlık NİYETE bağlıdır: imleç üst kenara HIZLICA çıkınca açılır; yavaşça yaklaşılırsa açılmaz (orada uygulamanın
  // kendi çubuğu olabilir). Açılınca imleç başlığa girmezse kısa bir süre sonra kapanır.
  // Inside a Workspace the most specific header wins: while a freeform task's header is open this window's own stays shut, and an
  // open one closes (workspaceHeaderArbiter.js) — a task at the top edge used to open both from one sweep of the cursor.
  const taskHeaderOpen = useAnyTaskHeaderOpen() && Boolean(win.isEcoWorkspace);
  const containerWins = useContainerHeaderWins();
  useEffect(() => {
    if (!taskHeaderOpen || !isHeaderHovered || containerWins) return;
    if (headerTimerRef.current) clearTimeout(headerTimerRef.current);
    headerTimerRef.current = null;
    setIsHeaderHovered(false);
  }, [taskHeaderOpen, isHeaderHovered, containerWins]);
  // A task maximized in the Workspace covers its top edge, so the header above could never be reached: the cursor RESTING on the top edge
  // for EDGE_DWELL_MS opens it and the task headers give way until it closes again (workspaceHeaderArbiter.js).
  const openHeaderRef = useRef(handleHeaderMouseEnter);
  openHeaderRef.current = handleHeaderMouseEnter;
  useEffect(() => {
    const el = frameRef.current;
    if (!el || !win.isEcoWorkspace || !shouldAutoHideHeader || isHeaderHovered || isResizing || isDragging) return undefined;
    let timer = null;
    const clear = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    const onMove = (event) => {
      const rect = el.getBoundingClientRect();
      const atEdge = event.clientY >= rect.top && event.clientY - rect.top <= EDGE_DWELL_PX
        && event.clientX >= rect.left && event.clientX <= rect.right;
      if (!atEdge) return clear();
      if (timer === null) {
        timer = setTimeout(() => {
          timer = null;
          setContainerHeaderWins(true);
          openHeaderRef.current();
        }, EDGE_DWELL_MS);
      }
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', clear);
    el.addEventListener('pointerdown', clear);
    return () => {
      clear();
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', clear);
      el.removeEventListener('pointerdown', clear);
    };
  }, [win.isEcoWorkspace, shouldAutoHideHeader, isHeaderHovered, isResizing, isDragging]);
  useEffect(() => {
    if (win.isEcoWorkspace && !isHeaderHovered) setContainerHeaderWins(false);
  }, [win.isEcoWorkspace, isHeaderHovered]);
  useFastEdgeIntent({
    enabled: shouldAutoHideHeader && !isHeaderHovered && !isResizing && !isDragging && !taskHeaderOpen,
    containerRef: frameRef,
    onIntent: () => {
      handleHeaderMouseEnter();
      headerTimerRef.current = setTimeout(() => {
        headerTimerRef.current = null;
        setIsHeaderHovered(false);
      }, REVEAL_HOLD_MS);   // en az 1 sn açık kalır (imlecin başlığa inmesine zaman); girilirse mouseenter bu sayacı iptal eder
    },
  });

  return { headerBoxRef, handleHeaderMouseEnter, handleHeaderMouseLeave };
}
