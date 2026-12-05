// Kaydırma alanı — Windows 11 tarzı YÜZEN ince kaydırma çubuğu. Sistem çubuğu gizlidir, yer kaplamaz: içerik iki yandan
// birebir 16 px kalır (piksel simetri). Çubuk yalnız kaydırırken / üstüne gelince görünür; sürüklenebilir.
// Yapışkan başlıklar (`data-sticky-head`) dururken zeminsizdir; altlarından içerik geçince `data-stuck="true"` alır.
//
// PERFORMANS (gecikmeli kaydırma düzeltmesi): çubuğun konumu her karede `transform` ile yazılır ve O ÖĞEDE HİÇBİR
// transform geçişi yoktur (eskiden 150 ms'lik geçiş çubuğu içeriğin arkasından sürüklüyordu). Hover kalınlaşması ayrı
// iç öğede. Ölçümler rAF ile kareye bir kez yapılır; kaydırma sırasında React yeniden çizilmez.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { cn } from '../../lib/cn.js';

const MIN_THUMB = 28;
const INSET = 4; // çubuğun üst/alt boşluğu

export const ScrollArea = forwardRef(function ScrollArea({ className, children, ...rest }, ref) {
  const scrollRef = useRef(null);
  const thumbRef = useRef(null);
  const hideTimer = useRef(0);
  const raf = useRef(0);
  const drag = useRef(null);
  const visibleRef = useRef(false);
  const [hot, setHot] = useState(false);
  const [scrollable, setScrollable] = useState(false);

  useImperativeHandle(ref, () => scrollRef.current);

  const measure = useCallback(() => {
    raf.current = 0;
    const el = scrollRef.current;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    const can = scrollHeight > clientHeight + 1;
    setScrollable((prev) => (prev === can ? prev : can));
    const thumb = thumbRef.current;
    if (can && thumb) {
      const track = clientHeight - INSET * 2;
      const h = Math.max(MIN_THUMB, (clientHeight / scrollHeight) * track);
      const y = INSET + (scrollTop / (scrollHeight - clientHeight)) * (track - h);
      thumb.style.height = `${h}px`;
      thumb.style.transform = `translate3d(0, ${y}px, 0)`;
    }
    const top = el.getBoundingClientRect().top;
    el.querySelectorAll('[data-sticky-head]').forEach((head) => {
      const stuck = String(scrollTop > 0 && head.getBoundingClientRect().top - top <= 0.5);
      if (head.dataset.stuck !== stuck) head.dataset.stuck = stuck;
    });
  }, []);

  const schedule = useCallback(() => {
    if (!raf.current) raf.current = requestAnimationFrame(measure);
  }, [measure]);

  // Görünürlük DOM'a doğrudan yazılır (kaydırırken React çizimi yok).
  const setVisible = (on) => {
    visibleRef.current = on;
    if (thumbRef.current) thumbRef.current.dataset.visible = String(on);
  };
  const flash = () => {
    if (!visibleRef.current) setVisible(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => !drag.current && setVisible(false), 900);
  };

  useEffect(() => {
    measure();
    const el = scrollRef.current;
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    ro?.observe(el);
    if (el.firstElementChild) ro?.observe(el.firstElementChild);
    return () => {
      ro?.disconnect();
      cancelAnimationFrame(raf.current);
      clearTimeout(hideTimer.current);
    };
  }, [measure, schedule]);

  // Çubuk ilk göründüğünde konumunu hemen alsın.
  useEffect(() => {
    if (scrollable) measure();
  }, [scrollable, measure]);

  const onThumbDown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { y: e.clientY, top: scrollRef.current.scrollTop };
    setVisible(true);
  };
  const onThumbMove = (e) => {
    if (!drag.current) return;
    const el = scrollRef.current;
    const track = el.clientHeight - INSET * 2;
    const h = thumbRef.current?.offsetHeight ?? MIN_THUMB;
    const ratio = (el.scrollHeight - el.clientHeight) / Math.max(1, track - h);
    el.scrollTop = drag.current.top + (e.clientY - drag.current.y) * ratio;
  };
  const onThumbUp = () => {
    drag.current = null;
    flash();
  };

  return (
    <div className="relative h-full" onMouseEnter={() => setHot(true)} onMouseLeave={() => setHot(false)}>
      <div
        ref={scrollRef}
        data-scroll-pane
        onScroll={() => {
          schedule();
          flash();
        }}
        className={cn('fly-scroll h-full overflow-y-auto overflow-x-hidden overscroll-contain', className)}
        {...rest}
      >
        {children}
      </div>
      {scrollable && (
        <div
          ref={thumbRef}
          aria-hidden="true"
          data-visible="false"
          data-hot={String(hot)}
          onPointerDown={onThumbDown}
          onPointerMove={onThumbMove}
          onPointerUp={onThumbUp}
          onPointerCancel={onThumbUp}
          // Konum: transform (geçişsiz). Görünürlük: yalnız opacity geçişi.
          className="fly-thumb group/thumb absolute right-[2px] top-0 z-30 w-[6px] cursor-default will-change-transform"
        >
          <span className="ml-auto block h-full w-[3px] origin-right rounded-full bg-muted-foreground transition-transform duration-150 group-hover/thumb:scale-x-[1.67]" />
        </div>
      )}
    </div>
  );
});
