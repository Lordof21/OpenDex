// The settings of ALL windows on two pages, without menus: switches are tiles that fill with ink, every choice is a section
// that opens in place (one at a time), its value travelling from the closed pill to the chosen tile. What needs room (fine
// DPI, new custom sizes, the multi-sound card) opens on the desktop.
import React, { useState } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { ArrowUpRight, ChevronRight, Droplet, Palette, SlidersHorizontal, Smartphone } from 'lucide-react';
import { useTheme } from '../../state/ThemeContext.jsx';
import { useSystemStore } from '../../state/systemStore.js';
import { useWindowStore } from '../../window/windowStore.js';
import { updateSettings, useLiveSettings } from '../../settings/liveSettings.js';
import { useVideoCodecs } from '../../state/videoCodecStore.js';
import { PillTabs } from '../../ui/PillTabs.jsx';
import { Pane, useDirection } from '../../ui/Pane.jsx';
import { Travel } from '../../ui/travel.jsx';
import { Kick } from '../../ui/Kick.jsx';
import { invokeShell } from '../../lib/tauriShell.js';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { useFlyoutStore } from '../flyoutStore.js';
import SubBar from '../SubBar.jsx';
import { CARD, Segmented } from '../parts.jsx';
import { Pill, REVEAL, Section, Tile } from '../Expandable.jsx';
import { generalRows, smartResizeOn, systemRows } from '../settingsRows.js';

const PAGES = ['general', 'system'];
const openDesktopSettings = () => invokeShell('show_desktop', { view: 'settings' });

export default function SettingsView({ onBack }) {
  const [page, setPage] = useState('general');
  // One open section per page: the one the page is mostly visited for, to begin with.
  const [open, setOpen] = useState({ general: 'default-resolution', system: 'handoff' });
  const direction = useDirection(PAGES.indexOf(page));
  const live = useLiveSettings() || {};
  const { theme, setTheme, palette, setPalette } = useTheme();
  const save = (patch) => updateSettings(patch).then(() => true, () => false);
  const apply = (options) => (smartResizeOn(live) ? useWindowStore.getState().applyDynamicResolutionToOpenWindows(options) : undefined);
  const codecs = useVideoCodecs();
  const general = generalRows({ live, save, apply, codecs });
  const toggle = (row) => () => {
    row.toggle();
    // Switching "phone screen off" acts at once, like the taskbar panel does.
    if (row.id === 'screen-off') useSystemStore.getState().setDisplayPowerState?.(row.checked);
  };
  const choice = (row) => (
    <Choice key={row.id} row={row} open={open[page] === row.id} onToggle={() => setOpen((now) => ({ ...now, [page]: now[page] === row.id ? null : row.id }))} />
  );
  const pane = (id) => ({
    active: page === id, direction, role: 'tabpanel', id: `fly-set-pane-${id}`, 'aria-labelledby': `fly-set-tab-${id}`, className: 'absolute inset-0',
  });

  return (
    <section aria-label={t('common.ayarlar')} className="flex min-h-0 flex-1 flex-col">
      <SubBar title={t('common.ayarlar')} onBack={onBack} action={<span className="shrink-0 pr-1 text-[11px] text-muted-foreground">{t('taskbar.tum_pencereler')}</span>} />
      <PillTabs
        idPrefix="fly-set"
        label={t('common.ayarlar')}
        active={page}
        onChange={setPage}
        className="mx-3 mt-2"
        tabs={[{ id: 'general', label: t('taskbar.genel'), icon: SlidersHorizontal }, { id: 'system', label: t('common.sistem'), icon: Smartphone }]}
      />
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <Pane {...pane('general')}>
          {/* layoutScroll: sections that move are measured right when the page is scrolled. */}
          <motion.div layoutScroll className="dex-scroll flex h-full flex-col gap-1 overflow-y-auto px-3 pb-2 pt-2">
            <LayoutGroup id="set-general">
              <div className="mb-1 grid shrink-0 grid-cols-2 gap-1.5">
                {general.switches.map((row) => <SwitchTile key={row.id} row={row} onToggle={toggle(row)} />)}
              </div>
              {general.choices.map(choice)}
            </LayoutGroup>
          </motion.div>
        </Pane>
        <Pane {...pane('system')}>
          <motion.div layoutScroll className="dex-scroll flex h-full flex-col gap-1 overflow-y-auto px-3 pb-2 pt-2">
            <LayoutGroup id="set-system">
              <motion.div layout="position" className={cn(CARD, 'flex h-11 shrink-0 items-center gap-2 px-3')}>
                <Palette className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
                <span className="min-w-0 flex-1 truncate text-[12px] font-semibold">{t('taskbar.gorunum_temasi_2')}</span>
                <div className="w-32 shrink-0">
                  <Segmented label={t('taskbar.gorunum_temasi')} value={theme} onChange={setTheme} options={[{ value: 'dark', label: t('common.koyu') }, { value: 'light', label: t('common.acik_2') }]} />
                </div>
              </motion.div>
              <motion.div layout="position" className={cn(CARD, 'flex h-11 shrink-0 items-center gap-2 px-3')}>
                <Droplet className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
                <span className="min-w-0 flex-1 truncate text-[12px] font-semibold">{t('settings.renk_paleti')}</span>
                <div className="w-32 shrink-0">
                  <Segmented label={t('settings.renk_paleti')} value={palette} onChange={setPalette} options={[{ value: 'mono', label: t('settings.palet_mono') }, { value: 'beige', label: t('settings.palet_bej') }]} />
                </div>
              </motion.div>
              {systemRows({ live, save }).map(choice)}
              <motion.div layout="position" className="mt-1 grid shrink-0 grid-cols-3 gap-1.5">
                <LinkTile icon={Smartphone} travel="footprint" label={t('footprint.baslik')} onClick={() => useFlyoutStore.getState().setView('footprint')} />
                <LinkTile icon={SlidersHorizontal} label={t('audio_focus.baslik')} external onClick={openDesktopSettings} />
                <LinkTile icon={Palette} label={t('flyout.tum_ayarlar')} external onClick={openDesktopSettings} />
              </motion.div>
            </LayoutGroup>
          </motion.div>
        </Pane>
      </div>
    </section>
  );
}

