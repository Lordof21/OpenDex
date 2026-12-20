// The taskbar's DeX panel (Ctrl+Alt+D), in the tray panel's language: three tabs whose pages slide together under a
// stretching pill, sections that open in place with their value travelling from the closed pill to the chosen tile, switches
// whose icons move. The parts ARE the tray panel's (flyout/WindowTuning, flyout/panes/SettingsView, flyout/settingsRows), so
// both surfaces offer the same things the same way. Unlike the tray panel it keeps a window's fit, header, pre-landing and
// lock: with the window full screen its Hub may be out of reach and this panel is the way in.
import React, { forwardRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, MotionConfig } from 'framer-motion';
import { AppWindow, Droplet, Info, Palette, Settings, SlidersHorizontal, Smartphone, Speaker } from 'lucide-react';
import { PanelShell } from './PanelShell.jsx';
import { PhoneFootprintView } from './PhoneFootprint.jsx';
import ClipboardRow from '../clipboard/ClipboardRow.jsx';
import AppIcon from '../ui/AppIcon.jsx';
import { IconButton } from '../ui/IconButton.jsx';
import { PillTabs } from '../ui/PillTabs.jsx';
import { PAGER_EASE, PAGER_MS, Page } from '../flyout/Pager.jsx';
import { SPRING } from '../flyout/Expandable.jsx';
import { CARD, Segmented } from '../flyout/parts.jsx';
import { Density, Resolution } from '../flyout/WindowTuning.jsx';
import { Choice, LinkTile, SwitchTile } from '../flyout/panes/SettingsView.jsx';
import { generalRows, smartResizeOn, systemRows, windowRows } from '../flyout/settingsRows.js';
import { readWindowTuning } from '../flyout/tuningModel.js';
import { useTheme } from '../state/ThemeContext.jsx';
import { useSystemStore } from '../state/systemStore.js';
import { useWindowStore } from '../window/windowStore.js';
import { updateSettings, useLiveSettings } from '../settings/liveSettings.js';
import { openOpenDexSettings } from '../settings/SettingsPanel.jsx';
import { useAudioFocusStore } from '../state/audioFocusStore.js';
import { MULTI_FOCUS_TARGET } from '../audioFocus/MultiFocusChip.jsx';
import { detailText, statusOf } from '../audioFocus/focusText.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';

// The option lists live in their own module; they are still offered from here for older imports.
export * from './dexOptions.js';

const TABS = ['window', 'general', 'system'];
// The tallest page, worked out to the pixel so no page ever scrolls (a 620 px panel scrolled ~60 px with a row open): System
// with one row open — scope 20 + clipboard and appearance (theme + palette in one row) 2×44 + five rows 5×44 + the open row's
// tiles 76 (44 + gap 8 + meaning line 14 + 10) + links 4 + 64 + eight gaps 8×6 + bottom 12 = 532. General with a row open needs 468; Window with the
// resolution section open 516 (its tiles carry no group names, which cost 48); the density section fills what there is. Change a row's height or add a row → work this out again (dexSettingsScope test pins it).
export const PAGE_PX = 532;
/** The tab pill travels with the pages under it: one gesture, not two (as in the tray panel). */
const WITH_PAGE = { duration: PAGER_MS / 1000, ease: PAGER_EASE };

// Where the panel was left, so it opens there again: the tab and the open section of each page.
const memory = { tab: null, open: { window: 'density', general: 'default-resolution', system: 'handoff' } };
/** For tests: forget where the panel was left. */
export function resetDexPanelMemory() {
  memory.tab = null;
  memory.open = { window: 'density', general: 'default-resolution', system: 'handoff' };
}

