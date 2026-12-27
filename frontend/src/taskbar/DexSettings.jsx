// The taskbar's DeX panel (Ctrl+Alt+D). One home in two named groups: THIS window (drawn in its own proportions, with one quick choice),
// and ALL windows ("Picture", "Behaviour", the phone's settings, several apps' sound, its screen, appearance). A tile grows into its page (ui/Morph.jsx); there are no
// tabs and nothing folds open. The parts are the tray panel's own (flyout/WindowSettings, flyout/settingsParts, flyout/settingsRows),
// so both surfaces offer the same things the same way.
import React, { forwardRef, useEffect, useState } from 'react';
import { Frame, Layers, Settings, Smartphone, Speaker } from 'lucide-react';
import { PanelShell } from './PanelShell.jsx';
import { PhoneFootprintView } from './PhoneFootprint.jsx';
import GroupTitle from '../ui/GroupTitle.jsx';
import { IconButton } from '../ui/IconButton.jsx';
import { GoTile, PANEL_SIZE } from '../ui/Bento.jsx';
import { MorphStage } from '../ui/Morph.jsx';
import SubBar from '../flyout/SubBar.jsx';
import { WindowSettings, WindowTile } from '../flyout/WindowSettings.jsx';
import { AppearanceRow, BehaviourPage, LinkTile, PicturePage, SwitchGrid } from '../flyout/settingsParts.jsx';
import { generalRows, smartResizeOn, systemRows } from '../flyout/settingsRows.js';
import { useSystemStore } from '../state/systemStore.js';
import { useWindowStore } from '../window/windowStore.js';
import { updateSettings, useLiveSettings } from '../settings/liveSettings.js';
import { openOpenDexSettings } from '../settings/SettingsPanel.jsx';
import { useAudioFocusStore } from '../state/audioFocusStore.js';
import { MULTI_FOCUS_TARGET } from '../audioFocus/MultiFocusChip.jsx';
import { detailText, statusOf } from '../audioFocus/focusText.js';
import { pushEscapeHandler } from '../lib/escapeStack.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { useVideoCodecs } from '../state/videoCodecStore.js';

// The option lists live in their own module; they are still offered from here for older imports.
export * from './dexOptions.js';

// The page the panel was left on: it opens there again.
const memory = { page: null };
/** For tests: forget where the panel was left. */
export function resetDexPanelMemory() {
  memory.page = null;
}

const save = (patch) => updateSettings(patch).then(() => true, () => false);

export const DexSettings = forwardRef(function DexSettings({ onClose, ...motionProps }, ref) {
  const live = useLiveSettings() || {};
  const windows = useWindowStore((s) => s.windows);
  // `focused` is the per-window flag the store keeps; without one, the first window that is not minimised.
  const win = windows.find((w) => w.focused && !w.minimized) || windows.find((w) => !w.minimized);
  const [page, setPageState] = useState(() => memory.page);   // null (home) | 'window' | 'picture' | 'behaviour' | 'footprint'
  const setPage = (name) => {
    memory.page = name;
    setPageState(name);
  };
  const codecs = useVideoCodecs();
  const apply = (options) => (smartResizeOn(live) ? useWindowStore.getState().applyDynamicResolutionToOpenWindows(options) : undefined);
  const general = generalRows({ live, save, apply, codecs });
  const system = systemRows({ live, save });
  // The window its page was about has gone.
  const view = page === 'window' && !win ? null : page;
  useEffect(() => {
    if (!view) return undefined;
    return pushEscapeHandler(() => setPage(null));
  }, [view]);
  const openAll = (target = null) => {
    useSystemStore.getState().openSettings();
    openOpenDexSettings(target);
    onClose?.();
  };

  const pages = {
    window: [win?.title || t('common.pencere'), () => win && <WindowSettings key={win.id} win={win} windows={windows} live={live} />],
    picture: [t('common.goruntu'), () => <PicturePage rows={general.choices} />],
    behaviour: [t('panel.behaviour'), () => <BehaviourPage rows={system} />],
  };

  return (
    <PanelShell ref={ref} {...motionProps} className={cn('right-4 sm:right-28', PANEL_SIZE)}>
        <MorphStage
          className="h-full"
          view={view}
          base={<Home win={win} windows={windows} live={live} general={general} system={system} onPage={setPage} openAll={openAll} />}
        >
          {(name) => (name === 'footprint'
            ? <div data-dex-page="footprint" className="dex-scroll h-full overflow-y-auto p-3"><PhoneFootprintView glass onBack={() => setPage(null)} /></div>
            : (
              <div data-dex-page={name} className="flex h-full flex-col">
                <SubBar title={pages[name][0]} onBack={() => setPage(null)} action={name !== 'window' && <span data-scope="global" data-tooltip={t('taskbar.yeni_acilan_pencerelere_oturumun')} data-tooltip-wrap="" className="shrink-0 cursor-default pr-1.5 text-[11.5px] text-muted-foreground">{t('taskbar.tum_pencereler')}</span>} />
                <div data-morph-fade className={cn('min-h-0 flex-1 px-3 pb-3', name !== 'window' && 'dex-scroll overflow-y-auto')}>{pages[name][1]()}</div>
              </div>
            ))}
        </MorphStage>
    </PanelShell>
  );
});

