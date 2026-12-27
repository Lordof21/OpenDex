// The panels' tiles (control centre, tray panel, device centre, notification centre, DeX settings): one grid, one corner, one
// meaning of ink. Ink is "on" or "chosen", paper is everything else, colour only warns.
//
//   Tile         paper box with the tile's corner; `morph`: it grows into that page (ui/Morph.jsx)
//   SwitchTile   icon over its name; fills with ink when on
//   Fact         one figure: the number large, its name over it
//   GoTile       a name, what it stands at now, and a way into its page
import React from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '../lib/utils.js';

export const TILE = 'rounded-[18px] border border-border/70 bg-card shadow-xs';
export const PRESS = 'cursor-pointer outline-none transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]';
/** Every panel is this large: going from one to the next nothing jumps. */
export const PANEL_SIZE = 'h-[min(580px,calc(100vh-82px))] w-[min(400px,calc(100vw-32px))]';

/** The ink under a tile's content: a layer whose opacity moves, so nothing is laid out or squeezed. */
export function InkFill({ on, className }) {
  return <span aria-hidden="true" className={cn('absolute inset-0 rounded-[inherit] bg-primary transition-opacity duration-200', on ? 'opacity-100' : 'opacity-0', className)} />;
}

/** `row`: icon beside the name. `on`: true | false | null (not known). `label` + `state` are what a screen reader hears. */
export function SwitchTile({ label, name = label, state, on, disabled, row = false, onClick, className, children, ...rest }) {
  return (
    <button
      type="button"
      aria-label={state ? `${label} · ${state}` : label}
      aria-pressed={on === null || on === undefined ? undefined : on}
      data-tooltip={label}
      data-tooltip-cut={label === name ? '' : undefined}
      disabled={disabled}
      onClick={onClick}
      {...rest}
      className={cn(TILE, PRESS, 'relative flex min-w-0 items-center justify-center', row ? 'gap-2 px-3' : 'flex-col gap-1 px-0.5', 'hover:bg-accent/50 disabled:cursor-default disabled:opacity-45', className)}
    >
      <InkFill on={Boolean(on)} />
      <span className={cn('relative grid place-items-center transition-colors duration-200', on ? 'text-primary-foreground' : 'text-foreground')}>{children}</span>
      <span aria-hidden="true" className={cn('relative truncate transition-colors duration-200', row ? 'text-[12px] font-semibold' : 'w-full text-center text-[11px] font-semibold leading-[13px] tracking-[-0.02em]', on ? 'text-primary-foreground' : row ? 'text-foreground' : 'text-muted-foreground')}>{name}</span>
    </button>
  );
}

/** `title` flies to the page's title. `lead`: icon or figure at the left end. */
export function GoTile({ morph, title, value, lead, label, onClick, className, wide = true, ...rest }) {
  return (
    <button
      type="button"
      data-morph={morph}
      aria-label={label}
      data-tooltip={value ? `${title}\n${value}` : title}
      data-tooltip-cut=""
      onClick={onClick}
      {...rest}
      className={cn(TILE, PRESS, 'group flex min-w-0 items-center gap-2.5 px-3 text-left hover:bg-accent/50', className)}
    >
      {lead && <span className="grid shrink-0 place-items-center text-foreground">{lead}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] font-semibold leading-4 tracking-[-0.01em]"><span data-fly="title">{title}</span></span>
        {value && <span className="block truncate text-[11px] leading-[14px] text-muted-foreground">{value}</span>}
      </span>
      {wide && <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-200 group-hover:translate-x-0.5" />}
    </button>
  );
}

/** `value`: "32 °C · cool": the figure, then what is said about it. `tone`: a text colour that warns. */
export function Fact({ icon: Icon, label, value, title, tone, className }) {
  const [figure, ...rest] = String(value).split(' · ');
  return (
    <p className={cn(TILE, 'flex h-[70px] min-w-0 flex-col justify-between px-3 py-2.5', className)} title={title ?? `${label}: ${value}`}>
      <span className="flex items-center gap-1.5 text-[11px] font-medium leading-[14px] text-muted-foreground">
        <Icon className="size-3.5 shrink-0" strokeWidth={1.9} />
        <span className="truncate">{label}</span>
      </span>
      <span className={cn('flex min-w-0 items-baseline gap-1.5', tone)}>
        <span className="shrink-0 text-[17px] font-semibold leading-5 tracking-[-0.02em] tabular-nums">{figure}</span>
        {rest.length > 0 && <span className="min-w-0 truncate text-[11px] text-muted-foreground">{rest.join(' · ')}</span>}
      </span>
    </p>
  );
}
