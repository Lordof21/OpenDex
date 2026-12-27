// The settings of ALL windows as tiles, one set for both of their homes: the taskbar's DeX panel and the tray panel's settings
// screen. Nothing opens or closes: every choice shows all it offers, and what the one under the pointer means is said beside its
// name. The rows themselves (names, values, what a press saves) are data: settingsRows.js.
import React, { useState } from 'react';
import { ArrowUpRight, ChevronRight, Palette } from 'lucide-react';
import { useTheme } from '../state/ThemeContext.jsx';
import { Kick } from '../ui/Kick.jsx';
import { InkFill, PRESS, TILE } from '../ui/Bento.jsx';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { Segmented } from './parts.jsx';

const TONES = { good: 'text-status-active', bad: 'text-destructive' };

function Meaning({ option, id, strong }) {
  if (!option?.facts && !option?.hint) return null;
  return (
    <span data-testid={`${id}-meaning`} className={cn('min-w-0 truncate text-right text-[11px] leading-[15px] transition-colors', strong ? 'text-foreground' : 'text-muted-foreground')}>
      {option.facts
        ? option.facts.map(({ name, text, tone }, index) => (
          <React.Fragment key={name}>{index > 0 && ' · '}{name}: <span data-tone={tone} className={cn('font-semibold', TONES[tone])}>{text}</span></React.Fragment>
        ))
        : option.hint}
    </span>
  );
}

