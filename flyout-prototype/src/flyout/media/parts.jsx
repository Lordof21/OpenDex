// Medya parçaları — DeX'teki karşılıklarından BİREBİR (ölçüler flyout'a göre):
//   Equalizer       ← ui/media/Equalizer.jsx (CSS ile salınır, .media-eq)
//   MediaArt        ← ui/media/MediaArt.jsx (prototipte kapak, oturumun tonundan çizilir)
//   PlayPauseGlyph  ← media-center/Transport.jsx (üçgen ⇄ iki çubuk, CSS `d` geçişi)
//   Scrubber        ← ui/media/Scrubber.jsx (tıkla/sürükle, imleç süresi balonu, klavye ±5 sn tek seek, Esc iptal,
//                     toplam ⇄ kalan süre)
//   RouteChip       ← taskbar/RouteChip.jsx (tık: Telefon ⇄ Bilgisayar · basılı tut / sağ tık: üç seçenek)
import { AudioLines, Monitor } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { cn } from '../../lib/cn.js';
import { useFlyoutContext } from '../FlyoutContext.js';
import { PhoneSoundIcon } from '../icons.jsx';
import { useFly } from '../store.js';
import { formatTime, GLYPH_PAUSE, GLYPH_PLAY, percentOf, positionOf, ROUTES } from './mediaModel.js';

// ── Ortak saat: tek zamanlayıcı; yalnız medya bileşenleri 250 ms'de bir yeniden çizilir, dinleyen yoksa durur ──────
let now = Date.now();
let timer = null;
const listeners = new Set();
function subscribe(cb) {
  listeners.add(cb);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      listeners.forEach((l) => l());
    }, 250);
  }
  return () => {
    listeners.delete(cb);
    if (!listeners.size) {
      clearInterval(timer);
      timer = null;
    }
  };
}
export const useNow = () => useSyncExternalStore(subscribe, () => now);

export function useSessionClock(session) {
  const t = useNow();
  return { positionMs: positionOf(session, t), percent: percentOf(session, t), durationMs: session?.durationMs ?? 0 };
}

/** Kapaktan vurgu (DeX: kapak piksellerinden, açıklık L=0.6 sabit → iki temada ≥3:1). Prototipte kapak tonu `hue`. */
export const accentFor = (session) => (session ? `oklch(0.6 0.13 ${session.hue})` : null);
/** `.media-scope` elemanına verilecek öznitelikler. */
export const mediaScopeProps = (session) => (session ? { 'data-accent': 'on', style: { '--media-accent': accentFor(session) } } : {});

/** Kapak görüntüsü (prototip): oturumun tonundan iki ışıklı degrade — gerçek üründe telefondan gelen kapak görseli. */
export const coverBackground = (hue) =>
  `radial-gradient(110% 85% at 22% 18%, oklch(0.88 0.08 ${hue}) 0%, transparent 55%), radial-gradient(90% 80% at 85% 90%, oklch(0.32 0.09 ${hue + 50}) 0%, transparent 70%), linear-gradient(140deg, oklch(0.74 0.12 ${hue}), oklch(0.42 0.11 ${hue + 35}))`;

export function Equalizer({ playing = false, bars = 3, tone = 'ink', className }) {
  const BARS = [
    { duration: '0.95s', delay: '0s' },
    { duration: '0.72s', delay: '0.18s' },
    { duration: '1.1s', delay: '0.08s' },
    { duration: '0.84s', delay: '0.3s' },
  ];
  return (
    <span className={cn('media-eq inline-flex h-3 items-end gap-[2px]', className)} data-playing={playing ? 'true' : 'false'} aria-hidden="true">
      {BARS.slice(0, bars).map((bar, i) => (
        <span
          key={i}
          className={cn('media-eq-bar h-full w-[2.5px] rounded-full', tone === 'light' ? 'bg-scrim-foreground' : 'bg-[var(--media-ink)]')}
          style={{ animationDuration: bar.duration, animationDelay: bar.delay }}
        />
      ))}
    </span>
  );
}

/** Kapak (kare). Duraklayınca hafif söner (DeX: saturate/brightness; burada yalnız opacity — proje kuralı). */
export function MediaArt({ session, size, className, paused, children }) {
  return (
    <span
      className={cn('relative isolate grid shrink-0 place-items-center overflow-hidden ring-1 ring-foreground/10', className)}
      style={{ width: size, height: size }}
    >
      <span
        className={cn('absolute inset-0 transition-opacity duration-500', paused && 'opacity-[0.86]')}
        style={{ background: coverBackground(session.hue) }}
      />
      {children}
    </span>
  );
}

