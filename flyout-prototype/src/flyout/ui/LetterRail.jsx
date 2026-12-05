// A–Z harf rayı (iOS Uygulama Arşivi / Pixel hızlı kaydırıcısı) — harf başlıklarının yerine. Bölüm rayıyla (ScrollRail)
// aynı yerleşim: kaydırılan içeriğin İÇİNDE, yüksekliği 0 olan yapışkan taşıyıcı; sekme gizlenince o da gizlenir.
//   yer        panel kenarından 6–16 px (yüzen kaydırma çubuğu 2–5 px; satırlar 16 px'te başlar)
//   harfler    Türkçe alfabe; uygulaması olmayan harf soluk (tıklanınca sıradaki dolu harfe gider); okunan harf koyu
//   etkileşim  üzerine gel / sürükle → solda büyük harf balonu; tık ya da sürükleme o harfe atlar (anında, sürükleme
//              boyunca); klavye: raya Tab, ↑/↓ gez, ↵ git
// Çapalar: içerikte `data-letter-anchor="A"` taşıyan ilk öğe.
import { AnimatePresence, motion } from 'framer-motion';
import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../../lib/cn.js';
import { ALPHABET, letterTarget } from '../apps/appsModel.js';

export function LetterRail({ contentRef, label = 'Harfe git', version }) {
  const wrapRef = useRef(null);
  const railRef = useRef(null);
  const dragging = useRef(false);
  const [present, setPresent] = useState(() => new Set());
  const [active, setActive] = useState(null);
  const [hover, setHover] = useState(null);
  const [geo, setGeo] = useState({ top: 0, pitch: 12, compact: false, visible: false });

  const paneOf = () => wrapRef.current?.closest('[data-scroll-pane]');
  const anchors = () => [...(contentRef.current?.querySelectorAll('[data-letter-anchor]') ?? [])];
  // Yer yetmezse (çok kısa ekran) yalnız uygulaması olan harfler gösterilir.
  const letters = geo.compact ? ALPHABET.filter((l) => present.has(l)) : ALPHABET;

  useLayoutEffect(() => {
    const pane = paneOf();
    if (!pane) return undefined;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const els = anchors();
      setPresent((prev) => {
        const next = new Set(els.map((el) => el.dataset.letterAnchor));
        return prev.size === next.size && [...next].every((l) => prev.has(l)) ? prev : next;
      });
      const pr = pane.getBoundingClientRect();
      const head = pane.querySelector('[data-sticky-head]');
      const headBottom = head ? Math.max(0, head.getBoundingClientRect().bottom - pr.top) : 0;
      // Harf yüksekliği: yer yetiyorsa 12 px, sıkışırsa 10 px; o da yetmezse yalnız dolu harfler (12 px).
      const room = pane.clientHeight - headBottom - 16;
      const full = ALPHABET.length;
      const pitch = room >= full * 12 ? 12 : room >= full * 10 ? 10 : 12;
      const compact = room < full * 10;
      const railH = (compact ? els.length : full) * pitch;
      const wrapTop = (wrapRef.current?.getBoundingClientRect().top ?? pr.top) - pr.top;
      setGeo({
        top: headBottom + Math.max(8, (pane.clientHeight - headBottom - railH) / 2) - wrapTop,
        pitch,
        compact,
        visible: els.length > 1 && pane.scrollHeight - pane.clientHeight > 120,
      });
      // Okunan harf: üst kenarı başlık çizgisini geçmiş son çapa (liste henüz görünmüyorsa yok).
      let current = null;
      for (const el of els) if (el.getBoundingClientRect().top - pr.top <= headBottom + 8) current = el.dataset.letterAnchor;
      setActive(current);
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
  }, [version]);

  const jump = (letter) => {
    const target = letterTarget(letter, present);
    const pane = paneOf();
    const el = anchors().find((a) => a.dataset.letterAnchor === target);
    if (!pane || !el) return;
    const headH = pane.querySelector('[data-sticky-head]')?.offsetHeight ?? 0;
    pane.scrollTop = pane.scrollTop + el.getBoundingClientRect().top - pane.getBoundingClientRect().top - headH - 4;
  };

  const letterAtY = (clientY) => {
    const rect = railRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const i = Math.floor((clientY - rect.top) / geo.pitch);
    return letters[Math.max(0, Math.min(letters.length - 1, i))];
  };

  const onKeyDown = (e) => {
    const btns = [...(railRef.current?.querySelectorAll('button') ?? [])];
    const at = btns.indexOf(document.activeElement);
    const go = (i) => btns[(i + btns.length) % btns.length]?.focus();
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const hoverIndex = hover ? letters.indexOf(hover) : -1;

  return (
    <div ref={wrapRef} className="pointer-events-none sticky top-0 z-20 h-0">
      <AnimatePresence>
        {geo.visible && (
          <motion.nav
            key="letters"
            ref={railRef}
            aria-label={label}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.2 } }}
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
            onKeyDown={onKeyDown}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              dragging.current = true;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              const l = letterAtY(e.clientY);
              setHover(l);
              if (l) jump(l);
            }}
            onPointerMove={(e) => {
              const l = letterAtY(e.clientY);
              if (l !== hover) setHover(l);
              if (dragging.current && l) jump(l);
            }}
            onPointerUp={() => (dragging.current = false)}
            onPointerCancel={() => (dragging.current = false)}
            onMouseLeave={() => !dragging.current && setHover(null)}
            className="pointer-events-auto absolute -right-[10px] flex w-[10px] touch-none select-none flex-col items-center"
            style={{ top: geo.top }}
          >
            {letters.map((l) => {
              const has = present.has(l);
              const isActive = l === active;
              return (
                <button
                  key={l}
                  type="button"
                  tabIndex={l === (active ?? letters.find((x) => present.has(x))) ? 0 : -1}
                  aria-label={has ? `${l} harfine git` : `${l} harfinde uygulama yok`}
                  aria-current={isActive ? 'location' : undefined}
                  onFocus={() => setHover(l)}
                  onBlur={() => setHover(null)}
                  onClick={(e) => e.detail === 0 && jump(l)} // fare zaten pointerdown'da atladı; burada yalnız klavye (↵)
                  className={cn(
                    'grid w-[10px] shrink-0 place-items-center rounded-[3px] text-[8.5px] font-bold leading-none outline-none transition-[transform,color] duration-100 focus-visible:outline-1 focus-visible:outline-ring',
                    isActive ? 'scale-110 text-foreground' : has ? 'text-foreground/55 hover:text-foreground' : 'text-muted-foreground/30',
                  )}
                  style={{ height: geo.pitch }}
                >
                  {l}
                </button>
              );
            })}

            <AnimatePresence>
              {hover && (
                <motion.div
                  key="bubble"
                  role="tooltip"
                  initial={{ opacity: 0, x: 4, y: hoverIndex * geo.pitch + geo.pitch / 2 }}
                  animate={{ opacity: 1, x: 0, y: hoverIndex * geo.pitch + geo.pitch / 2, transition: { duration: 0.1, ease: [0, 0, 0, 1] } }}
                  exit={{ opacity: 0, transition: { duration: 0.08 } }}
                  className="pointer-events-none absolute right-[calc(100%+10px)] top-0"
                >
                  <div
                    className={cn(
                      'grid size-9 -translate-y-1/2 place-items-center rounded-[8px] border border-border/80 bg-popover text-[17px] font-bold shadow-[0_8px_24px_-6px_rgb(0_0_0/0.25),0_1px_3px_rgb(0_0_0/0.08)]',
                      present.has(hover) ? 'text-foreground' : 'text-muted-foreground/50',
                    )}
                  >
                    {hover}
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
