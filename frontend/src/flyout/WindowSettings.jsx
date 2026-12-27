// How ONE window is drawn: density and resolution. One page for both of its homes (the taskbar's DeX panel and the tray panel's Window
// tab), and the tile that opens it. Everything is on screen at once; nothing folds, nothing scrolls.
//
// Density has four ways and one of them is in force. Pressing a way puts it in force at once, carrying the picture over: Manual starts at
// the DPI shown now, Area at the dp that gives the same picture, Automatic at its level nearest to it — so a switch alone moves nothing by
// surprise. Only a FIXED figure (Manual) is set up before it is applied: its slider is a draft until "Apply", because a stream
// renegotiated at every stop of a slider showed a broken picture.
import React, { useEffect, useState } from 'react';
import { AppWindow, ChevronRight, Gauge, Globe, Grid2x2, Plus, X } from 'lucide-react';
import { useWindowStore, AUTO_DENSITY_LEVELS } from '../window/windowStore.js';
import { useSystemStore } from '../state/systemStore.js';
import { updateSettings } from '../settings/liveSettings.js';
import { DPI_PRESETS, RESOLUTION_OPTIONS, TARGET_DP } from '../taskbar/dexOptions.js';
import { SETTINGS_MAX_DPI, SETTINGS_MIN_DPI, customModeOf, customResolutionOf, customSizeIssue, CUSTOM_RESOLUTION_MAX, CUSTOM_RESOLUTION_MIN } from '../window/windowMath/index.js';
import { addCustomResolution, customResolutionLabel, loadCustomResolutions, removeCustomResolution } from '../window/customResolutions.js';
import { RollingNumber } from '../ui/RollingNumber.jsx';
import AppIcon from '../ui/AppIcon.jsx';
import { InkFill, PRESS, TILE } from '../ui/Bento.jsx';
import { cn } from '../lib/utils.js';
import { isMirrorPackage } from '../window/mirrorPackage.js';
import { t } from '../i18n/index.js';
import { Chip, Segmented, Slider } from './parts.jsx';
import { RESOLUTION_ICONS } from './optionIcons.js';
import { DP_AUTO, FOLLOW, readWindowTuning } from './tuningModel.js';

const DP_MIN = 350;
const DP_MAX = 1120;
const levelName = (level) => ({ close: t('taskbar.oto_yakin'), medium: t('taskbar.oto_orta_varsayilan'), wide: t('taskbar.oto_genis') }[level]);
// "Oto · Orta (varsayılan)" → "Orta": the card and the mode already say the rest.
const shortLevel = (level) => levelName(level).replace(/\s*\(.*\)\s*$/, '').replace(/^.*·\s*/, '');
const shortName = (label) => label.replace(/\s*\([^)]*\)\s*$/, '');
const policyFor = (mode, value) => ({
  auto: { mode: 'auto', density: value },
  custom: { mode: 'custom', dpi: value },
  target: { mode: 'target', dp: value },
  phone: { mode: 'phone' },
}[mode]);
const clamp = (value, min, max) => Math.min(max, Math.max(min, Math.round(value)));

function Note({ children }) {
  return <p className={cn(TILE, 'flex flex-1 items-center justify-center px-8 text-center text-[12px] leading-[18px] text-muted-foreground')}>{children}</p>;
}

/** The page. Keyed by the window at its host: a slider mid-way never carries over to another one. */
export function WindowSettings({ win, windows, live }) {
  const view = readWindowTuning({ win, live });
  return (
    <div className="flex h-full flex-col gap-2">
      {windows.length > 1 && <WindowChips windows={windows} target={win} />}
      {view.tunable
        ? <><Density win={win} view={view} live={live} /><Resolution win={win} view={view} /></>
        : <Note>{t('taskbar.calisma_alani_gorevlerinin_yogunlugu')}</Note>}
    </div>
  );
}

