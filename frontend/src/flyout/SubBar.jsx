// The top of a sub-screen: the floating back button, the title beside it, one action. No bar and no rule: the screen starts
// at the top, as on a phone.
import React from 'react';
import { GlassBack } from '../ui/GlassBack.jsx';

export default function SubBar({ title, onBack, backLabel, action }) {
  return (
    <header className="relative z-10 flex h-12 shrink-0 items-center gap-2.5 px-2.5">
      {/* The title flies here from what was pressed; the button and the action appear (ui/Morph.jsx). */}
      <span data-morph-fade className="grid shrink-0"><GlassBack onClick={onBack} {...(backLabel ? { label: backLabel } : {})} /></span>
      <h2 data-fly="title" className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-[-0.01em]">{title}</h2>
      {action && <span data-morph-fade className="flex shrink-0 items-center">{action}</span>}
    </header>
  );
}
