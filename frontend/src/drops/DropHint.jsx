// What letting go will do, while files from Explorer are over OpenDeX.
import React from 'react';
import { Download } from 'lucide-react';
import { t } from '../i18n/index.js';

export default function DropHint({ over }) {
  if (!over) return null;
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-20 z-[300] flex justify-center px-4">
      <p className="flex h-12 items-center gap-2.5 rounded-full border border-border/70 bg-popover/95 p-[3px] pr-5 text-[12px] font-semibold text-popover-foreground shadow-window backdrop-blur">
        <span aria-hidden="true" className="grid size-10 place-items-center rounded-full bg-primary text-primary-foreground">
          <Download className="size-[18px]" strokeWidth={1.8} />
        </span>
        {t(over === 'window' ? 'drops.hint_window' : 'drops.hint_desktop')}
      </p>
    </div>
  );
}
