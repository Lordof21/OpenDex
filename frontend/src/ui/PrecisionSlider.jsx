import { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Minus, Plus, Sparkles, Check } from 'lucide-react';
import { cn } from '../lib/utils';
import { useRelativeDrag } from './useRelativeDrag.js';
import { t as tt } from '../i18n/index.js';

const HOLD_DELAY_MS = 300;
const HOLD_REPEAT_MS = 75;

/**
 * Hassas kaydırıcı. Yalnız TUTAMAÇ sürüklenir (boş track tıklaması bir şey yapmaz — `useRelativeDrag`).
 *
 *  - `onChange(v)`: her adımda; etiket / önizleme içindir.
 *  - `onCommit(v)`: jest bitince TEK kez (bırakma, klavye/düğme dizisinin sonu); gerçek uygulama BURADA yapılır.
 *    Esc / iptal → eski değere döner, commit çağrılmaz.
 */
export function PrecisionSlider({
  value,
  min = 0,
  max = 100,
  step = 1,
  auto = false,
  onChange,
  onCommit,
  onAuto,
  label,
  unit = '',
  ticks = [],
  className,
  showButtons = true,
  autoLabel = tt('common.oto'),
  autoSuffix,
  autoHint,
  onAutoContextMenu,
  holdoffMs = 0,
}) {
  const [isHovered, setIsHovered] = useState(false);
  const holdRef = useRef({ timer: null, interval: null });

  const { trackRef, value: shown, percentage, isDragging, nudge, settle, sliderProps } = useRelativeDrag({
    value,
    min,
    max,
    step,
    onChange,
    onCommit,
    holdoffMs,
  });
  // The value bubble: centred on the knob, leaning inwards within 12 % of either end.
  const bubbleX = percentage > 88 ? 'calc(-100% + 9px)' : percentage < 12 ? '-9px' : '-50%';

  const clearHoldTimers = useCallback(() => {
    if (holdRef.current.timer) clearTimeout(holdRef.current.timer);
    if (holdRef.current.interval) clearInterval(holdRef.current.interval);
    holdRef.current = { timer: null, interval: null };
  }, []);

  // Basılı tutma: ilk adım hemen, sonra tekrar. Bırakınca biriken değişiklik TEK commit olur.
  const startHold = (dir) => {
    clearHoldTimers();
    if (!nudge(dir)) return;
    holdRef.current.timer = setTimeout(() => {
      holdRef.current.interval = setInterval(() => {
        if (!nudge(dir)) clearHoldTimers(); // sınıra gelindi (düğme disabled olunca pointerup gelmeyebilir)
      }, HOLD_REPEAT_MS);
    }, HOLD_DELAY_MS);
  };

  const stopHold = () => {
    clearHoldTimers();
    settle();
  };

  useEffect(() => clearHoldTimers, [clearHoldTimers]);

  const holdButtonProps = (dir) => ({
    onPointerDown: () => startHold(dir),
    onPointerUp: stopHold,
    onPointerLeave: stopHold,
    onPointerCancel: stopHold,
    // Odak kaydırıcıda kalsın: klavye ok tuşları düğmeye basıldıktan sonra da çalışır.
    onMouseDown: (e) => e.preventDefault(),
  });

  return (
    <div className={cn('select-none', className)}>
      <div className="flex items-center gap-2">
        {onAuto && (
          <button
            type="button"
            onClick={onAuto}
            onContextMenu={onAutoContextMenu}
            aria-pressed={auto}
            aria-haspopup={onAutoContextMenu ? 'menu' : undefined}
            {...(autoHint ? { 'data-tooltip': autoHint } : null)}
            className={cn(
              'flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold transition-[background-color,color,transform] duration-150 cursor-pointer active:scale-95 outline-none focus-visible:ring-2 focus-visible:ring-ring',
              auto
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted text-muted-foreground hover:bg-accent hover:text-foreground'
            )}
          >
            {auto ? <Check className="size-3.5" strokeWidth={2.5} /> : <Sparkles className="size-3.5" strokeWidth={2} />}
            {autoLabel}
            {autoSuffix && <span className="text-[10px] font-medium opacity-80">· {autoSuffix}</span>}
          </button>
        )}

        {showButtons && (
          <button
            type="button"
            {...holdButtonProps(-1)}
            disabled={shown <= min}
            aria-label={tt('ui.degeri_azalt')}
            className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground transition-[background-color,color,transform] duration-150 hover:bg-accent hover:text-foreground active:scale-90 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
          >
            <Minus className="size-3.5" strokeWidth={2.5} />
          </button>
        )}

        {/* Precision Interactive Track — yalnız tutamaç yakalanır */}
        <div
          ref={trackRef}
          {...sliderProps}
          onMouseEnter={() => setIsHovered(true)}
          onMouseLeave={() => setIsHovered(false)}
          aria-label={label}
          aria-valuetext={unit ? `${shown} ${unit}` : String(shown)}
          className="relative flex h-8 flex-1 touch-none items-center outline-none group py-1"
        >
          {/* Background Track */}
          <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted">
            {/* Active Level Bar */}
            <div
              className={cn(
                'absolute inset-y-0 left-0 rounded-full transition-[width]',
                auto ? 'bg-primary/45' : 'bg-primary',
                isDragging ? 'duration-0' : 'duration-150'
              )}
              style={{ width: `${percentage}%` }}
            />

            {/* Optional Tick Markers */}
            {ticks?.length > 0 &&
              ticks.map((t) => {
                const tickPct = ((t - min) / (max - min)) * 100;
                if (tickPct <= 0 || tickPct >= 100) return null;
                const isPassed = shown >= t;
                return (
                  <div
                    key={t}
                    className={cn(
                      'absolute top-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full pointer-events-none',
                      isPassed ? 'bg-primary-foreground/60' : 'bg-muted-foreground/35'
                    )}
                    style={{ left: `${tickPct}%` }}
                  />
                );
              })}
          </div>

          {/* Precision Thumb Knob — tek sürüklenebilir parça */}
          <div
            data-slider-thumb=""
            className={cn(
              'absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 flex items-center justify-center',
              isDragging ? 'scale-110 cursor-grabbing' : isHovered ? 'scale-105 cursor-grab' : 'scale-100 cursor-grab',
              'transition-transform duration-100'
            )}
            style={{ left: `${percentage}%` }}
          >
            {/* Knob visual circle */}
            <div
              className={cn(
                'size-[18px] rounded-full border-2 bg-card shadow-[0_1px_4px_var(--window-shadow-tight)] transition-[box-shadow,border-color]',
                auto ? 'border-muted-foreground' : 'border-primary',
                isDragging
                  ? 'shadow-[0_0_0_5px_color-mix(in_oklab,var(--primary)_18%,transparent)]'
                  : 'group-focus-visible:shadow-[0_0_0_4px_color-mix(in_oklab,var(--ring)_30%,transparent)]'
              )}
            />

            {/* Floating Live Value Tooltip Pill during drag/hover */}
            <AnimatePresence>
              {(isDragging || isHovered) && (
                // Centred over the knob, but never past the track's ends (it was cut off, and scrolled its box sideways, at the far
                // right): near an end it leans inwards. `x` lives in the animation, a translate class would be overwritten by it.
                <motion.div
                  initial={{ opacity: 0, y: 4, scale: 0.85, x: bubbleX }}
                  animate={{ opacity: 1, y: -8, scale: 1, x: bubbleX }}
                  exit={{ opacity: 0, y: 4, scale: 0.85, x: bubbleX }}
                  transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                  data-testid="precision-bubble"
                  className="absolute bottom-full left-1/2 pointer-events-none whitespace-nowrap rounded-full bg-primary px-2 text-[11px] font-semibold leading-5 tabular-nums text-primary-foreground shadow-md"
                >
                  {shown} {unit}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {showButtons && (
          <button
            type="button"
            {...holdButtonProps(1)}
            disabled={shown >= max}
            aria-label={tt('ui.degeri_artir')}
            className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground transition-[background-color,color,transform] duration-150 hover:bg-accent hover:text-foreground active:scale-90 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
          >
            <Plus className="size-3.5" strokeWidth={2.5} />
          </button>
        )}
      </div>
    </div>
  );
}