export const DexSettings = forwardRef(function DexSettings({ onClose, ...motionProps }, ref) {
  const live = useLiveSettings() || {};
  const windows = useWindowStore((s) => s.windows);
  // `focused` is the per-window flag the store keeps; without one, the first window that is not minimised.
  const win = windows.find((w) => w.focused && !w.minimized) || windows.find((w) => !w.minimized);
  const [tab, setTabState] = useState(() => memory.tab ?? (win && !win.isEcoWorkspace ? 'window' : 'general'));
  const [open, setOpen] = useState(() => ({ ...memory.open }));
  const setTab = (id) => {
    memory.tab = id;
    setTabState(id);
  };
  // One open section per page; pressing the open one closes it.
  const toggle = (page) => (id) => setOpen((now) => {
    const next = { ...now, [page]: now[page] === id ? null : id };
    memory.open = next;
    return next;
  });
  const openAll = (target = null) => {
    useSystemStore.getState().openSettings();
    openOpenDexSettings(target);
    onClose?.();
  };

  const tabs = [
    // The first tab shows which app it tunes.
    { id: 'window', label: t('common.pencere'), icon: win ? <AppIcon pkg={win.package} displayName={win.title} size={14} /> : AppWindow },
    { id: 'general', label: t('taskbar.genel'), icon: SlidersHorizontal },
    { id: 'system', label: t('common.sistem'), icon: Smartphone },
  ];
  const pages = {
    window: <WindowPage win={win} windows={windows} live={live} open={open.window} onToggle={toggle('window')} />,
    general: <GeneralPage live={live} open={open.general} onToggle={toggle('general')} />,
    system: <SystemPage live={live} open={open.system} onToggle={toggle('system')} openAll={openAll} />,
  };

  return (
    <PanelShell
      ref={ref}
      {...motionProps}
      className="right-4 flex max-h-[calc(100vh-82px)] w-[min(400px,calc(100vw-32px))] flex-col p-0 sm:right-28"
    >
      <header className="flex shrink-0 items-center gap-2 pb-2 pl-4 pr-2 pt-2.5">
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-[-0.015em]">{t('taskbar.dex_ayarlari')}</h2>
        <span
          data-tooltip={t('taskbar.bu_cihazin_destekleyebildigi_bagimsiz')}
          data-tooltip-wrap=""
          data-tooltip-position="bottom"
          data-tooltip-align="end"
          className="shrink-0 rounded-full bg-muted px-2 text-[10px] font-semibold leading-5 tabular-nums text-muted-foreground"
        >
          {t('taskbar.16_vd')}
        </span>
        {/* Every setting of OpenDeX, not of one app: in the header, not among the app's own rows. */}
        <IconButton label={t('taskbar.tum_opendex_ayarlarini_ac')} tooltipPosition="bottom" tooltipAlign="end" onClick={() => openAll()}>
          <Settings />
        </IconButton>
      </header>
      <PillTabs tabs={tabs} active={tab} onChange={setTab} idPrefix="dex" label={t('taskbar.dex_ayar_bolumleri')} className="mx-3" transition={WITH_PAGE} />
      <MotionConfig reducedMotion="user" transition={SPRING}>
        {/* PAGE_PX tall, every page the same: the panel is that plus its header and tabs. A short screen shrinks it and only then
            does a page scroll. */}
        <div className="relative mt-2 min-h-0 flex-1 basis-[532px] overflow-hidden">
          {TABS.map((id) => (
            <Page key={id} offset={TABS.indexOf(id) - TABS.indexOf(tab)} role="tabpanel" id={`dex-pane-${id}`} aria-labelledby={`dex-tab-${id}`}>
              {pages[id]}
            </Page>
          ))}
        </div>
      </MotionConfig>
    </PanelShell>
  );
});

/** A page's own scrolling: the open section fills what is left, and only a short screen scrolls. */
function Scroll({ children }) {
  return (
    <motion.div layoutScroll className="dex-scroll h-full overflow-y-auto overflow-x-hidden overscroll-contain px-3 pb-3">
      <div className="flex min-h-full flex-col gap-1.5">{children}</div>
    </motion.div>
  );
}

function Note({ children }) {
  return <p className="rounded-2xl border border-dashed border-border/70 px-3 py-2.5 text-[11px] leading-4 text-muted-foreground">{children}</p>;
}

