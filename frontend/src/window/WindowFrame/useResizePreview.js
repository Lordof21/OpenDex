import { useCallback } from 'react';
import { chromeFor } from '../ResizeHandle.jsx';
import { devicePixelRatioSafe, exactFitDisplaySize, isDynamicFitMode, settingsForWindow } from '../windowStore.js';

/** The dashed ghost that follows a resize drag, and the size its badge shows. All DOM writes: no render per pointer move. */
export function useResizePreview({
  win, previewRef, previewLabelRef, previewCtxRef, setIsResizing, setIsSettling, setIsHeaderHovered,
}) {
  // Hayalet kutudaki rozet CSS pikseli DEĞİL, gerçek pikseli gösterir: dinamik sığdırmada telefonun çizeceği akış çözünürlüğü (video
  // kutusu × ekran ölçeği, 8'e hizalı — sürükleme bırakılınca istenen değer), diğer kiplerde pencerenin fiziksel boyutu. 125% Windows
  // ölçeğinde 1920 px'lik ekranda CSS genişliği 1536'dır; rozet eskiden bunu gösterip "tam genişlikte neden 1920 değil" dedirtiyordu.
  const previewText = useCallback((geo) => {
    const { win: current, settings: live } = previewCtxRef.current;
    const pixelRatio = devicePixelRatioSafe(live?.pixel_perfect_dpr ?? true);
    if (isDynamicFitMode(settingsForWindow(current, live)?.resolution_mode)) {
      const chrome = chromeFor(current);
      const fit = exactFitDisplaySize(geo.w - chrome.dw, geo.h - chrome.dh, { pixelRatio });
      if (fit) return `${fit.w} × ${fit.h}`;
    }
    return `${Math.round(geo.w * pixelRatio)} × ${Math.round(geo.h * pixelRatio)}`;
  }, []);

  // Resize callbacks for Smooth-style dashed preview tracking
  const handleResizeStart = useCallback((startGeo) => {
    setIsResizing(true);
    setIsSettling(false);
    setIsHeaderHovered(false);
    if (previewRef.current) {
      previewRef.current.style.width = `${startGeo.w}px`;
      previewRef.current.style.height = `${startGeo.h}px`;
      previewRef.current.style.transform = 'translate3d(0, 0, 0)';
    }
    if (previewLabelRef.current) {
      const labelText = previewText(startGeo);
      previewLabelRef.current.querySelector('.preview-dim-text')
        ? (previewLabelRef.current.querySelector('.preview-dim-text').textContent = labelText)
        : (previewLabelRef.current.textContent = labelText);
    }
  }, []);

  const handleResizeMove = useCallback((nextGeo) => {
    const curX = win.x ?? 80;
    const curY = win.y ?? 60;
    const dx = nextGeo.x !== undefined ? nextGeo.x - curX : 0;
    const dy = nextGeo.y !== undefined ? nextGeo.y - curY : 0;
    if (previewRef.current) {
      previewRef.current.style.width = `${nextGeo.w}px`;
      previewRef.current.style.height = `${nextGeo.h}px`;
      previewRef.current.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    }
    if (previewLabelRef.current) {
      const labelText = previewText(nextGeo);
      const textSpan = previewLabelRef.current.querySelector('.preview-dim-text');
      if (textSpan) {
        textSpan.textContent = labelText;
      } else {
        previewLabelRef.current.textContent = labelText;
      }
    }
  }, [win.x, win.y, previewText]);

  const handleResizeEnd = useCallback((_finalGeo) => {
    setIsResizing(false);
    // isSettling will trigger as soon as the first frame lands via onNewResolutionFrameArrived
  }, []);

  return { previewText, handleResizeStart, handleResizeMove, handleResizeEnd };
}
