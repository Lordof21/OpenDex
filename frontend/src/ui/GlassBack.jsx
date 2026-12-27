// The way back, as on a phone: a round liquid-glass button at the top left (index.css `.liquid-glass`), floating over whatever is
// under it (a cover, a scrolling page) instead of owning a header bar.
import React from 'react';
import { ChevronLeft } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';

export function GlassBack({ onClick, label = t('flyout.geri'), className, ...rest }) {
  return (
    <button
      type="button"
      {...rest}
      aria-label={label}
      onClick={onClick}
      className={cn(
        'liquid-glass relative grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-foreground outline-none',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-90',
        className,
      )}
    >
      <ChevronLeft className="size-5 -translate-x-px" strokeWidth={2.2} />
    </button>
  );
}

export default GlassBack;
