// The Window tab's opening sections and tiles. A closed section shows its value in an ink pill; opening it, the pill and the
// text travel to where they live in the open body (framer shared layout: same `layoutId` in both places). Backgrounds are
// their own layer, so growing and shrinking never squashes text.
import React from 'react';
import { motion } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import { cn } from '../lib/utils.js';

export const SPRING = { type: 'spring', stiffness: 420, damping: 40, mass: 0.8 };
/** What appears with an opening section (not what travels into it): once there is room for it. */
export const REVEAL = { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.18, delay: 0.1 } };

/** `fit`: the open section is as tall as its content (a list of sections); otherwise it fills what is left. */
/** `action`: a button that belongs to the header (beside it, never inside the header's own button). `commands`: a pair of
 *  buttons in the header (cancel / apply), in place of the chevron — they cost no height. */
export function Section({ id, icon: Icon, title, open, onOpen, value, fixed, fit, action, commands, children }) {
  const Head = fixed ? motion.div : motion.button;
  return (
    <motion.section layout="position" aria-label={title} className={cn('relative flex flex-col', open && !fit ? 'min-h-0 flex-1' : 'shrink-0')}>
      <motion.span
        layout
        aria-hidden="true"
        className="absolute inset-0 bg-card"
        style={{ borderRadius: 16, boxShadow: 'inset 0 0 0 1px var(--border)' }}
      />
      <Head
        layout="position"
        {...(fixed ? {} : { type: 'button', 'data-section': id, 'aria-expanded': open, onClick: onOpen })}
        className={cn('relative flex w-full shrink-0 items-center gap-2 rounded-2xl px-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring', fit ? 'h-11 cursor-pointer' : 'h-12', !fixed && !open && 'cursor-pointer', action && 'pr-11', commands && 'pr-[156px]')}
      >
        {Icon && <Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />}
        <span className={cn('min-w-0 flex-1 font-semibold tracking-[-0.01em]', fit ? 'line-clamp-2 text-[12px] leading-[15px]' : 'truncate text-[12.5px]')}>{title}</span>
        {!open && value}
        {!fixed && !commands && <ChevronDown className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform duration-200', open && 'rotate-180')} />}
      </Head>
      {action && <span className="absolute right-3 top-3 grid place-items-center">{action}</span>}
      {commands && <span className="absolute right-2.5 top-2.5 z-10 flex gap-1.5">{commands}</span>}
      {open && <div className="relative flex min-h-0 flex-1 flex-col gap-2 px-2.5 pb-2.5">{children}</div>}
    </motion.section>
  );
}

/** The ink behind a value: a pill when closed, the block or the chosen tile when open. */
export function Ink({ id, radius }) {
  return <motion.span layoutId={id} aria-hidden="true" className="absolute inset-0 bg-primary" style={{ borderRadius: radius }} />;
}

/** `textClass`: the text's size and line height must give the same box shape as where it travels, or it stretches on the way. */
export function Pill({ inkId, textId, iconId, icon: Icon, children, unit, textClass }) {
  return (
    <span className={cn('relative flex h-7 shrink-0 items-center gap-1.5 pr-3 text-primary-foreground', Icon ? 'pl-2.5' : 'pl-3')}>
      <Ink id={inkId} radius={14} />
      {Icon && <motion.span layoutId={iconId} className="relative flex"><Icon className="size-3.5 shrink-0" strokeWidth={1.9} /></motion.span>}
      <motion.span layoutId={textId} className={cn('relative inline-block font-semibold tabular-nums', textClass)}>{children}</motion.span>
      {unit && <span className="relative text-[11px] font-semibold leading-none opacity-60">{unit}</span>}
    </span>
  );
}

/** One choice: icon and name. `iconId`/`textId` let both travel to and from the closed section's pill. `looking`: this way is
 *  only being looked at (outlined), not in force (ink). `onHover(true|false)`: the pointer or the focus is on it (the
 *  section can say what it would do). `unavailable`: it cannot be chosen, but can still be pointed at to learn why. */
export function Tile({ icon: Icon, name, chosen, onClick, inkId, textId, iconId, label, disabled = false, unavailable = false, looking = false, onHover }) {
  const hover = onHover
    ? { onPointerEnter: () => onHover(true), onPointerLeave: () => onHover(false), onFocus: () => onHover(true), onBlur: () => onHover(false) }
    : {};
  return (
    <button
      type="button"
      aria-pressed={Boolean(chosen)}
      aria-label={label}
      title={label}
      disabled={disabled}
      aria-disabled={unavailable || undefined}
      onClick={unavailable ? undefined : onClick}
      {...hover}
      // The chosen tile sits above its neighbours, so its ink travels over them whichever way it goes.
      className={cn('group relative flex h-11 min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl px-1 outline-none transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] disabled:cursor-default disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:active:scale-100', unavailable && !chosen && 'opacity-50', chosen ? 'z-10' : 'z-0')}
    >
      <motion.span {...REVEAL} aria-hidden="true" className="absolute inset-0 rounded-xl bg-muted transition-colors group-hover:bg-accent group-disabled:bg-muted" />
      {chosen && <Ink id={inkId} radius={12} />}
      {looking && <motion.span {...REVEAL} aria-hidden="true" className="absolute inset-0 rounded-xl ring-2 ring-inset ring-primary" />}
      {Icon && (
        <motion.span layoutId={iconId} {...(chosen ? {} : REVEAL)} className={cn('relative flex leading-none', chosen ? 'text-primary-foreground' : 'text-foreground')}>
          <Icon className="size-3.5 shrink-0" strokeWidth={1.9} />
        </motion.span>
      )}
      <motion.span
        layoutId={textId}
        {...(chosen ? {} : REVEAL)}
        className={cn('relative block max-w-full truncate text-[11.5px] font-semibold leading-[14px]', chosen ? 'text-primary-foreground' : 'text-foreground')}
      >
        {name}
      </motion.span>
    </button>
  );
}
