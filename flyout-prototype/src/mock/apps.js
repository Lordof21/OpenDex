// Sahte telefon uygulamaları. Simgeler marka logosu DEĞİL: renk + sade bir işaret (lucide simgesi ya da harf) ile
// tanınır çizilir. `glyph.kind`: 'icon' (lucide adı), 'text' (harf), 'chrome' | 'playstore' | 'instagram' (özel SVG).
// `orientation`: pencerenin dikey mi yatay mı açılacağı; `uses`: "sık kullanılan" sıralaması için sahte sayaç.

const A = (pkg, name, glyph, extra = {}) => ({ pkg, name, glyph, orientation: 'portrait', uses: 0, ...extra });

export const APPS = [
  A('com.android.settings', 'Ayarlar', { kind: 'icon', icon: 'Settings', bg: '#5f6b7a', fg: '#fff' }, { uses: 6 }),
  A('com.google.android.apps.authenticator2', 'Authenticator', { kind: 'icon', icon: 'KeyRound', bg: '#3b6fd8', fg: '#fff' }),
  A('com.turkcell.bip', 'BiP', { kind: 'text', text: 'BiP', bg: '#1d8cf8', fg: '#fff', size: 0.34 }),
  A('com.android.chrome', 'Chrome', { kind: 'chrome' }, { orientation: 'landscape', uses: 41 }),
  A('com.google.android.apps.docs', 'Drive', { kind: 'icon', icon: 'Triangle', bg: '#ffffff', fg: '#1fa463' }),
  A('com.duolingo', 'Duolingo', { kind: 'icon', icon: 'GraduationCap', bg: '#58cc02', fg: '#fff' }, { uses: 9 }),
  A('tr.gov.turkiye.edevlet.kapisi', 'e-Devlet', { kind: 'icon', icon: 'Landmark', bg: '#d62d2d', fg: '#fff' }),
  A('com.google.android.apps.photos', 'Galeri', { kind: 'icon', icon: 'Images', bg: '#f4b400', fg: '#fff' }, { uses: 12 }),
  A('com.getir', 'Getir', { kind: 'text', text: 'g', bg: '#5d3ebc', fg: '#ffd300', size: 0.62 }),
  A('com.google.android.gm', 'Gmail', { kind: 'icon', icon: 'Mail', bg: '#ffffff', fg: '#d93025' }, { uses: 18 }),
  A('com.google.android.apps.maps', 'Haritalar', { kind: 'icon', icon: 'MapPin', bg: '#34a853', fg: '#fff' }, { uses: 11 }),
  A('com.pozitron.hepsiburada', 'Hepsiburada', { kind: 'text', text: 'h', bg: '#ff6000', fg: '#fff', size: 0.62 }),
  A('com.google.android.calculator', 'Hesap Makinesi', { kind: 'icon', icon: 'Calculator', bg: '#3c4043', fg: '#8ab4f8' }),
  A('com.instagram.android', 'Instagram', { kind: 'instagram' }, { uses: 30 }),
  A('com.android.camera', 'Kamera', { kind: 'icon', icon: 'Camera', bg: '#2b2b2b', fg: '#fff' }, { uses: 7 }),
  A('com.android.contacts', 'Kişiler', { kind: 'icon', icon: 'Contact', bg: '#1a73e8', fg: '#fff' }),
  A('com.linkedin.android', 'LinkedIn', { kind: 'text', text: 'in', bg: '#0a66c2', fg: '#fff', size: 0.44 }, { uses: 4 }),
  A('com.google.android.apps.messaging', 'Mesajlar', { kind: 'icon', icon: 'MessageSquare', bg: '#1a73e8', fg: '#fff' }, { uses: 14 }),
  A('com.netflix.mediaclient', 'Netflix', { kind: 'text', text: 'N', bg: '#111111', fg: '#e50914', size: 0.6 }, { orientation: 'landscape', uses: 5 }),
  A('com.google.android.keep', 'Notlar', { kind: 'icon', icon: 'StickyNote', bg: '#fbbc04', fg: '#fff' }, { uses: 8 }),
  A('com.microsoft.office.outlook', 'Outlook', { kind: 'text', text: 'O', bg: '#0f6cbd', fg: '#fff', size: 0.52 }),
  A('com.android.vending', 'Play Store', { kind: 'playstore' }, { uses: 3 }),
  A('com.google.android.deskclock', 'Saat', { kind: 'icon', icon: 'Clock', bg: '#1f1f1f', fg: '#8ab4f8' }),
  A('com.shazam.android', 'Shazam', { kind: 'icon', icon: 'AudioLines', bg: '#0088ff', fg: '#fff' }),
  A('com.spotify.music', 'Spotify', { kind: 'icon', icon: 'AudioLines', bg: '#121212', fg: '#1ed760' }, { uses: 10 }),
  A('com.google.android.calendar', 'Takvim', { kind: 'text', text: '5', bg: '#ffffff', fg: '#1a73e8', size: 0.5 }, { uses: 6 }),
  A('com.microsoft.teams', 'Teams', { kind: 'icon', icon: 'Users', bg: '#5b5fc7', fg: '#fff' }, { orientation: 'landscape' }),
  A('com.android.dialer', 'Telefon', { kind: 'icon', icon: 'Phone', bg: '#188038', fg: '#fff' }),
  A('org.telegram.messenger', 'Telegram', { kind: 'icon', icon: 'Send', bg: '#29a9eb', fg: '#fff' }, { uses: 9 }),
  A('trendyol.com', 'Trendyol', { kind: 'text', text: 't', bg: '#f27a1a', fg: '#fff', size: 0.62 }),
  A('com.whatsapp', 'WhatsApp', { kind: 'icon', icon: 'MessageCircle', bg: '#25d366', fg: '#fff' }, { uses: 52 }),
  A('com.whatsapp.w4b', 'WhatsApp Business', { kind: 'icon', icon: 'Briefcase', bg: '#128c7e', fg: '#fff' }),
  A('com.twitter.android', 'X', { kind: 'text', text: 'X', bg: '#000000', fg: '#fff', size: 0.5 }, { uses: 7 }),
  A('com.inovel.app.yemeksepeti', 'Yemeksepeti', { kind: 'icon', icon: 'Utensils', bg: '#ea004b', fg: '#fff' }),
  A('com.google.android.youtube', 'YouTube', { kind: 'icon', icon: 'Play', bg: '#ff0033', fg: '#fff', fill: true }, { orientation: 'landscape', uses: 38 }),
  A('com.google.android.apps.youtube.music', 'YT Music', { kind: 'icon', icon: 'Music', bg: '#ff0033', fg: '#fff', round: true }, { uses: 25 }),
  A('us.zoom.videomeetings', 'Zoom', { kind: 'icon', icon: 'Video', bg: '#0b5cff', fg: '#fff', fill: true }, { orientation: 'landscape' }),
];