/** The way density is set now, and how to change it. `asked`: just pressed, until the window reports it. */
function useDensity(win, live, view) {
  const [asked, setAsked] = useState(null);          // { mode, value }: the ink moves at once
  const applied = view.policy.mode;
  useEffect(() => {
    if (asked && asked.mode === applied) setAsked(null);
  }, [asked, applied]);
  const apply = (policy, value) => {
    if (policy.mode !== applied) setAsked({ mode: policy.mode, value });
    useWindowStore.getState().setWindowDpiPolicy(win.id, policy)?.catch?.(() => setAsked(null));
  };
  const figuresFor = (policy) => readWindowTuning({ win: { ...win, dpiPolicy: policy }, live });
  // A way starts where the picture is now (see the head of this file; the remembered level wins a tie).
  const startOf = (next) => {
    if (next === 'custom') return clamp(view.dpi, SETTINGS_MIN_DPI, SETTINGS_MAX_DPI);
    if (next === 'target') return clamp(view.swDp ?? DP_AUTO, DP_MIN, DP_MAX);
    if (next !== 'auto') return null;
    let best = view.level;
    let gap = Math.abs(figuresFor(policyFor('auto', best)).dpi - view.dpi);
    for (const level of AUTO_DENSITY_LEVELS) {
      const d = Math.abs(figuresFor(policyFor('auto', level)).dpi - view.dpi);
      if (d < gap) { best = level; gap = d; }
    }
    return best;
  };
  return { asked, mode: asked?.mode ?? applied, applied, apply, figuresFor, startOf };
}

