// A switched off radio's page: one large button that turns it on, in the middle of the page, instead of a line of text over a hole.
// Under it, faded, what the phone already knows (saved networks, paired devices) once it has said so.
import React from 'react';
import { Power } from 'lucide-react';
import { t } from '../i18n/index.js';

export default function RadioOff({ title, label, onSwitch, names = [] }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-4 pb-10 text-center">
      <button
        type="button"
        aria-label={label}
        onClick={onSwitch}
        className="grid size-20 cursor-pointer place-items-center rounded-full bg-primary text-primary-foreground shadow-sm outline-none transition-transform duration-150 hover:scale-[1.03] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-95"
      >
        <Power className="size-8" strokeWidth={1.8} />
      </button>
      <p className="text-[15px] font-semibold tracking-[-0.01em]">{title} · {t('common.kapali_2')}</p>
      {names.length > 0 && (
        <ul className="flex max-w-full flex-wrap justify-center gap-1.5 opacity-60">
          {names.slice(0, 6).map((name) => <li key={name} className="max-w-[160px] truncate rounded-full bg-muted px-3 text-[11.5px] font-medium leading-7">{name}</li>)}
        </ul>
      )}
    </div>
  );
}
