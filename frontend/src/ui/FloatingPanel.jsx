// Yüzen panel kabuğu — bir düğmeye ya da sağ tık noktasına bağlanan, `document.body`'ye taşınan kart.
// ChoiceMenu'nun görsel dili (köşe 14, medya yüzeyi, 180 ms açılış) + çok bölümlü içerik için: içerik serbest, kabuk
// konumlandırmayı (menuPosition.js), kapanmayı (Esc / dışarı basış / pencere odak kaybı / yeniden boyut) ve odağı yönetir.
//
// `anchor` bir DOM öğesiyse, ona yapılan basış "dışarı basış" SAYILMAZ: düğmenin kendi tıklaması paneli açıp kapatır
// (aksi halde basış paneli kapatır, tıklama aynı anda yeniden açardı).

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { useDismiss } from '../lib/useDismiss.js';
import { Z_INDEX } from './zIndex.js';
import { cn } from '../lib/utils.js';
import { placeDropdown, placeFloating, limitBox, fitToBox, EDGE_PX } from './menuPosition.js';
import { EASE_OUT } from '../taskbar/media-center/choreography.js';

// `dropdown`: a list of choices under the control that opened it (menuPosition.placeDropdown) instead of a panel beside it.
export function FloatingPanel({ anchor, width = 296, boundary, dropdown = false, label, onClose, className, children, ...rest }) {
  const reduce = useReducedMotion();
  const ref = useRef(null);
  const [pos, setPos] = useState(null);
  // Panelin kalacağı kutu: `boundary()` bir DOMRect/dikdörtgen verir (örn. Workspace tuvali) → panel o PENCERENİN içinde
  // kalır, genişliği ona göre daralır, yüksekliği kutuyu aşmaz (içerik kaydırılır). Verilmezse tüm görünüm.
  const [fit, setFit] = useState(null);

  useLayoutEffect(() => {
    const box = limitBox(boundary?.() ?? null, window.innerWidth, window.innerHeight);
    setFit({ box, ...fitToBox(box, width) });
  }, [anchor, width, boundary]);

  // Genişlik/azami yükseklik işlendikten SONRA ölçülür: yükseklik içeriğin o genişlikteki gerçek yüksekliğidir.
  useLayoutEffect(() => {
    if (!fit) return;
    const size = { anchor, width: fit.width, vw: window.innerWidth, vh: window.innerHeight };
    setPos(dropdown
      ? placeDropdown({ ...size, height: ref.current?.scrollHeight || 0 })
      : placeFloating({ ...size, height: ref.current?.offsetHeight || 0, bounds: fit.box }));
  }, [fit, anchor, dropdown]);

  useDismiss(onClose, { inside: [ref, anchor], closeOn: ['blur', 'resize'] });

  useEffect(() => {
    if (!pos) return;
    ref.current?.focus?.({ preventScroll: true });
    // A choice that sits further down the list is brought into view.
    if (dropdown) ref.current?.querySelector('[aria-checked="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [pos !== null]); // eslint-disable-line react-hooks/exhaustive-deps -- yalnız ilk yerleşimde

  // A menu under (or over) its row is uncovered from the row's side and covered again: nothing in it is stretched.
  const upward = dropdown && pos && anchor?.getBoundingClientRect && pos.top < anchor.getBoundingClientRect().top;
  const covered = upward ? 'inset(100% 0 0 0 round 14px)' : 'inset(0 0 100% 0 round 14px)';
  const open = 'inset(0% 0 0% 0 round 14px)';
  const unfold = dropdown && !reduce;

  return createPortal(
    <div
      data-taskbar-portal=""
      className="media-scope fixed"
      style={{
        top: pos?.top ?? -9999,
        left: pos?.left ?? -9999,
        width: fit?.width ?? width,
        zIndex: Z_INDEX.flyoutDialog,
      }}
      // Panelin üstündeki sağ tık tarayıcı menüsünü açmasın; başlığa/pencereye ulaşmasın.
      onContextMenu={(event) => event.preventDefault()}
    >
      <motion.div
        ref={ref}
        role="dialog"
        aria-label={label}
        tabIndex={-1}
        initial={reduce ? { opacity: 0 } : unfold ? { opacity: 0, clipPath: covered } : { opacity: 0, y: -4, scale: 0.97 }}
        // A dropdown waits until it has its place, so it opens from the right edge.
        animate={unfold ? (pos ? { opacity: 1, clipPath: open } : { opacity: 0, clipPath: covered }) : { opacity: 1, y: 0, scale: 1 }}
        exit={reduce ? { opacity: 0, transition: { duration: 0.08 } } : { opacity: 0, clipPath: covered, transition: { duration: 0.16, ease: EASE_OUT } }}
        transition={{ duration: reduce ? 0.1 : unfold ? 0.24 : 0.18, ease: EASE_OUT }}
        style={{
          transformOrigin: `${pos?.originX ?? width / 2}px ${pos?.originY ?? 0}px`,
          maxHeight: pos?.maxHeight ?? fit?.maxHeight ?? `calc(100vh - ${EDGE_PX * 2}px)`,
        }}
        className={cn(
          'dex-scroll select-none overflow-y-auto overscroll-contain rounded-[14px] border border-taskbar-border/80 bg-[color:var(--media-surface)] p-1 text-popover-foreground shadow-window outline-none',
          className,
        )}
        {...rest}
      >
        {children}
      </motion.div>
    </div>,
    document.body,
  );
}

export default FloatingPanel;
