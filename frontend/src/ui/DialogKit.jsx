// The dialog kit: what every modal that is not a file-manager dialog is made of, so they all speak the tray panel's language.
//   InkBadge   a 40 px round disc, ink (the thing the dialog is about) or soft
//   DialogHead badge + title + a second line + the round close button
//   OptionRow  a card row with a 40 px disc, a title and what choosing it does; `ink` makes it the main answer
// Corners follow ui/rhythm.js: the dialog 24, a card 16, buttons and discs round. Buttons are ui/Button (round, 40 px at `lg`).
import React, { forwardRef } from 'react';
import { X } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { IconButton } from './IconButton.jsx';

/** Classes for the dialog's own card (ui/Dialog's `className`). */
export const DIALOG_CARD = 'overflow-hidden rounded-[24px]';
/** A card inside a dialog: a result, a notice, a group of rows. */
export const DIALOG_PANEL = 'rounded-2xl border border-border/70 bg-card shadow-xs';

const BADGE_TONE = {
  ink: 'bg-primary text-primary-foreground',
  soft: 'bg-muted text-foreground',
  danger: 'bg-destructive/12 text-destructive',
};

export function InkBadge({ icon: Icon, tone = 'ink', className, children }) {
  return (
    <span aria-hidden="true" className={cn('grid size-10 shrink-0 place-items-center rounded-full', BADGE_TONE[tone] || BADGE_TONE.ink, className)}>
      {children || (Icon && <Icon className="size-[18px]" strokeWidth={1.8} />)}
    </span>
  );
}

export function DialogHead({ icon, badge, title, subtitle, onClose, closeLabel, titleId, tone }) {
  return (
    <header className="flex shrink-0 select-none items-center gap-3 px-5 pb-3 pt-4">
      {badge || <InkBadge icon={icon} tone={tone} />}
      <div className="min-w-0 flex-1">
        <h2 id={titleId} className="truncate text-[15px] font-semibold leading-5 tracking-[-0.015em] text-foreground">{title}</h2>
        {subtitle && <p className="line-clamp-2 text-[11px] leading-4 text-muted-foreground">{subtitle}</p>}
      </div>
      {onClose && (
        <IconButton label={closeLabel || t('common.kapat')} size="sm" danger="close" tooltipPosition="bottom" tooltipAlign="end" onClick={onClose} shape="full">
          <X />
        </IconButton>
      )}
    </header>
  );
}

/** A choice that explains itself: disc · title · what it does. `ink`: the answer the dialog would like (a filled card). */
export const OptionRow = forwardRef(function OptionRow({ icon: Icon, title, hint, ink = false, trailing, className, ...props }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        'flex w-full cursor-pointer items-center gap-3 rounded-2xl border p-2 text-left outline-none transition-[background-color,transform] duration-150 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99] disabled:cursor-default disabled:opacity-60',
        ink ? 'border-transparent bg-primary text-primary-foreground hover:bg-primary/90' : 'border-border/70 bg-card shadow-xs hover:bg-accent/50',
        className,
      )}
      {...props}
    >
      {Icon && (
        <span aria-hidden="true" className={cn('grid size-10 shrink-0 place-items-center rounded-full', ink ? 'bg-primary-foreground/15' : 'bg-muted text-foreground')}>
          <Icon className="size-[18px]" strokeWidth={1.8} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-[12.5px] font-semibold leading-[17px] tracking-[-0.01em]">{title}</span>
        {hint && <span className={cn('block text-[10.5px] leading-snug', ink ? 'text-primary-foreground/75' : 'text-muted-foreground')}>{hint}</span>}
      </span>
      {trailing}
    </button>
  );
});