export function Density({ win, view, live }) {
  const { asked, mode, applied, apply, figuresFor, startOf } = useDensity(win, live, view);
  const [preview, setPreview] = useState(null);      // the slider under the finger
  const [draft, setDraft] = useState(null);          // a fixed DPI being set up, NOT in force
  useEffect(() => { setDraft(null); setPreview(null); }, [win.id, applied]);
  const ready = useSystemStore((s) => Number(s.deviceProfile?.phone_density) > 0);

  const choose = (next) => {
    if (next === mode) return;
    const value = startOf(next);
    apply(policyFor(next, value), value);
  };
  const pick = (value) => {
    setPreview(null);
    if (mode === 'custom') setDraft(value === view.dpi ? null : value);
    else apply(policyFor(mode, value), value);
  };
  const chosenValue = draft ?? (asked ? asked.value : { auto: view.level, custom: view.dpi, target: view.targetDp, phone: null }[mode]);
  // What the figures say: the window as it is, or as what is being set up would make it.
  const setUp = mode === 'phone' ? null : preview ?? chosenValue;
  const shown = asked || draft != null || preview != null ? figuresFor(policyFor(mode, setUp)) : view;

  const modes = [
    { value: 'auto', label: t('common.otomatik') },
    { value: 'custom', label: t('clipboard.manual') },
    { value: 'target', label: t('flyout.alan') },
    { value: 'phone', label: t('common.telefon'), unavailable: !ready && mode !== 'phone' },
  ];
  return (
    <section aria-label={t('taskbar.yogunluk')} data-section="density" className={cn(TILE, 'flex shrink-0 flex-col gap-2 p-2.5')}>
      <header className="flex h-6 items-center gap-2 px-0.5">
        <Gauge className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
        <h3 className="min-w-0 flex-1 truncate text-[12.5px] font-semibold tracking-[-0.01em]">{t('taskbar.yogunluk')}</h3>
        {draft != null && (
          <>
            <button type="button" onClick={() => setDraft(null)} className={cn(PRESS, 'h-6 rounded-full px-2.5 text-[11.5px] font-semibold text-muted-foreground hover:text-foreground')}>{t('common.vazgec')}</button>
            <button type="button" onClick={() => { apply(policyFor('custom', draft), draft); setDraft(null); }} className={cn(PRESS, 'h-6 rounded-full bg-primary px-3 text-[11.5px] font-semibold text-primary-foreground')}>{t('flyout.uygula')}</button>
          </>
        )}
      </header>
      {/* The one place the figures are read: nothing below writes them again. */}
      <div className="grid h-[52px] shrink-0 grid-cols-2 items-center rounded-[14px] bg-primary text-primary-foreground">
        <Reading value={mode === 'custom' && setUp != null ? setUp : shown.dpi} unit="DPI" title={t('taskbar.etkin_dpi')} />
        <Reading value={mode === 'target' ? setUp : shown.swDp} unit="dp" title={mode === 'target' ? t('common.mantiksal_alan_target_dp') : t('taskbar.en_kucuk_genislik')} className="border-l border-primary-foreground/15" />
      </div>
      {!view.smartResize ? (
        <div className="flex items-center gap-3 px-1">
          <p className="min-w-0 flex-1 text-[11.5px] leading-4 text-muted-foreground">{t('taskbar.gercek_cozunurluk_kapali_dpi_ve')}</p>
          <button type="button" onClick={() => updateSettings({ dynamic_resolution_enabled: true }).catch(() => {})} className={cn(PRESS, 'h-8 shrink-0 rounded-full bg-primary px-4 text-[12px] font-semibold text-primary-foreground')}>{t('common.ac')}</button>
        </div>
      ) : (
        <>
          <Segmented ink label={t('taskbar.yogunluk_kipi')} value={mode} onChange={choose} options={modes} />
          {/* One height for all four ways: changing the way moves nothing under it. */}
          <div className="flex h-[62px] shrink-0 flex-col justify-center gap-1">
            {mode === 'auto' && <Levels value={chosenValue} onChange={pick} />}
            {mode === 'custom' && (
              <>
                <Slider label={t('common.ozel_dpi_yogunlugu')} unit="DPI" min={SETTINGS_MIN_DPI} max={SETTINGS_MAX_DPI} step={2} value={chosenValue} onPreview={setPreview} onCommit={pick} />
                <Presets items={DPI_PRESETS} current={chosenValue} onPick={pick} />
              </>
            )}
            {mode === 'target' && (
              <>
                <Slider label={t('common.mantiksal_alan_target_dp')} unit="dp" min={DP_MIN} max={DP_MAX} step={10} value={chosenValue} onPreview={setPreview} onCommit={pick} />
                <Presets items={TARGET_DP} current={chosenValue} onPick={pick} />
              </>
            )}
            {mode === 'phone' && <p className="px-3 text-center text-[11.5px] leading-4 text-muted-foreground">{t('taskbar.telefondaki_duzenle_acilir_dpi_target')}</p>}
          </div>
        </>
      )}
    </section>
  );
}

const Levels = ({ value, onChange }) => (
  <Segmented label={t('common.oto')} value={value} onChange={onChange} options={AUTO_DENSITY_LEVELS.map((level) => ({ value: level, label: shortLevel(level) }))} />
);

function Reading({ value, unit, title, className }) {
  return (
    <p title={title} aria-label={`${title}: ${value ?? '—'} ${unit}`} className={cn('flex min-w-0 items-baseline justify-center gap-1', className)}>
      <span className="text-[24px] font-semibold leading-none tracking-[-0.03em] tabular-nums">{value == null ? '—' : <RollingNumber value={value} />}</span>
      <span className="text-[11px] font-semibold text-primary-foreground/60">{unit}</span>
    </p>
  );
}

function Presets({ items, current, onPick }) {
  return (
    <div className="flex justify-between gap-1">
      {items.map((preset) => (
        <Chip key={preset.value} aria-label={preset.label} title={`${preset.label} · ${preset.hint}`} chosen={current === Number(preset.value)} onClick={() => onPick(Number(preset.value))}>
          {preset.value}
        </Chip>
      ))}
    </div>
  );
}

const ADAPTIVE = ['dynamic', 'dynamic_fix'];
/** A saved custom size has no option of its own: they all travel as "custom". */
const idOf = (mode) => (customResolutionOf(mode) ? 'custom' : mode);

