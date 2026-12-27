// The tray panel's all-windows settings as data: switches, and choices that open in place (name, value in force, one tile per
// choice). Pure: what a row does goes through `save`, handed in by the screen. The option lists are the taskbar DeX panel's
// own, so both surfaces offer the same things.
import { Activity, AudioLines, Film, GripHorizontal, Grid2x2, Layers, Lock, LogOut, Maximize2, MonitorOff, PlaneLanding, ScanSearch, Smartphone, SquareX } from 'lucide-react';
import {
  APP_CLOSED_BEHAVIOR, BITRATE_OPTIONS, CANVAS_FIT, CODECS, FPS_OPTIONS, HANDOFF_WINDOWING, PRELANDING_CHOICES, RESOLUTION_OPTIONS,
  WINDOW_CLOSE_ACTIONS, WINDOW_MODES,
} from '../taskbar/dexOptions.js';
import { Globe, Lock as Locked, LockOpen, MousePointer2, Pin } from 'lucide-react';
import {
  BACKEND_FIT, FIT_MODES, HEADER_MODE_LABELS, HEADER_MODES, globalFitFromBackend, normalizeFitMode, normalizeHeaderMode, normalizePrelanding,
  normalizeWindowOverrides, prelandingModeOf,
} from '../window/windowStore.js';
import { isMirrorPackage } from '../window/mirrorPackage.js';
import { isFrontendOnlyWindow } from '../window/frontendOnly.js';
import { WINDOW_FIT } from '../taskbar/dexOptions.js';
import { codecTiles } from '../settings/codecSupport.js';
import { t } from '../i18n/index.js';
import {
  APP_CLOSED_ICONS, BITRATE_ICONS, CLOSE_ICONS, CODEC_ICONS, FIT_ICONS, FPS_ICONS, HANDOFF_ICONS, PRELANDING_ICONS, RESOLUTION_ICONS, withIcons,
} from './optionIcons.js';

/** A tile and a pill have room for the name alone: "1080p (16:9)" → "1080p". */
export const shortName = (label = '') => label.replace(/\s*\([^)]*\)\s*$/, '');

const tileName = (option) => {
  const name = shortName(option.label);
  return option.tag?.includes('×') && name.length > 9 ? name.split(/\s+/)[0] : name;
};

// Under a fixed resolution's tiles: its pixels.
const RESOLUTIONS = withIcons(RESOLUTION_OPTIONS, RESOLUTION_ICONS).map((option) => ({
  ...option,
  // A tile has ~80 px: a long fixed size keeps its first word there ('2K Masaüstü' → '2K') and says the rest under the tiles.
  name: option.value === 'phone_scale' ? t('common.telefon') : tileName(option),
  hint: option.tag?.includes('×') ? (tileName(option) === shortName(option.label) ? option.tag : `${shortName(option.label)} · ${option.tag}`) : undefined,
}));
const named = (options, icons = {}) => withIcons(options, icons).map((option) => ({ ...option, name: shortName(option.label) }));

export const smartResizeOn = (live) => (live?.dynamic_resolution_enabled === undefined ? true : Boolean(live.dynamic_resolution_enabled));

/** Defaults for every window: switches, then picture and stream. `apply` recomputes the open windows' streams; `codecs`: which video
 *  codecs the phone and this computer have (state/videoCodecStore.js). */
