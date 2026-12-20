// The detailed controls of ONE window that its own Hub does not offer: density and resolution strategy, as two sections of
// which one is open and fills the rest of the screen (no scrolling). Density has four ways and one of them is in force, so it
// is one section with four modes rather than four blocks. Pressing a way puts it in force at once, carrying the picture over:
// Manual starts at the DPI shown now, Area at the dp that gives the same picture, Automatic at its level nearest to it — so a
// switch alone moves nothing by surprise, and no "Apply" is needed.
//
// Dynamic DP is on while the density follows the window's size (Automatic, Area, Phone) and OFF while it is a fixed figure (Manual). While it
// is off the section SAYS so, and nothing it offers takes effect by itself: the fixed DPI's slider and the other ways are a draft (with the DPI
// they would give) until "Apply" / "Apply and turn on" — someone setting a value may want it to take effect only when it is right (and a
// stream renegotiated at every stop of a slider showed a broken picture).
import React, { useEffect, useState } from 'react';
import { LayoutGroup, motion, MotionConfig } from 'framer-motion';
import { Gauge, Globe, Grid2x2, Plus, Ruler, SlidersHorizontal, Smartphone, Sparkles, X } from 'lucide-react';
import { useWindowStore } from '../window/windowStore.js';
import { useSystemStore } from '../state/systemStore.js';
import { useLiveSettings } from '../settings/liveSettings.js';
import { DPI_PRESETS, RESOLUTION_OPTIONS, TARGET_DP } from '../taskbar/dexOptions.js';
import { AUTO_DENSITY_LEVELS } from '../window/windowStore.js';
import { SETTINGS_MAX_DPI, SETTINGS_MIN_DPI, customModeOf, customResolutionOf, customSizeIssue, CUSTOM_RESOLUTION_MAX, CUSTOM_RESOLUTION_MIN } from '../window/windowMath/index.js';
import { addCustomResolution, customResolutionLabel, loadCustomResolutions, removeCustomResolution } from '../window/customResolutions.js';
import { RollingNumber } from '../ui/RollingNumber.jsx';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { useFlyoutStore } from './flyoutStore.js';
import { Chip, Segmented, Slider } from './parts.jsx';
import { Ink, Pill, REVEAL, Section, SPRING, Tile } from './Expandable.jsx';
import { RESOLUTION_ICONS } from './optionIcons.js';
import { DP_AUTO, FOLLOW, readWindowTuning } from './tuningModel.js';

const DP_MIN = 350;
const DP_MAX = 1120;
const levelName = (level) => ({ close: t('taskbar.oto_yakin'), medium: t('taskbar.oto_orta_varsayilan'), wide: t('taskbar.oto_genis') }[level]);
// "Oto · Orta (varsayılan)" → "Orta": the section and the mode already say the rest.
const shortLevel = (level) => levelName(level).replace(/\s*\(.*\)\s*$/, '').replace(/^.*·\s*/, '');
const shortName = (label) => label.replace(/\s*\([^)]*\)\s*$/, '');
const note = 'rounded-xl border border-dashed border-border/70 px-3 py-2.5 text-[11px] leading-4 text-muted-foreground';

export default function WindowTuning({ win }) {
  const live = useLiveSettings() || {};
  const section = useFlyoutStore((s) => s.section);
  const view = readWindowTuning({ win, live });
  if (!view.tunable) return <p className={note}>{t('taskbar.calisma_alani_gorevlerinin_yogunlugu')}</p>;
  // A locked resolution has nothing to open.
  const open = view.locked ? 'density' : section;
  const show = (id) => () => useFlyoutStore.setState({ section: id });
  return (
    <MotionConfig reducedMotion="user" transition={SPRING}>
      <LayoutGroup id={win.id}>
        <Density win={win} view={view} live={live} open={open === 'density'} onOpen={show('density')} />
        <Resolution win={win} view={view} open={open === 'resolution'} onOpen={show('resolution')} />
      </LayoutGroup>
    </MotionConfig>
  );
}

const MODE_ICONS = { auto: Sparkles, custom: SlidersHorizontal, target: Ruler, phone: Smartphone };
const policyFor = (mode, value) => ({
  auto: { mode: 'auto', density: value },
  custom: { mode: 'custom', dpi: value },
  target: { mode: 'target', dp: value },
  phone: { mode: 'phone' },
}[mode]);

const clamp = (value, min, max) => Math.min(max, Math.max(min, Math.round(value)));