/** Whose settings these are: every window's. The long story is said on hover. */
function Scope() {
  return (
    <p
      data-scope="global"
      data-tooltip={t('taskbar.yeni_acilan_pencerelere_oturumun')}
      data-tooltip-wrap=""
      data-tooltip-position="bottom"
      data-tooltip-align="start"
      className="flex h-5 w-fit shrink-0 cursor-default items-center gap-1 px-1 text-[10.5px] font-semibold text-muted-foreground"
    >
      {t('taskbar.tum_pencereler')}
      <Info className="size-3" strokeWidth={2} aria-hidden="true" />
    </p>
  );
}

// ─── Window ───────────────────────────────────────────────────────────────────────────────────────────────────────

function WindowPage({ win, windows, live, open, onToggle }) {
  if (!win) {
    return <Scroll><Note>{t('taskbar.acik_pencere_yok_bir_pencere_secince')}</Note></Scroll>;
  }
  if (win.isEcoWorkspace) {
    return (
      <Scroll>
        <Switcher windows={windows} target={win} />
        <Note>{t('taskbar.calisma_alani_gorevlerinin_yogunlugu')}</Note>
      </Scroll>
    );
  }
  const view = readWindowTuning({ win, live });
  const store = () => useWindowStore.getState();
  const quiet = (result) => result?.catch?.(() => {});
  const rows = windowRows({
    win,
    live,
    setFit: (mode) => store().setWindowFitMode(win.id, mode),
    setHeader: (mode) => quiet(store().setHeaderMode(win.id, mode)),
    setPrelanding: (mode) => quiet(store().setWindowPrelanding(win.id, mode)),
    // Saved always; the stream is renegotiated only with «Real resolution» on (the same rule as density).
    setOverride: (key, value) => quiet(store().setWindowOverride(win.id, key, value, { apply: view.smartResize })),
  });
  return (
    <Scroll>
      {/* One window: the first tab already shows which app it is (its icon), a lone chip would only cost the page 46 px. */}
      {windows.length > 1 && <Switcher windows={windows} target={win} />}
      {/* Keyed by the window: a slider mid-way or a way being looked at never carries over to another one. */}
      <LayoutGroup id={`dex-${win.id}`} key={win.id}>
        <Density win={win} view={view} live={live} open={open === 'density'} onOpen={() => onToggle('density')} />
        <Resolution win={win} view={view} open={open === 'resolution'} onOpen={() => onToggle('resolution')} />
        {rows.map((row) => <Choice key={row.id} row={row} open={open === row.id} onToggle={() => onToggle(row.id)} />)}
      </LayoutGroup>
    </Scroll>
  );
}

/** The open windows as chips; the one being tuned carries its name. Pressing another brings it forward and tunes it. */
function Switcher({ windows, target }) {
  return (
    <div role="group" aria-label={t('flyout.pencere_sec')} data-scope="window" className="no-scrollbar -mx-1 flex shrink-0 items-center gap-1 overflow-x-auto px-1 py-0.5">
      {windows.map((win) => {
        const chosen = win.id === target.id;
        return (
          <motion.button
            layout="position"
            key={win.id}
            type="button"
            aria-pressed={chosen}
            aria-label={win.title}
            title={win.title}
            onClick={() => useWindowStore.getState().focusWindow?.(win.id)}
            className={cn(
              'flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full outline-none transition-[background-color,opacity] focus-visible:ring-2 focus-visible:ring-ring',
              chosen ? 'bg-card pl-1.5 pr-3 shadow-xs ring-1 ring-border/70' : 'w-9 justify-center opacity-70 hover:bg-muted hover:opacity-100',
            )}
          >
            <AppIcon pkg={win.package} displayName={win.title} size={24} />
            {chosen && (
              <motion.span initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }} className="max-w-[200px] truncate text-[12.5px] font-semibold">
                {win.title}
              </motion.span>
            )}
          </motion.button>
        );
      })}
    </div>
  );
}

// ─── Every window ─────────────────────────────────────────────────────────────────────────────────────────────────

const save = (patch) => updateSettings(patch).then(() => true, () => false);