export function generalRows({ live, save, apply, codecs = null }) {
  const resolution = live.resolution_mode || 'dynamic_fix';
  const fit = live.video_fit_mode ? globalFitFromBackend(live.video_fit_mode) : 'fill';
  const bitrate = live.video_bit_rate !== undefined ? String(Math.round(live.video_bit_rate / 1_000_000)) : '8';
  const fps = live.max_fps ? String(live.max_fps) : '60';
  const codec = live.video_codec || 'h265';
  return {
    switches: [
      { id: 'smart-resize', icon: ScanSearch, label: t('taskbar.gercek_cozunurluk'), checked: smartResizeOn(live), toggle: () => save({ dynamic_resolution_enabled: !smartResizeOn(live) }) },
      { id: 'hover-header', icon: GripHorizontal, label: t('common.surukleyici_baslik_varsayilan'), checked: Boolean(live.header_hover_mode), toggle: () => save({ header_hover_mode: !live.header_hover_mode }) },
      { id: 'screen-off', icon: MonitorOff, label: t('taskbar.telefon_ekranini_kapat'), checked: Boolean(live.screen_off_while_mirroring), toggle: () => save({ screen_off_while_mirroring: !live.screen_off_while_mirroring }) },
      { id: 'flex-lock', icon: Lock, label: t('common.varsayilan_flex_dp_kilidi'), checked: Boolean(live.dp_lock_enabled), toggle: () => save({ dp_lock_enabled: !live.dp_lock_enabled }) },
    ],
    choices: [
      {
        id: 'default-resolution', icon: Grid2x2, title: t('taskbar.cozunurluk_stratejisi'), cols: 4, options: RESOLUTIONS, current: resolution,
        // The streams are recomputed from the SAVED setting: only after a save that worked.
        pick: (value) => save({ resolution_mode: value }).then((ok) => ok && apply({ explicitMode: true })),
      },
      { id: 'default-fit', icon: Maximize2, title: t('common.goruntu_sigdirma'), cols: 3, options: named(CANVAS_FIT, FIT_ICONS), current: fit, pick: (value) => save({ video_fit_mode: BACKEND_FIT[value] }) },
      { id: 'bitrate', icon: AudioLines, title: t('common.video_bit_hizi'), cols: 5, options: named(BITRATE_OPTIONS, BITRATE_ICONS), current: bitrate, pick: (value) => save({ video_bit_rate: parseInt(value, 10) * 1_000_000 }) },
      { id: 'fps', icon: Activity, title: t('common.maksimum_fps'), cols: 4, options: named(FPS_OPTIONS, FPS_ICONS), current: fps, pick: (value) => save({ max_fps: parseInt(value, 10) }) },
      { id: 'codec', icon: Film, title: shortName(t('taskbar.video_kodek_dex_kalitesi')), cols: 4, options: codecTiles(named(CODECS, CODEC_ICONS), codecs, codec), current: codec, pick: (value) => save({ video_codec: value }) },
    ],
  };
}

const FOLLOW = 'follow';
const HEADER_ICONS = { follow: Globe, pinned: Pin, hover: MousePointer2 };
/** "Follow the default" heads every per-window choice; what it means is the default in force, said on hover. */
const follow = (value, defaultName) => ({ value, icon: Globe, name: t('taskbar.genele_uy'), label: t('taskbar.genele_uy'), hint: t('taskbar.genel_value', { value: defaultName }) });

/** One window's own picture, header, pre-landing and lock, on top of the defaults (the taskbar DeX panel: with the window
 *  full screen its Hub may be out of reach, so they are offered here too). `fixed`: there is nothing to choose, and why. */
