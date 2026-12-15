// The top of a sub-screen: the floating back button, the title beside it, one action. No bar and no rule: the screen starts
// at the top, as on a phone.
import React from 'react';
import { GlassBack } from '../ui/GlassBack.jsx';

export default function SubBar({ title, onBack, backLabel, action }) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-2.5 px-2.5">
      <GlassBack onClick={onBack} {...(backLabel ? { label: backLabel } : {})} />
      <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-[-0.01em]">{title}</h2>
      {action}
    </header>
  );
}