function GeneralPage({ live, open, onToggle }) {
  const apply = (options) => (smartResizeOn(live) ? useWindowStore.getState().applyDynamicResolutionToOpenWindows(options) : undefined);
  const general = generalRows({ live, save, apply });
  const toggle = (row) => () => {
    row.toggle();
    // Switching "phone screen off" acts at once: the screen's power follows the new value.
    if (row.id === 'screen-off') useSystemStore.getState().setDisplayPowerState?.(row.checked);
  };
  return (
    <Scroll>
      <Scope />
      <LayoutGroup id="dex-general">
        <div className="mb-0.5 grid shrink-0 grid-cols-2 gap-1.5">
          {general.switches.map((row) => <SwitchTile key={row.id} row={row} onToggle={toggle(row)} />)}
        </div>
        {general.choices.map((row) => <Choice key={row.id} row={row} open={open === row.id} onToggle={() => onToggle(row.id)} />)}
      </LayoutGroup>
    </Scroll>
  );
}

function SystemPage({ live, open, onToggle, openAll }) {
  const { theme, setTheme, palette, setPalette } = useTheme();
  const [footprint, setFootprint] = useState(false);
  // Several apps' sound: this panel shows its state and hands over to the one card that manages it (Settings › Sound).
  const focusSnap = useAudioFocusStore((s) => s.snap);
  const focusStatus = statusOf(focusSnap);
  const focusDetail = [
    detailText(focusSnap).text,
    focusSnap?.state === 'on' || focusSnap?.state === 'off' ? t('audio_focus.ram_ipucu') : null,
  ].filter(Boolean).join(' ');
  return (
    <div className="relative h-full overflow-hidden">
      <AnimatePresence initial={false}>
        {footprint ? (
          <motion.div key="footprint" className="absolute inset-0" initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={WITH_PAGE}>
            <div className="dex-scroll h-full overflow-y-auto p-3 pt-1">
              <PhoneFootprintView glass onBack={() => setFootprint(false)} />
            </div>
          </motion.div>
        ) : (
          <motion.div key="system" className="absolute inset-0" initial={{ x: '-24%', opacity: 0.4 }} animate={{ x: 0, opacity: 1 }} exit={{ x: '-24%', opacity: 0 }} transition={WITH_PAGE}>
            <Scroll>
              <Scope />
              <ClipboardRow round className="h-11 rounded-2xl bg-card pl-3 pr-1.5" />
              <LayoutGroup id="dex-system">
                {/* Theme and palette: one row, two switches side by side (the two were two rows; the panel is shorter by one). */}
                <motion.div layout="position" className={cn(CARD, 'flex h-11 shrink-0 items-center gap-2 pl-3 pr-1.5')}>
                  <Palette className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
                  <span className="min-w-0 flex-1 truncate text-[12px] font-semibold">{t('common.gorunum')}</span>
                  <div className="w-[108px] shrink-0">
                    <Segmented label={t('taskbar.gorunum_temasi')} value={theme} onChange={setTheme} options={[{ value: 'dark', label: t('common.koyu') }, { value: 'light', label: t('common.acik_2') }]} />
                  </div>
                  <div className="w-[108px] shrink-0">
                    <Segmented label={t('settings.renk_paleti')} value={palette} onChange={setPalette} options={[{ value: 'mono', label: t('settings.palet_mono') }, { value: 'beige', label: t('settings.palet_bej') }]} />
                  </div>
                </motion.div>
                {systemRows({ live, save }).map((row) => <Choice key={row.id} row={row} open={open === row.id} onToggle={() => onToggle(row.id)} />)}
                <motion.div layout="position" className="mt-1 grid shrink-0 grid-cols-3 gap-1.5">
                  <LinkTile icon={Smartphone} label={t('footprint.baslik')} onClick={() => setFootprint(true)} />
                  <LinkTile
                    icon={Speaker}
                    label={t('audio_focus.baslik')}
                    value={focusStatus.label}
                    detail={focusDetail || undefined}
                    external
                    data-testid="dex-multi-focus-open"
                    onClick={() => openAll(MULTI_FOCUS_TARGET)}
                  />
                  <LinkTile icon={Settings} label={t('flyout.tum_ayarlar')} external onClick={() => openAll()} />
                </motion.div>
              </LayoutGroup>
            </Scroll>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default DexSettings;