export function windowRows({ win, live, setFit, setHeader, setPrelanding, setOverride }) {
  const mirror = isMirrorPackage(win.package);
  const locked = Boolean(win.resolutionLocked) || mirror;
  const overrides = normalizeWindowOverrides(win.overrides);
  const defaultFit = live.video_fit_mode ? globalFitFromBackend(live.video_fit_mode) : 'fill';
  const rows = [{
    id: 'win-fit', icon: Maximize2, title: t('common.goruntu_sigdirma'), cols: 3, setting: 'video_fit_mode',
    options: [follow('auto', FIT_MODES[defaultFit]?.label ?? ''), ...WINDOW_FIT.map((option) => ({ ...option, name: option.label, icon: FIT_ICONS[option.value] }))],
    current: normalizeFitMode(win.videoFitMode),
    pick: setFit,
  }];
  if (mirror) {
    rows.push({ id: 'win-header', icon: GripHorizontal, title: t('taskbar.baslik_cubugu'), fixed: t('taskbar.gizli'), why: t('taskbar.telefon_ekrani_yansitilirken_baslik') });
  } else {
    rows.push({
      id: 'win-header', icon: GripHorizontal, title: t('taskbar.baslik_cubugu'), cols: 3, setting: 'header_mode',
      options: HEADER_MODES.map((mode) => (mode === FOLLOW
        ? follow(FOLLOW, live.header_hover_mode ? HEADER_MODE_LABELS.hover : HEADER_MODE_LABELS.pinned)
        : { value: mode, name: HEADER_MODE_LABELS[mode], label: HEADER_MODE_LABELS[mode], icon: HEADER_ICONS[mode] })),
      current: normalizeHeaderMode(win.headerMode),
      pick: setHeader,
    });
  }
  // Only a window with a real app and stream of its own can be handed to the phone.
  if (!win.isEcoWorkspace && !mirror && !isFrontendOnlyWindow(win)) {
    rows.push({
      id: 'win-prelanding', icon: PlaneLanding, title: t('common.on_inis'), cols: 4, setting: 'handoff_prelanding',
      options: [follow(FOLLOW, named(PRELANDING_CHOICES).find((option) => option.value === normalizePrelanding(live.handoff_prelanding))?.name ?? ''),
        ...named(PRELANDING_CHOICES, PRELANDING_ICONS)],
      current: prelandingModeOf(win),
      pick: setPrelanding,
    });
  }
  if (!locked) {
    const lockName = (on) => (on ? t('taskbar.kilitli') : t('taskbar.serbest'));
    rows.push({
      id: 'win-lock', icon: Lock, title: t('taskbar.flex_dp_kilidi'), cols: 3, setting: 'dp_lock_enabled',
      options: [follow(FOLLOW, lockName(Boolean(live.dp_lock_enabled))),
        { value: true, name: lockName(true), label: lockName(true), icon: Locked },
        { value: false, name: lockName(false), label: lockName(false), icon: LockOpen }],
      current: 'dp_lock_enabled' in overrides ? overrides.dp_lock_enabled : FOLLOW,
      pick: (value) => setOverride('dp_lock_enabled', value === FOLLOW ? null : value),
    });
  }
  return rows;
}

export function systemRows({ live, save }) {
  const windowing = live.windowing_mode ? (live.windowing_mode === 'hybrid_auto' ? 'hybrid' : live.windowing_mode) : 'hybrid';
  return [
    { id: 'handoff', icon: Smartphone, title: t('common.telefona_aktarma_kipi'), cols: 2, options: named(HANDOFF_WINDOWING, HANDOFF_ICONS), current: live.phone_handoff_windowing || 'fullscreen', pick: (value) => save({ phone_handoff_windowing: value }) },
    { id: 'default-prelanding', icon: PlaneLanding, title: t('common.on_inis'), cols: 3, options: named(PRELANDING_CHOICES, PRELANDING_ICONS), current: normalizePrelanding(live.handoff_prelanding), pick: (value) => save({ handoff_prelanding: value }) },
    { id: 'close-action', icon: SquareX, title: t('common.x_dugmesine_basilinca'), cols: 2, options: named(WINDOW_CLOSE_ACTIONS, CLOSE_ICONS), current: live.window_close_action || 'keep', pick: (value) => save({ window_close_action: value }) },
    { id: 'app-closed', icon: LogOut, title: t('common.uygulama_telefonda_kapatilinca'), cols: 2, options: named(APP_CLOSED_BEHAVIOR, APP_CLOSED_ICONS), current: live.app_closed_behavior || 'close', pick: (value) => save({ app_closed_behavior: value }) },
    { id: 'windowing', icon: Layers, title: t('common.varsayilan_pencereleme_davranisi'), cols: 3, options: named(WINDOW_MODES), current: windowing, pick: (value) => save({ windowing_mode: value === 'hybrid' ? 'hybrid_auto' : value }) },
  ];
}
