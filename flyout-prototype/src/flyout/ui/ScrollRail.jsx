// Bölüm rayı — uzun bir bölümün (Pencere › Genel) kaydırma çubuğunun HEMEN SOLUNDA duran ince çizgiler.
// Her çizgi bir çapadır (`data-rail-anchor` taşıyan öğe). Üstüne gelince / klavyeyle odaklanınca tek satırlık etiket
// nereye gideceğini ve o ayarın şu anki değerini söyler; tıklayınca yumuşak kaydırmayla oraya gider.
//
// Yerleşim (panel kenarından piksel piksel): yüzen kaydırma çubuğu 2–5 px · ray çizgileri 6–14 px · kartlar 16 px'te başlar.
// Ray kaydırılan içeriğin İÇİNDE, yüksekliği 0 olan yapışkan bir taşıyıcıdadır; sekme gizlenince o da gizlenir.
// Çizgiler: 8 px'lik tek çizgi, `scaleX` ile kısaltılır (yalnız transform canlanır — proje kuralı).
//   · sıradan çapa 0.5 (4 px) · grup başı 0.75 (6 px) · okunan / üstüne gelinen 1 (8 px, koyu)
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../../lib/cn.js';
import { activeAnchorIndex } from '../model.js';
import { useFly } from '../store.js';

const PITCH = 7; // çizgi başına düşey adım (2 px çizgi + 5 px boşluk) — aynı zamanda tıklama yüksekliği
const GROUP_GAP = 6; // gruplar arası ek boşluk

/** Bir öğeyi raya çapa yapan öznitelikler. */
export const railAnchor = (label, group, value) => ({
  'data-rail-anchor': '',
  'data-rail-label': label,
  'data-rail-group': group,
  'data-rail-value': value ?? '',
});

