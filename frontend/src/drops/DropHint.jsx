// What letting go will do, while files from Explorer are over OpenDeX.
import React from 'react';
import { t } from '../i18n/index.js';

export default function DropHint({ over }) {
  if (!over) return null;
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-20 z-[300] flex justify-center px-4">
      <p className="rounded-full border border-border bg-popover/95 px-4 py-2 text-[12px] font-medium text-popover-foreground shadow-window backdrop-blur">
        {t(over === 'window' ? 'drops.hint_window' : 'drops.hint_desktop')}
      </p>
    </div>
  );
}