export function PlayPauseGlyph({ playing, className = 'size-[26px]' }) {
  const d = playing ? GLYPH_PAUSE : GLYPH_PLAY;
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        className="media-glyph-path"
        d={d}
        style={{ d: `path('${d}')` }}
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// ── Scrubber (DeX ui/media/Scrubber.jsx) ──────────────────────────────────────────────────────────────────────────
const KEY_STEP_MS = 5000;
const KEY_COMMIT_DELAY_MS = 280;
const SIZES = {
  // sm: düzende 10 px yer tutar, tıklama alanı ::before ile 22 px'e genişler (kart ve oturum satırı)
  sm: {
    hit: "h-2.5 before:absolute before:inset-x-0 before:-inset-y-[6px] before:content-['']",
    track: 'h-[3px] group-hover/scrub:h-[5px] group-focus-visible/scrub:h-[5px]',
    thumb: 'size-2.5',
  },
  // lg: afiş — ince iz (4 px) üzerine gelince 6 px, tıklama alanı 28 px
  lg: { hit: 'h-7', track: 'h-1 group-hover/scrub:h-1.5 group-focus-visible/scrub:h-1.5', thumb: 'size-3.5' },
};
const clamp = (v, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, v));

export function Scrubber({ session, label, size = 'lg', showTimes = false, className }) {
  const api = useFly.getState();
  const { percent, positionMs, durationMs } = useSessionClock(session);
  const trackRef = useRef(null);
  const keyTimer = useRef(null);
  const [drag, setDrag] = useState(null);
  const [hover, setHover] = useState(null);
  const [typed, setTyped] = useState(null);
  const [remaining, setRemaining] = useState(false);

  const seekable = durationMs > 0;
  const shown = clamp(drag ?? typed ?? percent);
  const preview = drag ?? hover;
  const dims = SIZES[size];
  const commit = useCallback((pct) => api.mediaSeek(session.id, (pct / 100) * durationMs), [api, session.id, durationMs]);

  useEffect(() => () => clearTimeout(keyTimer.current), []);

  const percentAt = (clientX) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return clamp(((clientX - rect.left) / rect.width) * 100);
  };
  const flushTyped = (value) => {
    clearTimeout(keyTimer.current);
    keyTimer.current = null;
    setTyped(null);
    commit(value);
  };
  const nudge = (next) => {
    const value = clamp(next);
    setTyped(value);
    clearTimeout(keyTimer.current);
    keyTimer.current = setTimeout(() => flushTyped(value), KEY_COMMIT_DELAY_MS);
  };

  const onPointerDown = (e) => {
    if (!seekable || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* jsdom */
    }
    trackRef.current?.focus({ preventScroll: true });
    setDrag(percentAt(e.clientX));
  };
  const onPointerMove = (e) => {
    if (!seekable) return;
    const value = percentAt(e.clientX);
    if (drag !== null) setDrag(value);
    else setHover(value);
  };
  const endDrag = (e, ok) => {
    if (drag === null) return;
    const value = ok ? percentAt(e.clientX) : null;
    setDrag(null);
    if (value !== null) commit(value);
  };
  const onKeyDown = (e) => {
    if (e.key === 'Escape' && drag !== null) {
      e.stopPropagation(); // önce sürükleme iptal olur, panel/görünüm kapanmaz
      setDrag(null);
      return;
    }
    if (!seekable) return;
    const base = typed ?? percent;
    const step = (KEY_STEP_MS / durationMs) * 100;
    const next = {
      ArrowRight: base + step,
      ArrowUp: base + step,
      ArrowLeft: base - step,
      ArrowDown: base - step,
      PageUp: base + 10,
      PageDown: base - 10,
      Home: 0,
      End: 100,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    nudge(next);
  };

  const elapsedMs = drag !== null || typed !== null ? (shown / 100) * durationMs : positionMs;
  const totalText = durationMs > 0 ? (remaining ? `-${formatTime(Math.max(0, durationMs - elapsedMs))}` : formatTime(durationMs)) : 'CANLI';
  const timeText = 'font-mono text-[11px] font-medium tabular-nums text-muted-foreground';

  return (
    <div className={cn(showTimes && cn('flex items-center gap-2.5', timeText), className)}>
      {showTimes && <span className={cn('w-10 shrink-0 text-right', drag !== null && 'font-semibold text-foreground')}>{formatTime(elapsedMs)}</span>}
      <div
        ref={trackRef}
        role="slider"
        tabIndex={seekable ? 0 : -1}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(shown)}
        aria-valuetext={`${formatTime(elapsedMs)} / ${formatTime(durationMs)}`}
        data-dragging={drag !== null ? 'true' : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endDrag(e, true)}
        onPointerCancel={(e) => endDrag(e, false)}
        onPointerLeave={() => setHover(null)}
        onKeyDown={onKeyDown}
        onBlur={() => typed !== null && flushTyped(typed)}
        className={cn(
          'group/scrub relative flex w-full touch-none select-none items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring',
          showTimes && 'min-w-0 flex-1',
          dims.hit,
          seekable ? 'cursor-pointer' : 'cursor-default',
        )}
      >
        <span className={cn('relative w-full overflow-hidden rounded-full bg-foreground/15 transition-[height] duration-150', dims.track)}>
          <span
            className={cn('absolute inset-y-0 left-0 rounded-full bg-[var(--media-ink)]', drag === null && 'transition-[width] duration-[250ms] ease-linear')}
            style={{ width: `${shown}%` }}
          />
        </span>
        {seekable && (
          <span
            className={cn(
              'pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--media-ink)] shadow-md transition-[opacity,transform] duration-150',
              dims.thumb,
              drag !== null
                ? 'scale-125 opacity-100 ring-4 ring-[var(--media-ink-soft)]'
                : 'opacity-0 group-hover/scrub:opacity-100 group-focus-visible/scrub:opacity-100',
            )}
            style={{ left: `${shown}%` }}
          />
        )}
        {seekable && preview !== null && (
          <span
            className="pointer-events-none absolute bottom-full z-10 mb-1 -translate-x-1/2 rounded-md border border-border/60 bg-popover px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-popover-foreground shadow-md"
            style={{ left: `clamp(22px, ${preview}%, calc(100% - 22px))` }}
          >
            {formatTime((preview / 100) * durationMs)}
          </span>
        )}
      </div>
      {showTimes &&
        (durationMs > 0 ? (
          <button
            type="button"
            onClick={() => setRemaining((r) => !r)}
            title={remaining ? 'Toplam süreyi göster' : 'Kalan süreyi göster'}
            aria-label={remaining ? 'Toplam süreyi göster' : 'Kalan süreyi göster'}
            className="w-10 shrink-0 rounded text-left transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {totalText}
          </button>
        ) : (
          <span className="w-10 shrink-0 text-left font-semibold text-[var(--media-ink)]">{totalText}</span>
        ))}
    </div>
  );
}

