// Hızlı DeX ayarlarının seçenekleri ve adları — frontend/src/taskbar/DexSettings.jsx ve locales/tr.json'dan BİREBİR.
// Üründe bu tablolar zaten var (DexSettings, window/fitModes.js, window/windowModel.js); flyout onları içe aktarır.

export const FOLLOW = 'follow';

export const DPI_PRESETS = [
  { value: 180, label: '180 DPI', hint: 'DeX' },
  { value: 200, label: '200 DPI', hint: 'Optimum' },
  { value: 220, label: '220 DPI', hint: 'Tablet' },
  { value: 240, label: '240 DPI', hint: 'Rahat' },
  { value: 340, label: '340 DPI', hint: 'Erişim' },
];
export const DPI_TICKS = [130, 160, 180, 200, 220, 240, 280, 320, 340];

export const TARGET_DP = [
  { value: 600, label: '600 dp', hint: 'Tablet' },
  { value: 720, label: '720 dp', hint: 'Masaüstü' },
  { value: 840, label: '840 dp', hint: 'Geniş DeX' },
  { value: 960, label: '960 dp', hint: 'Yoğun' },
];
export const DP_TICKS = [350, 480, 600, 720, 840, 960, 1080];
export const DP_AUTO = 720;

export const AUTO_DENSITY = {
  close: { label: 'Yakın', detail: (dp) => `Büyük yazı · ${dp} dp` },
  medium: { label: 'Orta (varsayılan)', detail: (dp) => `Dengeli · ${dp} dp` },
  wide: { label: 'Geniş', detail: (dp) => `Çok içerik · ${dp} dp` },
};
export const AUTO_DENSITY_NOTE =
  'Yakın: yazı %20 büyür, alan %17 daralır. Geniş: yazı %10 küçülür, alan %11 genişler. Bu aralığın dışı için Özel DPI ya da Target DP.';

export const DENSITY_MODE_LABEL = { auto: 'Oto', custom: 'Özel', target: 'Target', phone: 'Telefon' };

export const RESOLUTION_OPTIONS = [
  { value: 'dynamic', label: 'Dinamik', tag: 'dynamic' },
  { value: 'dynamic_fix', label: 'Dinamik‑Fix', tag: 'dynamic_fix' },
  { value: 'phone_scale', label: 'Telefon ölçeği', tag: 'zoom' },
  { value: '1080p', label: '1080p (16:9)', tag: '1920×1080' },
  { value: 'tablet', label: 'Tablet (16:10)', tag: '1920×1200' },
  { value: '2k', label: '2K Masaüstü', tag: '2560×1440' },
  { value: '2.5k', label: '2.5K Tablet (16:10)', tag: '2560×1600' },
];

export const FIT_MODES = {
  fit: 'Sığdır',
  fill: 'Uzat (doldur)',
  cover: 'Kırp (kapla)',
  zoom125: '1.25× yakın',
  zoom150: '1.5× yakın',
};
export const GLOBAL_FIT = ['fit', 'fill', 'cover'];
export const WINDOW_FIT = ['fit', 'fill', 'cover', 'zoom125', 'zoom150'];

export const HEADER_MODES = { follow: 'Genele uy', pinned: 'Sabit', hover: 'Hover' };
export const PRELANDING = { follow: 'Genele uy', auto: 'Otomatik', on: 'Açık', off: 'Kapalı' };

export const BITRATE_OPTIONS = [
  { value: '4', label: '4 Mbps', hint: 'Dengeli' },
  { value: '8', label: '8 Mbps', hint: 'Varsayılan' },
  { value: '12', label: '12 Mbps', hint: 'Ultra HD' },
  { value: '16', label: '16 Mbps', hint: '2K Netlik' },
  { value: '20', label: '20 Mbps', hint: 'Maksimum' },
];
export const FPS_OPTIONS = [
  { value: '15', label: '15 FPS', hint: 'Tasarruf' },
  { value: '30', label: '30 FPS', hint: 'Dengeli' },
  { value: '60', label: '60 FPS', hint: 'Akıcı' },
];
export const CODECS = [
  { value: 'auto', label: 'Oto (265)' },
  { value: 'h265', label: 'H.265' },
  { value: 'av1', label: 'AV1' },
  { value: 'h264', label: 'H.264' },
];
export const CODEC_LONG = { auto: 'Oto (265)', h265: 'H.265 HEVC (Ultra‑Net)', av1: 'AV1 (Yeni Nesil)', h264: 'H.264 (Uyumlu)' };
export const CODEC_SHORT = { auto: 'Oto', h265: 'H.265', av1: 'AV1', h264: 'H.264' };

export const HANDOFF_WINDOWING = [
  { value: 'fullscreen', label: 'Tam ekran', hint: 'Önerilen' },
  { value: 'freeform', label: 'Serbest pencere', hint: 'Küçük pencere' },
];
export const PRELANDING_CHOICES = [
  { value: 'auto', label: 'Otomatik', hint: 'Önerilen' },
  { value: 'on', label: 'Açık', hint: 'Her aktarımda' },
  { value: 'off', label: 'Kapalı', hint: 'Tek adım' },
];
export const APP_CLOSED = [
  { value: 'close', label: 'Pencereyi kapat', hint: 'Varsayılan' },
  { value: 'badge', label: 'Pencerede göster', hint: 'Yeniden aç' },
];
export const WINDOW_MODES = [
  { value: 'eco', label: 'Eko Çalışma Alanı', hint: 'Paylaşımlı, 1 encoder' },
  { value: 'independent', label: 'Bağımsız Ekranlar', hint: "Her pencere kendi VD'si" },
  { value: 'hybrid', label: 'Hibrit (Otomatik)', hint: 'Kapasiteye göre' },
];

export const CUSTOM_MIN = 320;
export const CUSTOM_MAX = 4096;

export const resolutionLabel = (mode) => {
  const known = RESOLUTION_OPTIONS.find((o) => o.value === mode);
  if (known) return known.label;
  const m = /^custom_(\d+)x(\d+)$/.exec(String(mode));
  return m ? `${m[1]}×${m[2]}` : String(mode);
};