export function Resolution({ win, view }) {
  const [editing, setEditing] = useState(false);
  const current = view.resolution;
  const set = (mode) => useWindowStore
    .getState()
    .setWindowOverride(win.id, 'resolution_mode', mode === FOLLOW ? null : mode, { apply: view.smartResize })
    ?.catch?.(() => {});
  const mirror = view.locked && isMirrorPackage(win.package);
  const custom = customResolutionOf(current) ? customResolutionLabel(current) : null;
  const tile = (value, name, label, Icon, onClick = () => set(value)) => {
    const chosen = idOf(current) === value;
    return (
      <button key={value} type="button" aria-pressed={chosen} aria-label={label} data-tooltip={label} data-tooltip-cut={label === name ? '' : undefined} onClick={onClick} className={cn(PRESS, 'relative flex min-h-0 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl bg-muted px-1 hover:bg-accent')}>
        <InkFill on={chosen} />
        <Icon className={cn('relative size-4 shrink-0 transition-colors duration-200', chosen && 'text-primary-foreground')} strokeWidth={1.8} />
        <span className={cn('relative w-full truncate text-center text-[11.5px] font-semibold leading-[14px] transition-colors duration-200', chosen && 'text-primary-foreground')}>{name}</span>
      </button>
    );
  };
  const option = (item) => tile(item.value, shortName(item.label), item.tag?.includes('×') ? `${item.label} · ${item.tag}` : item.label, RESOLUTION_ICONS[item.value]);
  return (
    <section aria-label={t('taskbar.cozunurluk_stratejisi')} data-section="resolution" className={cn(TILE, 'flex min-h-0 flex-1 flex-col gap-2 p-2.5')}>
      <header className="flex h-6 shrink-0 items-center gap-2 px-0.5">
        <Grid2x2 className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
        <h3 className="min-w-0 flex-1 truncate text-[12.5px] font-semibold tracking-[-0.01em]">{t('taskbar.cozunurluk_stratejisi')}</h3>
        {view.locked && !mirror && <span className="shrink-0 text-[11.5px] text-muted-foreground">{view.lockedWhy}</span>}
      </header>
      {mirror ? <PhoneScreen name={view.lockedWhy} />
        : view.locked ? <p className="flex flex-1 items-center justify-center px-6 text-center text-[12px] leading-[17px] text-muted-foreground">{t('window.goruntu_boyutu_px_ve_dpi_sabit')}</p>
          : editing ? <CustomSizes current={current} onPick={set} onClose={() => setEditing(false)} />
            : (
              // What follows the window first, then the fixed sizes.
              <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-3 gap-1.5">
                {tile(FOLLOW, t('taskbar.genele_uy'), t('taskbar.genele_uy'), Globe)}
                {RESOLUTION_OPTIONS.filter((item) => ADAPTIVE.includes(item.value)).map(option)}
                {RESOLUTION_OPTIONS.filter((item) => !ADAPTIVE.includes(item.value)).map(option)}
                {tile('custom', custom ?? t('common.ozel'), t('taskbar.ozel_boyut'), Plus, () => setEditing(true))}
              </div>
            )}
    </section>
  );
}

/** The mirrored screen has the phone's own size, and nothing to choose: the screen, in its proportions, with its pixels. */
function PhoneScreen({ name }) {
  const width = useSystemStore((s) => s.deviceProfile?.phone_width);
  const height = useSystemStore((s) => s.deviceProfile?.phone_height);
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center gap-5 rounded-xl bg-muted p-4">
      <span aria-hidden="true" className="relative h-44 shrink-0 rounded-2xl border-2 border-foreground/70 bg-card" style={{ aspectRatio: width && height ? `${width} / ${height}` : '9 / 20' }}>
        <span className="absolute left-1/2 top-1.5 size-1.5 -translate-x-1/2 rounded-full bg-foreground/70" />
      </span>
      <p className="flex min-w-0 flex-col gap-1">
        <span className="text-[12px] font-semibold text-muted-foreground">{name}</span>
        {width && height && <span className="text-[22px] font-semibold leading-none tracking-[-0.03em] tabular-nums">{width} × {height}</span>}
      </p>
    </div>
  );
}