export function Density({ win, view, live, open, onOpen }) {
  const [preview, setPreview] = useState(null);      // the slider under the finger
  // The way just pressed, until the window reports it (the store answers after the phone is asked): the ink moves at once.
  const [asked, setAsked] = useState(null);          // { mode, value }
  // While dynamic DP is off: the way and value being set up, NOT in force. { mode, value } or null.
  const [draft, setDraft] = useState(null);
  useEffect(() => { setDraft(null); }, [win.id]);    // a draft belongs to its window: another window in focus starts clean
  const ready = useSystemStore((s) => Number(s.deviceProfile?.phone_density) > 0);
  const off = !view.smartResize;
  const applied = view.policy.mode;
  const mode = asked?.mode ?? applied;
  useEffect(() => {
    if (asked && asked.mode === applied) setAsked(null);
  }, [asked, applied]);
  const apply = (policy, value) => {
    setPreview(null);
    if (policy.mode !== applied) setAsked({ mode: policy.mode, value });
    const done = useWindowStore.getState().setWindowDpiPolicy(win.id, policy);
    done?.catch?.(() => setAsked(null));
  };

  const figuresFor = (policy) => readWindowTuning({ win: { ...win, dpiPolicy: policy }, live });
  // A way starts where the picture is now: Manual at this DPI, Area at the dp that draws the same picture, Automatic at its
  // level nearest to it (the remembered level wins a tie).
  const startOf = (next) => {
    if (next === 'custom') return clamp(view.dpi, SETTINGS_MIN_DPI, SETTINGS_MAX_DPI);
    if (next === 'target') return clamp(view.swDp ?? DP_AUTO, DP_MIN, DP_MAX);
    if (next === 'auto') {
      let best = view.level;
      let gap = Math.abs(figuresFor(policyFor('auto', best)).dpi - view.dpi);
      for (const level of AUTO_DENSITY_LEVELS) {
        const d = Math.abs(figuresFor(policyFor('auto', level)).dpi - view.dpi);
        if (d < gap) { best = level; gap = d; }
      }
      return best;
    }
    return null;
  };
  const fixed = applied === 'custom' && !off;       // dynamic DP is off: the DPI is a fixed figure
  useEffect(() => {
    if (!fixed && draft) setDraft(null);            // it is on (or gone): nothing is waiting any more
  }, [fixed, draft]);
  const choose = (next) => () => {
    if (fixed) {
      // Off stays off: another way (or a new fixed DPI) is only SET UP here; "Apply" / "Apply and turn on" puts it in force.
      setDraft(next === 'custom' ? null : { mode: next, value: startOf(next) });
      return;
    }
    if (next === mode) return;
    const value = startOf(next);
    apply(policyFor(next, value), value);
  };
  const turnOn = (policy, value) => {
    setDraft(null);
    apply(policy, value);
  };
  // The way whose controls are showing: the draft's while one is being set up.
  const shownMode = draft ? draft.mode : mode;
  const pick = (value) => {
    if (!fixed) return apply(policyFor(mode, value), value);
    const way = draft ? draft.mode : 'custom';
    // The fixed DPI put back where it is: nothing is waiting any more.
    setDraft(way === 'custom' && value === view.dpi ? null : { mode: way, value });
    return undefined;
  };
  const chosenValue = draft
    ? draft.value
    : asked ? asked.value : { auto: view.level, custom: view.dpi, target: view.targetDp, phone: null }[mode];
  const draftDpi = draft ? (draft.mode === 'custom' ? draft.value : figuresFor(policyFor(draft.mode, draft.value)).dpi) : null;
  // What the figures say: the window as it is, as it is about to be, or as the slider under the finger would make it.
  const shown = asked || (preview != null && mode === 'target')
    ? figuresFor(policyFor(mode, mode === 'target' ? preview ?? chosenValue : chosenValue))
    : view;
  const dpi = mode === 'custom' && preview != null ? preview : shown.dpi;

  const modes = [
    { value: 'auto', name: t('common.otomatik') },
    { value: 'custom', name: t('clipboard.manual') },
    { value: 'target', name: t('flyout.alan') },
    { value: 'phone', name: t('common.telefon'), disabled: !ready && mode !== 'phone' },
  ];
  const ModeIcon = MODE_ICONS[mode] ?? Sparkles;
  return (
    <Section
      id="density"
      icon={Gauge}
      title={t('taskbar.yogunluk')}
      open={open}
      onOpen={onOpen}
      value={<Pill inkId="density-ink" textId="density-value" icon={ModeIcon} iconId={`density-icon-${mode}`} unit="DPI" textClass="text-[12px] leading-none tracking-[-0.03em]"><RollingNumber value={shown.dpi} /></Pill>}
    >
      {/* The one place the figures are read: nothing below writes them again. */}
      <div className="relative flex h-11 shrink-0 items-center text-primary-foreground">
        <Ink id="density-ink" radius={14} />
        <Reading value={dpi} unit="DPI" title={t('taskbar.etkin_dpi')} id="density-value" />
        <motion.span {...REVEAL} aria-hidden="true" className="relative h-5 w-px bg-primary-foreground/15" />
        <Reading
          value={mode === 'target' ? preview ?? chosenValue : shown.swDp}
          unit="dp"
          title={mode === 'target' ? t('common.mantiksal_alan_target_dp') : t('taskbar.en_kucuk_genislik')}
        />
      </div>
      {off ? (
        <>
          <DynamicState on={false} />
          <motion.p {...REVEAL} className={note}>{t('taskbar.gercek_cozunurluk_kapali_dpi_ve')}</motion.p>
        </>
      ) : (
        <>
          <DynamicState
            on={!fixed}
            draft={Boolean(draft)}
            dpi={view.dpi}
            draftDpi={draftDpi}
            draftTurnsOn={Boolean(draft) && draft.mode !== 'custom'}
            onTurnOn={() => { const value = startOf('auto'); turnOn(policyFor('auto', value), value); }}
            onApply={() => draft && turnOn(policyFor(draft.mode, draft.value), draft.value)}
            onDiscard={() => setDraft(null)}
          />
          <div role="group" aria-label={t('taskbar.yogunluk_kipi')} className="grid shrink-0 grid-cols-4 gap-1">
            {modes.map((item) => (
              <Tile
                key={item.value}
                icon={MODE_ICONS[item.value]}
                iconId={`density-icon-${item.value}`}
                name={item.name}
                label={item.name}
                disabled={item.disabled}
                chosen={mode === item.value}
                looking={Boolean(draft) && draft.mode === item.value}
                onClick={choose(item.value)}
                inkId="density-mode"
              />
            ))}
          </div>
          <motion.div key={shownMode} {...REVEAL} className="flex min-h-0 flex-1 flex-col justify-center gap-1.5">
            {shownMode === 'auto' && (
              <Segmented
                label={t('common.oto')}
                value={chosenValue}
                onChange={pick}
                options={AUTO_DENSITY_LEVELS.map((level) => ({ value: level, label: shortLevel(level) }))}
              />
            )}
            {shownMode === 'custom' && (
              <>
                <Slider label={t('common.ozel_dpi_yogunlugu')} unit="DPI" min={SETTINGS_MIN_DPI} max={SETTINGS_MAX_DPI} step={2} value={chosenValue} onPreview={setPreview} onCommit={pick} />
                <Presets items={DPI_PRESETS} current={chosenValue} onPick={pick} />
              </>
            )}
            {shownMode === 'target' && (
              <>
                <Slider label={t('common.mantiksal_alan_target_dp')} unit="dp" min={DP_MIN} max={DP_MAX} step={10} value={chosenValue} onPreview={setPreview} onCommit={pick} />
                <Presets items={TARGET_DP} current={chosenValue} onPick={pick} />
              </>
            )}
            {shownMode === 'phone' && <p className="px-1 text-center text-[11.5px] leading-4 text-muted-foreground">{t('taskbar.telefondaki_duzenle_acilir_dpi_target')}</p>}
          </motion.div>
        </>
      )}
    </Section>
  );
}