// ─── Home ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Two groups, each under its name: THIS window on top (its picture, one quick choice, the way into all of it), then what holds for
 *  every other window. */
function Home({ win, windows, live, general, system, onPage, openAll }) {
  // Several apps' sound: this panel shows its state and hands over to the one card that manages it (Settings › Sound).
  const focusSnap = useAudioFocusStore((s) => s.snap);
  const focusDetail = [
    detailText(focusSnap).text,
    focusSnap?.state === 'on' || focusSnap?.state === 'off' ? t('audio_focus.ram_ipucu') : null,
  ].filter(Boolean).join(' ');
  const flip = (row) => {
    row.toggle();
    // Switching "phone screen off" acts at once: the screen's power follows the new value.
    if (row.id === 'screen-off') useSystemStore.getState().setDisplayPowerState?.(row.checked);
  };
  /** A group tile says what its first choices stand at. */
  const stands = (rows, ids) => ids.map((id) => {
    const row = rows.find((one) => one.id === id);
    return row?.options.find((option) => option.value === row.current)?.name;
  }).filter(Boolean).join(' · ');
  return (
    <div data-dex-page="home" className="flex h-full flex-col gap-2 p-3">
      <header className="flex h-8 shrink-0 items-center gap-2 pl-1">
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-[-0.015em]">{t('taskbar.dex_ayarlari')}</h2>
        {/* Every setting of OpenDeX, not of one app. */}
        <IconButton label={t('taskbar.tum_opendex_ayarlarini_ac')} tooltipPosition="bottom" tooltipAlign="end" onClick={() => openAll()}>
          <Settings />
        </IconButton>
      </header>
      <GroupTitle>{t('panel.this_window')}</GroupTitle>
      <WindowTile win={win} windows={windows} live={live} onOpen={() => onPage('window')} />
      <GroupTitle hint={t('panel.all_windows_hint')} className="mt-1">{t('taskbar.tum_pencereler')}</GroupTitle>
      <div className="grid shrink-0 auto-rows-[52px] grid-cols-2 gap-2">
        <GoTile morph="picture" title={t('common.goruntu')} value={stands(general.choices, ['default-resolution', 'fps'])} lead={<Frame className="size-5" strokeWidth={1.8} />} onClick={() => onPage('picture')} />
        <GoTile morph="behaviour" title={t('panel.behaviour')} value={stands(system, ['handoff', 'header'])} lead={<Layers className="size-5" strokeWidth={1.8} />} onClick={() => onPage('behaviour')} />
        <LinkTile icon={Smartphone} morph="footprint" label={t('footprint.baslik')} onClick={() => onPage('footprint')} />
        <LinkTile icon={Speaker} label={t('audio_focus.baslik')} value={statusOf(focusSnap).label} detail={focusDetail || undefined} external data-testid="dex-multi-focus-open" onClick={() => openAll(MULTI_FOCUS_TARGET)} />
      </div>
      <SwitchGrid rows={general.switches} onToggle={flip} className="grid-cols-1" />
      <AppearanceRow />
    </div>
  );
}

export default DexSettings;
