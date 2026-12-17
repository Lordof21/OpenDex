// Building blocks of the Telefon Yükü panel: sections, tiles, the legend, findings, tables.

import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowDown, CheckCircle2, ChevronDown, Flame, Info } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { Sparkline } from '../TimeChart.jsx';
import { SEVERITY, findingColumns, findingSection, fmt, fmtClock } from '../loadModel.js';
import { t } from '../../i18n/index.js';
export const SEVERITY_ICON = { critical: Flame, warning: AlertTriangle, info: Info, good: CheckCircle2 };
export const PROCS_SHOWN = 6; // the busiest; the rest behind "Show all"
export const EVENTS_SHOWN = 5; // the latest; the rest behind "Show more"
export const FLASH_MS = 1400;

/** Wall-clock seconds, re-read every `periodMs` while `enabled` — so a panel whose samples stopped arriving notices it
 *  (one timer, only while the panel is open and the monitor claims to run). */
export function useNowS(enabled, periodMs) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!enabled) return undefined;
    setNow(Date.now() / 1000);
    const id = setInterval(() => setNow(Date.now() / 1000), periodMs);
    return () => clearInterval(id);
  }, [enabled, periodMs]);
  return now;
}

export function agoText(seconds) {
  return seconds < 120
    ? t('telemetry.sure_sn', { value: fmt(seconds, 0) })
    : t('telemetry.sure_dk', { value: fmt(seconds / 60, 0) });
}

export function SeverityChip({ severity, className }) {
  const meta = SEVERITY[severity];
  const Icon = SEVERITY_ICON[severity] || Info;
  if (!meta) return null;
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full bg-background px-1.5 py-0.5 text-[10px] font-semibold text-foreground ring-1 ring-border/70', className)}>
      <Icon className="size-3" style={{ color: meta.color }} strokeWidth={2.4} aria-hidden="true" />
      {meta.label}
    </span>
  );
}

export const Section = React.forwardRef(function Section({ title, icon: Icon, aside, children, className, flash }, ref) {
  return (
    <section
      ref={ref}
      className={cn(
        'scroll-mt-12 rounded-2xl border border-border/70 bg-card p-3.5 shadow-xs transition-shadow duration-500',
        flash && 'ring-2 ring-primary/50',
        className,
      )}
    >
      <header className="mb-2.5 flex items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-2 text-[12.5px] font-semibold tracking-[-0.01em] text-foreground">
          {Icon && (
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground" aria-hidden="true">
              <Icon className="size-3.5" strokeWidth={1.9} />
            </span>
          )}
          <span className="truncate">{title}</span>
        </h3>
        {aside}
      </header>
      {children}
    </section>
  );
});

export function Aside({ children }) {
  return <span className="shrink-0 text-[10.5px] text-muted-foreground">{children}</span>;
}