// Android'in bildirdiği kategori (ApplicationInfo.category). Belirtmeyen uygulama "other" (UNDEFINED) olur.
// Not: Galeri + Kamera (fotoğraf), Netflix + YouTube (video), Haritalar (harita) 3'ten az olduğu için "Diğer"e düşer — Windows kuralı.
const CATEGORY = {
  'com.google.android.apps.authenticator2': 'productivity',
  'com.turkcell.bip': 'social',
  'com.android.chrome': 'productivity',
  'com.google.android.apps.docs': 'productivity',
  'com.google.android.apps.photos': 'image',
  'com.google.android.gm': 'productivity',
  'com.google.android.apps.maps': 'maps',
  'com.google.android.calculator': 'productivity',
  'com.instagram.android': 'social',
  'com.android.camera': 'image',
  'com.android.contacts': 'social',
  'com.linkedin.android': 'social',
  'com.google.android.apps.messaging': 'social',
  'com.netflix.mediaclient': 'video',
  'com.google.android.keep': 'productivity',
  'com.microsoft.office.outlook': 'productivity',
  'com.google.android.deskclock': 'productivity',
  'com.shazam.android': 'audio',
  'com.spotify.music': 'audio',
  'com.google.android.calendar': 'productivity',
  'com.microsoft.teams': 'productivity',
  'com.android.dialer': 'social',
  'org.telegram.messenger': 'social',
  'com.whatsapp': 'social',
  'com.whatsapp.w4b': 'social',
  'com.twitter.android': 'news',
  'com.google.android.youtube': 'video',
  'com.google.android.apps.youtube.music': 'audio',
  'us.zoom.videomeetings': 'productivity',
};
for (const app of APPS) app.category = CATEGORY[app.pkg] ?? 'other';

/** Sahte kullanım geçmişi (frecency için): sayı = `uses`, son kullanım uygulamaya göre dağıtılmış. */
export function seedUsage(now = Date.now()) {
  const HOUR = 3_600_000;
  const lastHours = {
    'com.whatsapp': 0.2,
    'com.android.chrome': 0.5,
    'com.google.android.apps.youtube.music': 1.5,
    'com.instagram.android': 3,
    'com.google.android.gm': 5,
    'org.telegram.messenger': 20,
    'com.spotify.music': 30,
    'com.google.android.apps.maps': 50,
    'com.duolingo': 8,
    'com.google.android.apps.messaging': 2,
  };
  const usage = {};
  for (const app of APPS) {
    if (!app.uses) continue;
    usage[app.pkg] = { count: app.uses, last: now - (lastHours[app.pkg] ?? 24 * 9) * HOUR };
  }
  return usage;
}

// Prototipe özel "uygulama": telefonun kendi ekranı (Telefon sekmesindeki kısayol açar).
export const PHONE_SCREEN = {
  pkg: 'opendex.phone-screen',
  name: 'Telefon ekranı',
  glyph: { kind: 'icon', icon: 'Smartphone', bg: '#282019', fg: '#fbfaf8' },
  orientation: 'portrait',
  uses: 0,
  hidden: true,
};

const BY_PKG = new Map([...APPS, PHONE_SCREEN].map((app) => [app.pkg, app]));
export const appByPkg = (pkg) => BY_PKG.get(pkg);

export const DEFAULT_PINNED = [
  'com.google.android.youtube',
  'com.whatsapp',
  'com.instagram.android',
  'com.android.vending',
  'com.android.chrome',
  'com.google.android.apps.maps',
  'com.android.camera',
  'com.google.android.keep',
  'com.google.android.calendar',
];

// Windows görev çubuğuna sabitlenmiş telefon uygulamaları (her biri kendi simgesiyle — rapor §5.7).
export const DEFAULT_TASKBAR_PINS = ['com.google.android.youtube', 'com.whatsapp', 'com.android.chrome'];

export const appName = (pkg) => (appByPkg(pkg) ?? PHONE_SCREEN).name;
