// The way back, as on a phone: a round frosted button at the top left, floating over whatever is under it (a cover, a
// scrolling page) instead of owning a header bar.
import React from 'react';
import { ChevronLeft } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';

export function GlassBack({ onClick, label = t('flyout.geri'), className }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        'grid size-9 shrink-0 cursor-pointer place-items-center rounded-full bg-background/60 text-foreground shadow-[0_2px_12px_rgba(0,0,0,0.16)] ring-1 ring-foreground/10 outline-none backdrop-blur-xl backdrop-saturate-150',
        'transition-[background-color,transform] duration-150 hover:bg-background/80 focus-visible:ring-2 focus-visible:ring-ring active:scale-90',
        className,
      )}
    >
      <ChevronLeft className="size-5 -translate-x-px" strokeWidth={2.2} />
    </button>
  );
}

export default GlassBack;