/** The CPU legend is a control: hover (or focus) brings an owner's band forward, a click hides / shows it. */
export function Legend({ items, values, hidden, onHighlight, onToggle }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-1 gap-y-0.5" aria-label={t('telemetry.gosterge')}>
      {items.map((it) => {
        const off = hidden.has(it.key);
        return (
          <li key={it.key}>
            <button
              type="button"
              aria-pressed={!off}
              title={`${it.hint} — ${t('telemetry.gosterge_ipucu')}`}
              onPointerEnter={() => onHighlight(off ? null : it.key)}
              onPointerLeave={() => onHighlight(null)}
              onFocus={() => onHighlight(off ? null : it.key)}
              onBlur={() => onHighlight(null)}
              onClick={() => onToggle(it.key)}
              className={cn(
                'flex cursor-pointer items-center gap-1.5 rounded-xl px-1.5 py-0.5 text-[10.5px] outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring',
                off ? 'text-muted-foreground/60' : 'text-muted-foreground',
              )}
            >
              <span
                className="size-2.5 shrink-0 rounded-xl transition-opacity"
                style={off ? { boxShadow: `inset 0 0 0 1.5px ${it.color}` } : { background: it.color }}
                aria-hidden="true"
              />
              <span className={cn(off && 'line-through')}>{it.label}</span>
              {!off && values?.[it.key] != null && <span className="font-semibold tabular-nums text-foreground">{values[it.key]}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** A headline tile is a way in: clicking it brings its chart / section into view. */
export function StatTile({ icon: Icon, label, value, unit, sub, trend, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t('telemetry.bolume_git', { name: label })}
      className="group flex min-w-0 cursor-pointer flex-col justify-between gap-1 rounded-2xl border border-border/70 bg-card p-3 shadow-xs text-left outline-none transition-colors hover:border-border hover:bg-card focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="flex items-center gap-1.5 text-[10.5px] font-medium text-muted-foreground">
        <Icon className="size-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
        <span className="truncate">{label}</span>
        <ArrowDown className="ml-auto size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true" />
      </span>
      <span className="flex items-end justify-between gap-2">
        <span className="text-[20px] font-semibold leading-none text-foreground">
          {value}
          {unit && <span className="ml-0.5 text-[11px] font-medium text-muted-foreground">{unit}</span>}
        </span>
        {trend && <Sparkline values={trend} />}
      </span>
      <span className="truncate text-[10.5px] text-muted-foreground">{sub}</span>
    </button>
  );
}

/** Findings flow side by side: as many per row as fill it (4 → 2 + 2), each at least ~210 px, so on a narrow panel
 *  they wrap and the last one stretches across. A "normal" finding is one line. */
export function Findings({ insights, onGo }) {
  if (!insights.length) {
    return <p className="text-[10.5px] text-muted-foreground">{t('telemetry.ilk_olcumler_bekleniyor')}</p>;
  }
  const cols = findingColumns(insights.length);
  return (
    <ul className="flex flex-wrap gap-1.5">
      {insights.map((f) => {
        const Icon = SEVERITY_ICON[f.severity] || Info;
        const calm = f.severity === 'good';
        const target = findingSection(f.id); // the evidence for this finding, when it has one place
        const body = (
          <>
            <Icon className={cn('size-4 shrink-0', calm ? 'mt-px' : 'mt-0.5')} style={{ color: SEVERITY[f.severity]?.color }} strokeWidth={2.2} aria-hidden="true" />
            {calm ? (
              <p className="min-w-0 text-[11px] leading-4 text-foreground">
                <span className="sr-only">{SEVERITY[f.severity]?.label}: </span>
                <span className="font-semibold">{f.title}</span>
                {f.detail && <span className="text-[10.5px] text-muted-foreground"> · {f.detail}</span>}
              </p>
            ) : (
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold leading-4 text-foreground">
                  <span className="sr-only">{SEVERITY[f.severity]?.label}: </span>
                  {f.title}
                </p>
                <p className="mt-0.5 text-[10.5px] leading-[15px] text-muted-foreground">{f.detail}</p>
              </div>
            )}
            {target && <ArrowDown className="ml-auto mt-0.5 size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true" />}
          </>
        );
        return (
          <li
            key={f.id}
            className="min-w-[210px] rounded-xl bg-background/70 ring-1 ring-border/50"
            style={{ flex: `1 1 calc(${100 / cols}% - 6px)` }}
          >
            {target ? (
              <button
                type="button"
                onClick={() => onGo(target)}
                title={t('telemetry.bulgu_kanit_ipucu')}
                className="group flex w-full cursor-pointer gap-2 rounded-xl px-2.5 py-2 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
              >
                {body}
              </button>
            ) : (
              <div className="flex gap-2 px-2.5 py-2">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Lowest / mean / highest of a range under a chart's title. The peak is a button: it selects THAT moment on every chart. */
export function RangeStats({ stats, unit, digits = 1, onPeak }) {
  if (stats.max == null) return null;
  const chip = 'inline-flex items-center gap-1 rounded-full bg-background px-2 py-0.5 text-[10px] ring-1 ring-border/60';
  return (
    <div className="mb-1 flex flex-wrap items-center gap-1" data-testid="range-stats">
      <span className={chip}>
        <span className="text-muted-foreground">{t('telemetry.en_dusuk')}</span>
        <span className="font-semibold tabular-nums text-foreground">{fmt(stats.min, digits)}{unit}</span>
      </span>
      <span className={chip}>
        <span className="text-muted-foreground">{t('telemetry.ortalama')}</span>
        <span className="font-semibold tabular-nums text-foreground">{fmt(stats.avg, digits)}{unit}</span>
      </span>
      <button
        type="button"
        onClick={onPeak}
        title={t('telemetry.tepe_ipucu')}
        className={cn(chip, 'cursor-pointer outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring')}
      >
        <span className="text-muted-foreground">{t('telemetry.tepe')}</span>
        <span className="font-semibold tabular-nums text-foreground">{fmt(stats.max, digits)}{unit}</span>
        <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">{fmtClock(stats.maxT)}</span>
      </button>
    </div>
  );
}

/** `sort` / `onSort`: columns with `sortKey` get a clickable header. `fixed`: the columns never widen the table (no
 *  horizontal scrollbar — long text is cut and reveals itself on hover). `onRowHover(row | null)`. */
export function DataTable({ columns, rows, caption, empty = t('telemetry.veri_yok'), maxHeight = 'max-h-[260px]', fixed = false, sort, onSort, onRowHover }) {
  return (
    <div className={cn('dex-scroll rounded-2xl ring-1 ring-border/60', fixed ? 'overflow-x-hidden overflow-y-auto' : 'overflow-auto', maxHeight)}>
      <table className={cn('w-full border-collapse text-[10.5px]', fixed && 'table-fixed')}>
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 z-[1] bg-card">
          <tr>
            {columns.map((c) => {
              const sorted = c.sortKey && sort === c.sortKey;
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={c.sortKey ? (sorted ? 'descending' : 'none') : undefined}
                  className={cn('px-2 py-1.5 font-semibold text-muted-foreground', c.align === 'right' ? 'text-right' : 'text-left', c.className)}
                >
                  {c.sortKey && onSort ? (
                    <button
                      type="button"
                      onClick={() => onSort(c.sortKey)}
                      className={cn(
                        'inline-flex cursor-pointer items-center gap-0.5 rounded-xl outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
                        sorted && 'text-foreground',
                      )}
                    >
                      {c.label}
                      <ChevronDown className={cn('size-3 transition-opacity', sorted ? 'opacity-100' : 'opacity-30')} aria-hidden="true" />
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-2 py-3 text-center text-muted-foreground">{empty}</td>
            </tr>
          )}
          {rows.map((row, i) => (
            <tr
              key={row.id ?? i}
              className={cn('border-t border-border/50', onRowHover && 'transition-colors hover:bg-accent/40')}
              onPointerEnter={onRowHover ? () => onRowHover(row) : undefined}
              onPointerLeave={onRowHover ? () => onRowHover(null) : undefined}
            >
              {columns.map((c) => (
                <td key={c.key} className={cn('px-2 py-1 text-foreground', c.align === 'right' && 'text-right tabular-nums', c.className)}>
                  {c.render ? c.render(row) : row[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "Show all (n)" / "Collapse" under a list; the list itself slides (SmoothHeight). */
export function MoreToggle({ open, hiddenCount, onToggle, moreLabel }) {
  if (!open && hiddenCount <= 0) return null;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="mt-1.5 inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold text-muted-foreground outline-none transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      {open ? t('telemetry.daralt') : moreLabel}
      <ChevronDown className={cn('size-3 transition-transform duration-300', open && 'rotate-180')} aria-hidden="true" />
    </button>
  );
}