/** The saved sizes and a new one, in the place of the fixed tiles. */
function CustomSizes({ current, onPick, onClose }) {
  const [saved, setSaved] = useState(loadCustomResolutions);
  const [w, setW] = useState('');
  const [h, setH] = useState('');
  const next = customModeOf(w, h);
  // A size in use that this computer no longer remembers is still shown as chosen.
  const sizes = customResolutionOf(current) && !saved.includes(current) ? [...saved, current] : saved;
  const add = (event) => {
    event.preventDefault();
    if (!next) return;
    setSaved(addCustomResolution(next));
    onPick(next);
    setW('');
    setH('');
  };
  const input = 'h-8 w-16 rounded-full border border-border bg-background text-center text-[12px] font-semibold tabular-nums outline-none [appearance:textfield] focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-inner-spin-button]:appearance-none';
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
      <div className="flex shrink-0 items-center justify-between">
        <p className="px-0.5 text-[11.5px] font-semibold text-muted-foreground">{t('taskbar.ozel_boyut')}</p>
        <button type="button" aria-label={t('ui.geri')} onClick={onClose} className="grid size-6 cursor-pointer place-items-center rounded-full bg-muted text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <X className="size-3.5" strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>
      <div className="dex-scroll flex min-h-0 flex-1 flex-wrap content-start gap-1.5 overflow-y-auto pt-0.5">
        {sizes.map((mode) => (
          <span key={mode} className="group relative">
            <Chip chosen={current === mode} onClick={() => onPick(mode)}>{customResolutionLabel(mode)}</Chip>
            <button
              type="button"
              aria-label={t('taskbar.ozel_boyut_kaldir', { size: customResolutionLabel(mode) })}
              onClick={() => setSaved(removeCustomResolution(mode))}
              className="absolute -right-1 -top-1 grid size-4 cursor-pointer place-items-center rounded-full border border-border bg-card text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
            >
              <X className="size-2.5" strokeWidth={2.4} aria-hidden="true" />
            </button>
          </span>
        ))}
      </div>
      <form onSubmit={add} aria-label={t('taskbar.ozel_boyut')} className="flex shrink-0 items-center gap-1.5">
        <input type="number" inputMode="numeric" min={CUSTOM_RESOLUTION_MIN} max={CUSTOM_RESOLUTION_MAX} step="2" value={w} onChange={(e) => setW(e.target.value)} placeholder="600" aria-label="W" className={input} />
        <span aria-hidden="true" className="text-[11px] text-muted-foreground">×</span>
        <input type="number" inputMode="numeric" min={CUSTOM_RESOLUTION_MIN} max={CUSTOM_RESOLUTION_MAX} step="2" value={h} onChange={(e) => setH(e.target.value)} placeholder="700" aria-label="H" className={input} />
        <button type="submit" disabled={!next} className="ml-auto flex h-8 min-w-0 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3 text-[11.5px] font-semibold text-primary-foreground outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-35">
          <Plus className="size-3.5 shrink-0" strokeWidth={2.4} aria-hidden="true" />
          <span className="truncate">{t('taskbar.ozel_boyut_ekle')}</span>
        </button>
      </form>
      {customSizeIssue(w, h) === 'range' && (
        <p role="alert" className="shrink-0 text-[11px] leading-[14px] text-destructive">{t('taskbar.ozel_boyut_aralik', { min: CUSTOM_RESOLUTION_MIN, max: CUSTOM_RESOLUTION_MAX })}</p>
      )}
    </div>
  );
}

