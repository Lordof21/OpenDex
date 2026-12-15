// Mikser kartı: başlık şeridi (+ opsiyonel sağda değer) ve satırlar.

import React from 'react';
import { usePanelLook } from './PanelShell.jsx';

export function MixerSection({ as: Tag = 'div', title, value, children, ...rest }) {
  // The tray panel: a quiet card with a small eyebrow, no rule under it.
  if (usePanelLook()) {
    return (
      <Tag className="mt-2 overflow-hidden rounded-2xl border border-border/70 bg-card px-3 shadow-xs" {...rest}>
        <p className="flex items-center justify-between pt-2 text-[11.5px] font-semibold text-muted-foreground">
          <span>{title}</span>
          {value != null && <span className="font-mono text-[11px] tabular-nums text-foreground">{value}</span>}
        </p>
        {children}
      </Tag>
    );
  }
  return (
    <Tag className="mixer-surface mt-2 overflow-hidden rounded-2xl border border-border/70 bg-muted/45 px-3" {...rest}>
      <div className="flex items-center justify-between border-b border-border/55 pt-2.5 text-[11.5px] font-semibold text-muted-foreground">
        <span className="pb-1.5">{title}</span>
        {value != null && <span className="pb-1.5 font-mono text-[11px] tabular-nums text-foreground">{value}</span>}
      </div>
      {children}
    </Tag>
  );
}

export default MixerSection;
