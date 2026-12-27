// The tray panel's all-windows settings as data: switches, and choices that open in place (name, value in force, one tile per
// choice). Pure: what a row does goes through `save`, handed in by the screen. The option lists are the taskbar DeX panel's
// own, so both surfaces offer the same things.
import { Activity, AudioLines, Film, GripHorizontal, Grid2x2, Layers, LogOut, Maximize2, MonitorOff, PlaneLanding, Smartphone, SquareX } from 'lucide-react';
import {
  APP_CLOSED_BEHAVIOR, BITRATE_OPTIONS, CANVAS_FIT, CODECS, FPS_OPTIONS, HANDOFF_WINDOWING, PRELANDING_CHOICES, RESOLUTION_OPTIONS,
  WINDOW_CLOSE_ACTIONS, WINDOW_MODES,
} from '../taskbar/dexOptions.js';
import { BACKEND_FIT, globalFitFromBackend, normalizePrelanding } from '../window/windowStore.js';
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

/** Defaults for every window: the one switch that is used daily, then picture and stream. (Real resolution and the text size lock are in
 *  Settings › Windows: whoever wants a fixed size picks one, or locks the window from its Hub.) `apply` recomputes the open windows' streams; `codecs`: which video
 *  codecs the phone and this computer have (state/videoCodecStore.js). */
export function generalRows({ live, save, apply, codecs = null }) {
  const resolution = live.resolution_mode || 'dynamic_fix';
  const fit = live.video_fit_mode ? globalFitFromBackend(live.video_fit_mode) : 'fill';
  const bitrate = live.video_bit_rate !== undefined ? String(Math.round(live.video_bit_rate / 1_000_000)) : '8';
  const fps = live.max_fps ? String(live.max_fps) : '60';
  const codec = live.video_codec || 'h265';
  return {
    switches: [
      { id: 'screen-off', icon: MonitorOff, label: t('taskbar.telefon_ekranini_kapat'), checked: Boolean(live.screen_off_while_mirroring), toggle: () => save({ screen_off_while_mirroring: !live.screen_off_while_mirroring }) },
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

export function systemRows({ live, save }) {
  const windowing = live.windowing_mode ? (live.windowing_mode === 'hybrid_auto' ? 'hybrid' : live.windowing_mode) : 'hybrid';
  return [
    {
      id: 'header', icon: GripHorizontal, title: t('panel.header_bar'), cols: 2, current: live.header_hover_mode ? 'hover' : 'pinned', pick: (value) => save({ header_hover_mode: value === 'hover' }),
      options: [
        { value: 'pinned', name: t('panel.header_pinned'), label: t('panel.header_pinned'), hint: t('panel.header_pinned_hint') },
        { value: 'hover', name: t('panel.header_hover'), label: t('panel.header_hover'), hint: t('panel.header_hover_hint') },
      ],
    },
    { id: 'handoff', icon: Smartphone, title: t('common.telefona_aktarma_kipi'), cols: 2, options: named(HANDOFF_WINDOWING, HANDOFF_ICONS), current: live.phone_handoff_windowing || 'fullscreen', pick: (value) => save({ phone_handoff_windowing: value }) },
    { id: 'default-prelanding', icon: PlaneLanding, title: t('common.on_inis'), cols: 3, options: named(PRELANDING_CHOICES, PRELANDING_ICONS), current: normalizePrelanding(live.handoff_prelanding), pick: (value) => save({ handoff_prelanding: value }) },
    { id: 'close-action', icon: SquareX, title: t('common.x_dugmesine_basilinca'), cols: 2, options: named(WINDOW_CLOSE_ACTIONS, CLOSE_ICONS), current: live.window_close_action || 'keep', pick: (value) => save({ window_close_action: value }) },
    { id: 'app-closed', icon: LogOut, title: t('common.uygulama_telefonda_kapatilinca'), cols: 2, options: named(APP_CLOSED_BEHAVIOR, APP_CLOSED_ICONS), current: live.app_closed_behavior || 'close', pick: (value) => save({ app_closed_behavior: value }) },
    { id: 'windowing', icon: Layers, title: t('common.varsayilan_pencereleme_davranisi'), cols: 3, options: named(WINDOW_MODES), current: windowing, pick: (value) => save({ windowing_mode: value === 'hybrid' ? 'hybrid_auto' : value }) },
  ];
}