/**
 * Says so when dynamic DP is OFF for this window, and is the one explicit way to turn it on. While it is on there is nothing to say: it is the
 * normal state, and the row's height is what the page has no room for. Off with a draft shows what the DPI would become; nothing here is
 * applied until the button is pressed.
 */
function DynamicState({ on, draft = false, dpi, draftDpi, draftTurnsOn = false, onTurnOn, onApply, onDiscard }) {
  if (on) return null;
  // ONE row (the section has no room to scroll): the state, and what matters with it — the fixed DPI while off, the DPI a draft would give.
  const label = draft && draftDpi != null
      ? t(draftTurnsOn ? 'taskbar.dinamik_dp_taslak_not' : 'taskbar.dinamik_dp_taslak_sabit', { dpi: draftDpi })
      : `${t('taskbar.dinamik_dp_kapali')}${dpi != null ? ` · ${dpi} DPI` : ''}`;
  return (
    <div className="shrink-0" data-dynamic-dp="off">
      <div className="flex h-7 items-center gap-2 rounded-xl bg-muted pl-3 pr-1">
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-muted-foreground/60" />
        <span role="status" title={!draft ? t('taskbar.dinamik_dp_sabit', { dpi }) : undefined} className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-foreground">{label}</span>
        {!draft && onTurnOn && (
          <button type="button" onClick={onTurnOn} className="h-6 shrink-0 cursor-pointer rounded-lg bg-primary px-2.5 text-[11px] font-semibold text-primary-foreground outline-none transition-transform active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ring">
            {t('taskbar.dinamik_dp_ac')}
          </button>
        )}
        {draft && (
          <>
            <button type="button" onClick={onDiscard} className="h-6 shrink-0 cursor-pointer rounded-lg px-2 text-[11px] font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              {t('common.vazgec')}
            </button>
            <button type="button" onClick={onApply} className="h-6 shrink-0 cursor-pointer rounded-lg bg-primary px-2.5 text-[11px] font-semibold text-primary-foreground outline-none transition-transform active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-ring">
              {draftTurnsOn ? t('taskbar.dinamik_dp_uygula') : t('flyout.uygula')}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** A figure of the ink block. `id`: this one arrives from the closed section's pill. */
function Reading({ value, unit, title, id }) {
  return (
    <p title={title} aria-label={`${title}: ${value ?? '—'} ${unit}`} className="relative flex min-w-0 flex-1 items-baseline justify-center gap-1">
      <motion.span layoutId={id} {...(id ? {} : REVEAL)} className="inline-block text-[22px] font-semibold leading-none tracking-[-0.03em] tabular-nums">
        {value == null ? '—' : <RollingNumber value={value} />}
      </motion.span>
      <motion.span {...REVEAL} className="text-[10.5px] font-semibold text-primary-foreground/60">{unit}</motion.span>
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

export function Resolution({ win, view, open, onOpen }) {
  const [editing, setEditing] = useState(false);
  const current = view.resolution;
  const set = (mode) => useWindowStore
    .getState()
    .setWindowOverride(win.id, 'resolution_mode', mode === FOLLOW ? null : mode, { apply: view.smartResize })
    ?.catch?.(() => {});
  const tile = (value, name, label, icon) => (
    <Tile
      key={value}
      icon={icon}
      name={name}
      label={label}
      chosen={idOf(current) === value}
      onClick={() => set(value)}
      inkId="resolution-ink"
      textId={`resolution-name-${value}`}
      iconId={`resolution-icon-${value}`}
    />
  );
  const option = (item) => tile(item.value, shortName(item.label), item.tag?.includes('×') ? `${item.label} · ${item.tag}` : item.label, RESOLUTION_ICONS[item.value]);
  const custom = customResolutionOf(current) ? customResolutionLabel(current) : null;
  const chosenName = current === FOLLOW ? t('taskbar.genele_uy') : custom ?? shortName(RESOLUTION_OPTIONS.find((item) => item.value === current)?.label ?? current);
  if (view.locked) {
    return <Section id="resolution" icon={Grid2x2} title={t('taskbar.cozunurluk_stratejisi')} fixed value={<span className="shrink-0 text-[11px] font-semibold text-muted-foreground">{view.lockedWhy}</span>} />;
  }
  return (
    <Section
      id="resolution"
      icon={Grid2x2}
      title={t('taskbar.cozunurluk_stratejisi')}
      open={open}
      onOpen={() => { setEditing(false); onOpen(); }}
      value={<Pill inkId="resolution-ink" textId={`resolution-name-${idOf(current)}`} icon={current === FOLLOW ? Globe : custom ? Plus : RESOLUTION_ICONS[current]} iconId={`resolution-icon-${idOf(current)}`} textClass="text-[11.5px] leading-[14px]">{chosenName}</Pill>}
    >
      {/* Adaptive first, fixed sizes under them, a little more air between the two: no group names (they made the DeX panel's
          Window page 32 px taller than its page, so it scrolled). The tiles' icons and tooltips tell the two apart. */}
      <div className="grid shrink-0 grid-cols-3 gap-1.5" aria-label={t('flyout.uyarlanan')} role="group">
        {tile(FOLLOW, t('taskbar.genele_uy'), t('taskbar.genele_uy'), Globe)}
        {RESOLUTION_OPTIONS.filter((item) => ADAPTIVE.includes(item.value)).map(option)}
      </div>
      {editing ? (
        <CustomSizes current={current} onPick={set} onClose={() => setEditing(false)} />
      ) : (
        <>
          <div className="mt-1 grid shrink-0 grid-cols-3 gap-1.5" aria-label={t('flyout.sabit_boyut')} role="group">
            {RESOLUTION_OPTIONS.filter((item) => !ADAPTIVE.includes(item.value)).map(option)}
            <Tile icon={Plus} name={custom ?? t('common.ozel')} label={t('taskbar.ozel_boyut')} chosen={Boolean(custom)} onClick={() => setEditing(true)} inkId="resolution-ink" textId="resolution-name-custom" iconId="resolution-icon-custom" />
          </div>
        </>
      )}
    </Section>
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
    <motion.div {...REVEAL} className="flex min-h-0 flex-1 flex-col gap-1.5">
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
        <p role="alert" className="shrink-0 text-[10.5px] leading-[14px] text-destructive">{t('taskbar.ozel_boyut_aralik', { min: CUSTOM_RESOLUTION_MIN, max: CUSTOM_RESOLUTION_MAX })}</p>
      )}
    </motion.div>
  );
}