export function ScrollRail({ contentRef, label = 'Bölümler' }) {
  const wrapRef = useRef(null);
  const btns = useRef([]);
  const [anchors, setAnchors] = useState([]);
  const [active, setActive] = useState(0);
  const [hover, setHover] = useState(null);
  const [top, setTop] = useState(0);
  const [visible, setVisible] = useState(false);
  const reducedPref = useReducedMotion();
  const reducedProto = useFly((s) => s.reducedMotion);
  const reduced = reducedPref || reducedProto;

  const paneOf = () => wrapRef.current?.closest('[data-scroll-pane]');
  const elements = () => [...(contentRef.current?.querySelectorAll('[data-rail-anchor]') ?? [])];

  // Çapaları oku; değerler değişince (data-rail-value) yeniden oku.
  useLayoutEffect(() => {
    const read = () =>
      setAnchors(
        elements().map((el, i, all) => ({
          label: el.dataset.railLabel,
          group: el.dataset.railGroup,
          value: el.dataset.railValue,
          groupStart: i === 0 || all[i - 1].dataset.railGroup !== el.dataset.railGroup,
        })),
      );
    read();
    if (!contentRef.current || typeof MutationObserver === 'undefined') return undefined;
    const mo = new MutationObserver(read);
    mo.observe(contentRef.current, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-rail-value', 'data-rail-label'] });
    return () => mo.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentRef]);

  // Düşey yer (görünür alanın ortası, yapışkan başlığın altında) + okunan çapa: kaydırma ve boyut değişiminde.
  const railHeight = anchors.length * PITCH + anchors.filter((a, i) => a.groupStart && i > 0).length * GROUP_GAP;
  useLayoutEffect(() => {
    const pane = paneOf();
    if (!pane) return undefined;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const pr = pane.getBoundingClientRect();
      const head = pane.querySelector('[data-sticky-head]');
      const headBottom = head ? Math.max(0, head.getBoundingClientRect().bottom - pr.top) : 0;
      const wrapTop = (wrapRef.current?.getBoundingClientRect().top ?? pr.top) - pr.top;
      const room = pane.clientHeight - headBottom;
      setTop(headBottom + Math.max(10, (room - railHeight) / 2) - wrapTop);
      setVisible(pane.scrollHeight - pane.clientHeight > 160 && room > railHeight + 20);
      const tops = elements().map((el) => el.getBoundingClientRect().top - pr.top);
      setActive(activeAnchorIndex(tops, headBottom + 12, pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 2));
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    pane.addEventListener('scroll', schedule, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    ro?.observe(pane);
    if (contentRef.current) ro?.observe(contentRef.current);
    return () => {
      pane.removeEventListener('scroll', schedule);
      ro?.disconnect();
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [railHeight]);

  const jump = (i) => {
    const pane = paneOf();
    const el = elements()[i];
    if (!pane || !el) return;
    const headH = pane.querySelector('[data-sticky-head]')?.offsetHeight ?? 0;
    const y = pane.scrollTop + el.getBoundingClientRect().top - pane.getBoundingClientRect().top - headH - 8;
    pane.scrollTo?.({ top: Math.max(0, y), behavior: reduced ? 'auto' : 'smooth' });
    // Varılan yer kısaca belirginleşir (yalnız opacity).
    el.animate?.([{ opacity: 0.4 }, { opacity: 1 }], { duration: 520, delay: reduced ? 0 : 260, easing: 'ease-out' });
  };

  // Her çizginin düşey merkezi (etiketin konumu için).
  const centers = [];
  let y = 0;
  anchors.forEach((a, i) => {
    if (a.groupStart && i > 0) y += GROUP_GAP;
    centers.push(y + PITCH / 2);
    y += PITCH;
  });

  const focusAt = (i) => {
    const n = (i + anchors.length) % anchors.length;
    btns.current[n]?.focus();
  };
  const onKeyDown = (e) => {
    const at = btns.current.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') focusAt(at + 1);
    else if (e.key === 'ArrowUp') focusAt(at - 1);
    else if (e.key === 'Home') focusAt(0);
    else if (e.key === 'End') focusAt(anchors.length - 1);
    else return;
    e.preventDefault();
  };

  const shown = hover != null ? anchors[hover] : null;

  return (
    <div ref={wrapRef} className="pointer-events-none sticky top-0 z-20 h-0">
      <AnimatePresence>
        {visible && anchors.length > 1 && (
          <motion.nav
            key="rail"
            aria-label={label}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.2 } }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
            onKeyDown={onKeyDown}
            onMouseLeave={() => setHover(null)}
            className="pointer-events-auto absolute -right-[10px] flex w-[9px] flex-col items-end"
            style={{ top }}
          >
            {anchors.map((a, i) => {
              const isActive = i === active;
              const lit = isActive || hover === i;
              const scale = lit ? 1 : a.groupStart ? 0.75 : 0.5;
              return (
                <button
                  key={`${a.group}-${a.label}`}
                  ref={(el) => (btns.current[i] = el)}
                  type="button"
                  tabIndex={i === Math.max(active, 0) ? 0 : -1}
                  aria-label={`Git: ${a.label} (${a.group})`}
                  aria-current={isActive ? 'location' : undefined}
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  onClick={() => jump(i)}
                  className={cn('flex w-[9px] shrink-0 items-center justify-end rounded-[2px] outline-none focus-visible:outline-1 focus-visible:outline-ring', a.groupStart && i > 0 && 'mt-[6px]')}
                  style={{ height: PITCH }}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'block h-[2px] w-2 origin-right rounded-full transition-[transform,opacity] duration-150 ease-out',
                      isActive ? 'bg-foreground' : 'bg-muted-foreground',
                    )}
                    style={{ transform: `scaleX(${scale})`, opacity: isActive ? 1 : hover === i ? 0.85 : a.groupStart ? 0.55 : 0.38 }}
                  />
                </button>
              );
            })}

            <AnimatePresence>
              {shown && (
                <motion.div
                  key="tip"
                  role="tooltip"
                  initial={{ opacity: 0, x: 4, y: centers[hover] }}
                  animate={{ opacity: 1, x: 0, y: centers[hover], transition: { duration: 0.12, ease: [0, 0, 0, 1] } }}
                  exit={{ opacity: 0, transition: { duration: 0.08 } }}
                  className="pointer-events-none absolute right-[calc(100%+10px)] top-0"
                >
                  <div className="relative -translate-y-1/2 whitespace-nowrap rounded-[6px] border border-border/80 bg-popover px-2.5 py-1.5 shadow-[0_8px_24px_-6px_rgb(0_0_0/0.25),0_1px_3px_rgb(0_0_0/0.08)]">
                    <p className="max-w-[210px] truncate text-[11.5px] font-semibold leading-4">{shown.label}</p>
                    <p className="max-w-[210px] truncate text-[10px] leading-[14px] text-muted-foreground">
                      {shown.group}
                      {shown.value ? ` · ${shown.value}` : ''}
                    </p>
                    <span
                      aria-hidden="true"
                      className="absolute -right-[4px] top-1/2 size-2 -translate-y-1/2 rotate-45 border-r border-t border-border/80 bg-popover"
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.nav>
        )}
      </AnimatePresence>
    </div>
  );
}
