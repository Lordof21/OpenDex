// The DeX settings' option lists: one source for the taskbar DeX panel, the tray panel and the settings rows built from them.
// Kept apart from the panel's component so the flyout's parts can be shared both ways without a circular import.
import { Monitor, Sparkles, Zap } from 'lucide-react';
import { FIT_CYCLE, FIT_MODES, GLOBAL_FIT_CHOICES, PRELANDING_LABELS } from '../window/windowStore.js';
import { t as tt } from '../i18n/index.js';

export const WINDOW_MODES = [
  { value: 'eco', label: tt('common.eko_calisma_alani'), hint: tt('taskbar.paylasimli_1_encoder'), icon: Zap },
  { value: 'independent', label: tt('common.bagimsiz_ekranlar'), hint: tt('taskbar.her_pencere_kendi_vd_si'), icon: Monitor },
  { value: 'hybrid', label: tt('common.hibrit_otomatik'), hint: tt('taskbar.kapasiteye_gore'), icon: Sparkles },
];

export const RESOLUTION_OPTIONS = [
  { value: 'dynamic', label: tt('common.dinamik'), tag: 'dynamic' },
  { value: 'dynamic_fix', label: tt('taskbar.dinamik_fix'), tag: 'dynamic_fix' },
  { value: 'phone_scale', label: tt('taskbar.telefon_olcegi'), tag: 'zoom' },
  { value: '1080p', label: '1080p (16:9)', tag: '1920×1080' },
  { value: 'tablet', label: tt('taskbar.tablet_16_10'), tag: '1920×1200' },
  { value: '2k', label: tt('taskbar.2k_masaustu'), tag: '2560×1440' },
  { value: '2.5k', label: tt('taskbar.2_5k_tablet_16_10'), tag: '2560×1600' },
];

// Picture fit: ONE dictionary (window/fitModes.js), the same names as the Hub and Settings.
export const CANVAS_FIT = GLOBAL_FIT_CHOICES.map((value) => ({ value, label: FIT_MODES[value].label }));
// Per window: the global setting's three ways plus the zooms; 'auto' = "Follow the default" (window/fitModes.js).
export const WINDOW_FIT = FIT_CYCLE.filter((value) => value !== 'auto').map((value) => ({ value, label: FIT_MODES[value].label }));

// One row, rising: five ready densities.
export const DPI_PRESETS = [
  { value: '180', label: '180 DPI', hint: 'DeX' },
  { value: '200', label: '200 DPI', hint: tt('taskbar.optimum') },
  { value: '220', label: '220 DPI', hint: tt('taskbar.tablet') },
  { value: '240', label: '240 DPI', hint: tt('taskbar.rahat') },
  { value: '340', label: '340 DPI', hint: tt('taskbar.erisim') },
];

export const CODECS = [
  { value: 'auto', label: tt('taskbar.oto_265') },
  { value: 'h265', label: 'H.265' },
  { value: 'av1', label: 'AV1' },
  { value: 'h264', label: 'H.264' },
];

export const BITRATE_OPTIONS = [
  { value: '4', label: tt('common.4_mbps'), hint: tt('common.dengeli') },
  { value: '8', label: tt('common.8_mbps'), hint: tt('common.varsayilan') },
  { value: '12', label: tt('common.12_mbps'), hint: tt('taskbar.ultra_hd') },
  { value: '16', label: tt('common.16_mbps'), hint: tt('taskbar.2k_netlik') },
  { value: '20', label: tt('common.20_mbps'), hint: tt('taskbar.maksimum') },
];

export const FPS_OPTIONS = [
  { value: '15', label: '15 FPS', hint: tt('taskbar.tasarruf') },
  { value: '30', label: '30 FPS', hint: tt('common.dengeli') },
  { value: '60', label: '60 FPS', hint: tt('taskbar.akici') },
  { value: '120', label: '120 FPS', hint: tt('settings.120_hz_ekran_ister') },
];

export const TARGET_DP = [
  { value: '600', label: '600 dp', hint: tt('taskbar.tablet') },
  { value: '720', label: '720 dp', hint: tt('common.masaustu') },
  { value: '840', label: '840 dp', hint: tt('taskbar.genis_dex') },
  { value: '960', label: '960 dp', hint: tt('common.yogun') },
];

// How an app handed to the phone is windowed: ONE global setting (not per window).
export const HANDOFF_WINDOWING = [
  { value: 'fullscreen', label: tt('common.tam_ekran'), hint: tt('common.onerilen') },
  { value: 'freeform', label: tt('common.serbest_pencere'), hint: tt('common.kucuk_pencere') },
];

// Pre-landing on the way to the phone: the global setting (System) and the window's own choice use the same three values.
export const PRELANDING_CHOICES = [
  { value: 'auto', label: PRELANDING_LABELS.auto, hint: tt('common.onerilen') },
  { value: 'on', label: PRELANDING_LABELS.on, hint: tt('settings.her_aktarimda') },
  { value: 'off', label: PRELANDING_LABELS.off, hint: tt('settings.tek_adim') },
];

// The window's app is closed ON THE PHONE: the window closes, or shows a card to open it again.
export const APP_CLOSED_BEHAVIOR = [
  { value: 'close', label: tt('common.pencereyi_kapat'), hint: tt('common.varsayilan') },
  { value: 'badge', label: tt('common.pencerede_goster'), hint: tt('common.yeniden_ac') },
];

export const WINDOW_CLOSE_ACTIONS = [
  { value: 'keep', label: tt('common.telefonda_acik_kalsin'), hint: tt('common.varsayilan') },
  { value: 'close', label: tt('common.uygulama_kapansin') },
];