// ── RouteChip (DeX taskbar/RouteChip.jsx) ─────────────────────────────────────────────────────────────────────────
const ROUTE_ICON = { phone: PhoneSoundIcon, pc: Monitor, both: AudioLines };
const LONG_PRESS_MS = 450;

export function RouteChip({ session, className }) {
  const api = useFly.getState();
  const { openContextMenu } = useFlyoutContext();
  const pressTimer = useRef(null);
  const longFired = useRef(false);
  const Icon = ROUTE_ICON[session.route];
  const flipTo = session.route === 'phone' ? 'pc' : 'phone';

  const openMenu = (event) =>
    openContextMenu(
      event,
      [
        { heading: 'Ses nereden çalsın' },
        ...Object.entries(ROUTES).map(([value, r]) => ({
          id: value,
          label: r.short,
          icon: ROUTE_ICON[value],
          checked: session.route === value,
          onSelect: () => api.mediaRoute(session.id, value),
        })),
      ],
      'Ses yolu',
    );

  return (
    <button
      type="button"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        longFired.current = false;
        const target = e.currentTarget;
        const { clientX, clientY } = e;
        pressTimer.current = setTimeout(() => {
          longFired.current = true;
          openMenu({ preventDefault() {}, stopPropagation() {}, clientX, clientY, currentTarget: target });
        }, LONG_PRESS_MS);
      }}
      onPointerUp={() => clearTimeout(pressTimer.current)}
      onPointerLeave={() => clearTimeout(pressTimer.current)}
      onClick={() => {
        if (longFired.current) return;
        api.mediaRoute(session.id, flipTo);
      }}
      onContextMenu={openMenu}
      title={`${ROUTES[session.route].long} · tık: ${ROUTES[flipTo].short.toLocaleLowerCase('tr')} · basılı tut / sağ tık: seçenekler`}
      aria-label={`${ROUTES[session.route].long}. ${ROUTES[flipTo].short} yap`}
      aria-haspopup="menu"
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full text-[11px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <Icon className="size-3.5" strokeWidth={2} />
      {ROUTES[session.route].short}
    </button>
  );
}
