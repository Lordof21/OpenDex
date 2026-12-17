import React, { useState, useEffect, useRef } from 'react';


import { HOVER_CLOSE_DELAY_MS, previewOpenDelay } from '../taskbarModel.js';

/** The hover card of a taskbar button: which app it shows, where, and the intent delays for opening and closing it. */
export function useWindowPreview(surfaceRef) {
  const [previewApp, setPreviewApp] = useState(null);
  const [previewAnchorX, setPreviewAnchorX] = useState(null);
  const previewTimerRef = useRef(null);      // kartı KAPATAN gecikme (fare düğmeden kartın üstüne geçerken kapanmasın)
  const hoverOpenTimerRef = useRef(null);    // kartı AÇAN niyet gecikmesi (fare çubuğun üstünden geçerken kart yanıp sönmesin)
  const previewClosedAtRef = useRef(null);   // kartın en son kapandığı an: hemen ardından gelen komşuya geçiş gecikmesizdir

  useEffect(() => () => {
    if (previewTimerRef.current !== null) window.clearTimeout(previewTimerRef.current);
    if (hoverOpenTimerRef.current !== null) window.clearTimeout(hoverOpenTimerRef.current);
  }, []);

  // Kartın kapanış anı: hemen ardından başka düğmeye geçiş kartı gecikmesiz açar (previewOpenDelay).
  const lastPreviewRef = useRef(null);
  useEffect(() => {
    // Yalnız AÇIKTAN kapalıya geçiş "az önce kapandı" sayılır (ilk çizimdeki null bir kapanış değildir).
    if (lastPreviewRef.current !== null && previewApp === null) {
      previewClosedAtRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
    }
    lastPreviewRef.current = previewApp;
  }, [previewApp]);

  const clearHoverOpen = () => {
    if (hoverOpenTimerRef.current !== null) window.clearTimeout(hoverOpenTimerRef.current);
    hoverOpenTimerRef.current = null;
  };

  // Kartı hemen kapatır: bekleyen açma niyeti de iptal edilir (sürükleme başlarken, menü açılırken, pencere kapanırken).
  const closePreview = () => {
    if (previewTimerRef.current !== null) window.clearTimeout(previewTimerRef.current);
    previewTimerRef.current = null;
    clearHoverOpen();
    setPreviewApp(null);
  };

  // Üzerine gelme: ilk kart kısa bir niyet gecikmesiyle açılır; kart açıkken ya da az önce kapanmışken komşuya geçiş anında olur.
  // Klavye odağı (`immediate`) beklemez.
  const showPreview = (id, targetEl = null, { immediate = false } = {}) => {
    if (previewTimerRef.current !== null) window.clearTimeout(previewTimerRef.current);
    previewTimerRef.current = null;
    clearHoverOpen();
    if (surfaceRef.current !== null) return;
    const open = () => {
      if (surfaceRef.current !== null) return; // beklerken başka bir yüzey açıldı
      if (targetEl) {
        const rect = targetEl.getBoundingClientRect();
        setPreviewAnchorX(rect.left + rect.width / 2);
      }
      setPreviewApp(id);
    };
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const delay = previewOpenDelay({
      previewOpen: previewApp !== null,
      closedAgoMs: previewClosedAtRef.current === null ? null : nowMs - previewClosedAtRef.current,
      immediate,
    });
    if (delay === 0) open();
    else hoverOpenTimerRef.current = window.setTimeout(open, delay);
  };

  const schedulePreviewClose = (id) => {
    clearHoverOpen(); // fare kartı açılmadan ayrıldı: açılmasın
    if (previewTimerRef.current !== null) window.clearTimeout(previewTimerRef.current);
    previewTimerRef.current = window.setTimeout(() => {
      setPreviewApp((current) => (current === id ? null : current));
    }, HOVER_CLOSE_DELAY_MS);
  };

  return { previewApp, previewAnchorX, previewTimerRef, closePreview, showPreview, schedulePreviewClose };
}
