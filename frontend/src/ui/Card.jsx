// Kapsayıcılar: Card (connectivityParts), SettingsGroup (DexGroup — <section> kalmalı: testler closest('section')
// ile arar), InfoCard (SettingsPanel), Badge (değer/ipucu hapları).
import React from 'react';
import { Info } from 'lucide-react';
import { cn } from '../lib/utils.js';

export function Card({ className, children, ...rest }) {
  return (
    <div className={cn('rounded-2xl border border-border/70 bg-card px-3 shadow-xs', className)} {...rest}>
      {children}
    </div>
  );
}

const BADGE_TONES = {
  background: 'bg-background text-muted-foreground',
  muted: 'bg-muted text-muted-foreground',
  primary: 'bg-primary/12 text-primary',
  success: 'bg-status-active/15 text-status-active',
  warning: 'bg-warning/15 text-warning',
  destructive: 'bg-destructive/12 text-destructive',
};

export function Badge({ tone = 'background', mono = false, className, children, ...rest }) {
  return (
    <span
      className={cn('inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold', BADGE_TONES[tone] || BADGE_TONES.background, mono && 'font-mono tabular-nums', className)}
      {...rest}
    >
      {children}
    </span>
  );
}

// `dense`: sabit boyutlu panellerde (DeX ayarları) daha dar iç boşluk ve başlık aralığı.
export function SettingsGroup({ icon: Icon, title, value, mono, dense = false, className, children }) {
  return (
    <section className={cn('rounded-2xl border border-border/70 bg-card shadow-xs', dense ? 'p-2.5' : 'p-3', className)}>
      <div className={cn('flex items-start justify-between gap-2', dense ? 'mb-1.5' : 'mb-2')}>
        <span className="flex min-w-0 items-center gap-2">
          {Icon && <Icon className="size-3.5 shrink-0 text-muted-foreground" />}
          <h3 className="truncate text-[12px] font-semibold">{title}</h3>
        </span>
        {value != null && value !== '' && <Badge mono={mono}>{value}</Badge>}
      </div>
      {children}
    </section>
  );
}

export function InfoCard({ title, children, className }) {
  return (
    <div className={cn('rounded-2xl border border-border/70 bg-card p-3 shadow-xs', className)}>
      <p className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
        <Info className="size-3.5 text-muted-foreground" />
        {title}
      </p>
      <div className="mt-1.5 text-[10.5px] leading-[15px] text-muted-foreground">{children}</div>
    </div>
  );
}