/** One choice, all of it on screen. Many options (`grid`) stand as small tiles, a few as one switch. */
export function ChoiceCard({ row, grid = false, className }) {
  const [hovered, setHovered] = useState(null);
  const chosen = row.options.find((option) => option.value === row.current);
  const said = row.options.find((option) => option.value === hovered) ?? chosen;
  const Icon = row.icon;
  const pick = (value) => {
    if (value !== row.current) Promise.resolve(row.pick(value)).catch(() => {});
  };
  const hover = (value) => setHovered(value);
  return (
    <section aria-label={row.title} data-section={row.id} data-window-setting={row.setting} className={cn(TILE, 'flex min-h-0 flex-col justify-center gap-1.5 px-2.5 py-2', className)}>
      <header className="flex min-w-0 items-center gap-2 px-0.5">
        <Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
        <h3 className="min-w-0 shrink-0 truncate text-[12.5px] font-semibold leading-4 tracking-[-0.01em]">{row.title}</h3>
        <span className="min-w-2 flex-1" />
        <Meaning id={row.id} option={said} strong={said !== chosen} />
      </header>
      {grid ? (
        <div role="radiogroup" aria-label={row.title} className="grid min-h-0 flex-1 gap-1.5" style={{ gridTemplateColumns: `repeat(${row.cols}, minmax(0, 1fr))` }}>
          {row.options.map((option) => {
            const on = option.value === row.current;
            const Glyph = option.icon;
            return (
              <button
                key={String(option.value)}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={option.label}
                onClick={() => pick(option.value)}
                onPointerEnter={() => hover(option.value)}
                onPointerLeave={() => hover(null)}
                className={cn(PRESS, 'relative flex min-h-10 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl bg-muted px-1 hover:bg-accent')}
              >
                <InkFill on={on} />
                {Glyph && <Glyph className={cn('relative size-3.5 shrink-0 transition-colors duration-200', on && 'text-primary-foreground')} strokeWidth={1.9} />}
                <span className={cn('relative w-full truncate text-center text-[11.5px] font-semibold leading-[14px] transition-colors duration-200', on && 'text-primary-foreground')}>{option.name}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <Segmented
          ink
          label={row.title}
          value={row.current}
          onChange={pick}
          onHover={hover}
          options={row.options.map(({ value, name, label, unavailable }) => ({ value, label: name, name: label, unavailable }))}
        />
      )}
    </section>
  );
}

/** The switches: a tile fills with ink, its icon gives a turn. `onToggle(row)`. */
export function SwitchGrid({ rows, onToggle, className }) {
  return (
    <div className={cn('grid shrink-0 grid-cols-2 gap-2', className)}>
      {rows.map((row) => {
        const Icon = row.icon;
        return (
          <button key={row.id} type="button" role="switch" aria-checked={row.checked} data-switch={row.id} onClick={() => onToggle(row)} className={cn(TILE, PRESS, 'relative flex h-14 min-w-0 items-center gap-2.5 px-3 text-left hover:bg-accent/50')}>
            <InkFill on={row.checked} />
            <Kick on={row.checked} className={cn('relative shrink-0 transition-colors duration-200', row.checked ? 'text-primary-foreground' : 'text-foreground')}><Icon className="size-5" strokeWidth={1.8} /></Kick>
            <span className={cn('relative line-clamp-3 min-w-0 flex-1 text-[11.5px] font-semibold leading-[14px] transition-colors duration-200', row.checked ? 'text-primary-foreground' : 'text-foreground')}>{row.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Light or dark, mono or beige: one row, two switches. */
export function AppearanceRow({ className }) {
  const { theme, setTheme, palette, setPalette } = useTheme();
  return (
    <div className={cn(TILE, 'flex h-11 shrink-0 items-center gap-2 pl-3 pr-1.5', className)}>
      <Palette className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
      <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold">{t('common.gorunum')}</span>
      <div className="w-[116px] shrink-0">
        <Segmented label={t('taskbar.gorunum_temasi')} value={theme} onChange={setTheme} options={[{ value: 'dark', label: t('common.koyu') }, { value: 'light', label: t('common.acik_2') }]} />
      </div>
      <div className="w-[116px] shrink-0">
        <Segmented label={t('settings.renk_paleti')} value={palette} onChange={setPalette} options={[{ value: 'mono', label: t('settings.palet_mono') }, { value: 'beige', label: t('settings.palet_bej') }]} />
      </div>
    </div>
  );
}

/** A way out of the panel (`external`) or into a page (`morph`), with a short state on its second line. */
export function LinkTile({ icon: Icon, label, value, detail, morph, external = false, onClick, className, ...rest }) {
  const Trail = external ? ArrowUpRight : ChevronRight;
  return (
    <button type="button" data-morph={morph} onClick={onClick} data-tooltip={detail ?? (value ? `${label}\n${value}` : label)} data-tooltip-cut={detail ? undefined : ''} {...rest} className={cn(TILE, PRESS, 'group flex h-[50px] min-w-0 items-center gap-2.5 px-3 text-left hover:bg-accent/50', className)}>
      <Icon className="size-5 shrink-0" strokeWidth={1.8} />
      <span className="min-w-0 flex-1">
        <span data-fly={morph ? 'title' : undefined} className={cn('block text-[12px] font-semibold leading-[15px]', value ? 'truncate' : 'line-clamp-2')}>{label}</span>
        {value && <span className="block truncate text-[11px] leading-[14px] text-muted-foreground">{value}</span>}
      </span>
      <Trail className="size-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-200 group-hover:translate-x-0.5" />
    </button>
  );
}

/** Resolution, fit, bitrate, frame rate, codec: the page fills whatever height it is given. */
export function PicturePage({ rows }) {
  return (
    <div className="flex h-full min-h-[430px] flex-col gap-2">
      {rows.map((row) => (row.id === 'default-resolution'
        ? <ChoiceCard key={row.id} row={row} grid className="min-h-[132px] flex-[2]" />
        : <ChoiceCard key={row.id} row={row} className="min-h-[66px] flex-1" />))}
    </div>
  );
}

/** What happens when something moves, closes or ends. */
export function BehaviourPage({ rows }) {
  return (
    <div className="flex h-full min-h-[390px] flex-col gap-2">
      {rows.map((row) => <ChoiceCard key={row.id} row={row} className="min-h-[66px] max-h-[104px] flex-1" />)}
    </div>
  );
}