/** The open windows as chips; the one being tuned carries its name. Pressing another brings it forward and tunes it. */
export function WindowChips({ windows, target }) {
  return (
    <div role="group" aria-label={t('flyout.pencere_sec')} data-scope="window" className="no-scrollbar flex shrink-0 items-center gap-1 overflow-x-auto">
      {windows.map((win) => {
        const chosen = win.id === target.id;
        return (
          <button
            key={win.id}
            type="button"
            aria-pressed={chosen}
            aria-label={win.title}
            title={win.title}
            onClick={() => useWindowStore.getState().focusWindow?.(win.id)}
            className={cn(PRESS, 'flex h-8 shrink-0 items-center gap-1.5 rounded-full', chosen ? 'bg-muted pl-1 pr-3' : 'w-8 justify-center opacity-70 hover:bg-muted hover:opacity-100')}
          >
            <AppIcon pkg={win.package} displayName={win.title} size={22} />
            {chosen && <span className="max-w-[170px] truncate text-[12px] font-semibold">{win.title}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** The window itself, drawn in its own proportions with its app in it: what it is drawn at, the quick choice (closer or wider), and the way
 *  into its page. `children`: what its host adds under it. */
export function WindowTile({ win, windows, live, onOpen, className, children }) {
  if (!win) {
    return (
      <div className={cn(TILE, 'flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-8 text-center', className)}>
        <span className="grid size-14 place-items-center rounded-full bg-muted text-muted-foreground"><AppWindow className="size-6" strokeWidth={1.7} /></span>
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t('taskbar.acik_pencere_yok_bir_pencere_secince')}</p>
      </div>
    );
  }
  return <OpenWindow {...{ win, windows, live, onOpen, className, children }} />;
}

function OpenWindow({ win, windows, live, onOpen, className, children }) {
  const view = readWindowTuning({ win, live });
  const { mode, asked, apply } = useDensity(win, live, view);
  const ratio = win.canvasW && win.canvasH ? win.canvasW / win.canvasH : 16 / 10;
  const quick = view.tunable && view.smartResize;
  return (
    <div data-morph="window" className={cn(TILE, 'flex min-h-0 flex-1 flex-col gap-2 p-2.5', className)}>
      {windows.length > 1 && <WindowChips windows={windows} target={win} />}
      <button type="button" aria-label={`${t('panel.tune_window')}: ${win.title}`} onClick={onOpen} className={cn(PRESS, 'group flex min-h-0 flex-1 items-center gap-3.5 rounded-[14px] text-left')}>
        <span className="grid h-full max-h-[118px] w-[124px] shrink-0 place-items-center rounded-[14px] bg-muted p-2.5">
          <span aria-hidden="true" style={ratio > 1.25 ? { width: '100%', aspectRatio: ratio } : { height: '100%', aspectRatio: ratio }} className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border-2 border-foreground/80 bg-card">
            <span className="h-1.5 shrink-0 bg-foreground/80" />
            <span className="grid min-h-0 flex-1 place-items-center"><AppIcon pkg={win.package} displayName={win.title} size={28} /></span>
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-[16px] font-semibold leading-5 tracking-[-0.01em]"><span data-fly="title">{win.title}</span></span>
          {view.tunable && (
            <span className="mt-1 block truncate text-[11.5px] tabular-nums text-muted-foreground">
              {[`${view.dpi} DPI`, view.swDp && `${view.swDp} dp`].filter(Boolean).join(' · ')}
            </span>
          )}
          <span className="mt-2 inline-flex h-7 max-w-full items-center gap-0.5 rounded-full bg-primary pl-3 pr-2 text-[11.5px] font-semibold text-primary-foreground">
            <span className="truncate">{t('panel.tune_window')}</span>
            <ChevronRight className="size-3.5 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5" />
          </span>
        </span>
      </button>
      {quick && (
        <div className="shrink-0"><Levels value={mode === 'auto' ? asked?.value ?? view.level : null} onChange={(level) => apply(policyFor('auto', level), level)} /></div>
      )}
      {children}
    </div>
  );
}