/** One setting with a few choices: closed it reads as its value; open, every choice is a tile. Under the tiles ONE line says
 *  what a choice means: the one under the pointer (what pressing it would do), otherwise the one in force. `row.fixed`: there
 *  is nothing to choose; the value stays, and why is said on hover. */
export function Choice({ row, open, onToggle }) {
  const [hovered, setHovered] = useState(null);
  if (row.fixed) {
    return (
      <Section
        id={row.id}
        icon={row.icon}
        title={row.title}
        fit
        fixed
        value={<span data-tooltip={row.why} data-tooltip-wrap="" data-tooltip-align="end" title={row.why} className="shrink-0 text-[11px] font-semibold text-muted-foreground">{row.fixed}</span>}
      />
    );
  }
  const chosen = row.options.find((option) => option.value === row.current);
  const said = row.options.find((option) => option.value === hovered) ?? chosen;
  const explains = row.options.some((option) => option.hint);
  const pick = (value) => {
    if (value !== row.current) Promise.resolve(row.pick(value)).catch(() => {});
  };
  return (
    <Section
      id={row.id}
      icon={row.icon}
      title={row.title}
      fit
      open={open}
      onOpen={onToggle}
      value={(
        <Pill inkId={`${row.id}-ink`} textId={`${row.id}-${row.current}`} icon={chosen?.icon} iconId={`${row.id}-icon-${row.current}`} textClass="max-w-[120px] truncate text-[11.5px] leading-[14px]">
          {chosen?.name}
        </Pill>
      )}
    >
      <div role="group" aria-label={row.title} data-window-setting={row.setting} className="grid shrink-0 gap-1.5" style={{ gridTemplateColumns: `repeat(${row.cols}, minmax(0, 1fr))` }}>
        {row.options.map((option) => (
          <Tile
            key={String(option.value)}
            icon={option.icon}
            name={option.name}
            label={option.label}
            chosen={option.value === row.current}
            unavailable={option.unavailable}
            onClick={() => pick(option.value)}
            onHover={(on) => setHovered((now) => (on ? option.value : now === option.value ? null : now))}
            inkId={`${row.id}-ink`}
            textId={`${row.id}-${option.value}`}
            iconId={`${row.id}-icon-${option.value}`}
          />
        ))}
      </div>
      {/* What a choice means, said once: the line keeps its place so pointing at another tile moves nothing. */}
      {explains && (
        <motion.p {...REVEAL} data-testid={`${row.id}-meaning`} className={cn('min-h-[14px] shrink-0 truncate px-1 text-center text-[11px] leading-[14px] transition-colors', said !== chosen ? 'text-foreground' : 'text-muted-foreground')}>
          {said?.hint ?? ''}
        </motion.p>
      )}
    </Section>
  );
}

/** A switch as a tile: its circle fills with ink from the middle when on, and the icon itself gives a turn. */
export function SwitchTile({ row, onToggle }) {
  const { icon: Icon } = row;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={row.checked}
      data-switch={row.id}
      onClick={onToggle}
      className={cn(CARD, 'flex h-12 min-w-0 cursor-pointer items-center gap-2 px-2 text-left outline-none transition-[background-color,transform] duration-150 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]')}
    >
      <span className={cn('relative grid size-8 shrink-0 place-items-center rounded-full transition-colors duration-200', row.checked ? 'text-primary-foreground' : 'bg-muted text-muted-foreground')}>
        <AnimatePresence initial={false}>
          {row.checked && <motion.span aria-hidden="true" className="absolute inset-0 rounded-full bg-primary" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} />}
        </AnimatePresence>
        <Kick on={row.checked} className="relative"><Icon className="size-4" strokeWidth={1.8} /></Kick>
      </span>
      <span className="line-clamp-2 min-w-0 flex-1 text-[11px] font-semibold leading-[13px]">{row.label}</span>
    </button>
  );
}

/** A way to another screen. `value`: a short state in its corner; `detail`: said on hover (the tile has no room for it). */
export function LinkTile({ icon: Icon, label, travel, external = false, onClick, value, detail, ...rest }) {
  const Trail = external ? ArrowUpRight : ChevronRight;
  return (
    <button
      type="button"
      onClick={onClick}
      {...(detail ? { 'data-tooltip': detail, 'data-tooltip-wrap': '', title: detail } : null)}
      {...rest}
      className={cn(CARD, 'group relative flex h-16 min-w-0 cursor-pointer flex-col items-start justify-between p-2 text-left outline-none transition-[background-color,transform] duration-150 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]')}
    >
      <span className="flex w-full items-center gap-1.5 pr-4">
        <Icon className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:-rotate-6 group-hover:scale-110" strokeWidth={1.8} />
        {value && <span className="min-w-0 truncate rounded-full bg-muted px-1.5 text-[11px] font-semibold leading-4 text-muted-foreground">{value}</span>}
      </span>
      <Trail className={cn('absolute right-2 top-2 size-3.5 text-muted-foreground transition-transform duration-200', external ? 'group-hover:-translate-y-0.5 group-hover:translate-x-0.5' : 'group-hover:translate-x-0.5')} />
      <span className="line-clamp-2 w-full text-[11px] font-semibold leading-[13px]">{travel ? <Travel id={travel}>{label}</Travel> : label}</span>
    </button>
  );
}
