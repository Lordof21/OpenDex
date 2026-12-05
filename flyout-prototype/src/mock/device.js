// Sahte telefon, ağ ve medya verileri.

export const SAVED_PHONES = [
  { id: 'poco', name: 'POCO X7 Pro', via: 'Wi-Fi', lastSeen: '12 dk önce' },
  { id: 'redmi', name: 'Redmi Note 13', via: 'USB', lastSeen: '3 gün önce' },
];

export const DEFAULT_DEVICE = {
  id: 'poco',
  name: 'POCO X7 Pro',
  transport: 'usb', // 'usb' | 'wifi'
  battery: 74,
  charging: true,
  tempC: 36,
  load: 'düşük', // telefon yükü ölçümü: düşük | orta | yüksek
  link: 'USB 3',
  latencyMs: 4,
};

export const WIFI_NETWORKS = [
  { ssid: 'Ev_Ağı_5G', signal: 3, secure: true },
  { ssid: 'Ev_Ağı', signal: 2, secure: true },
  { ssid: 'Kafe_Misafir', signal: 1, secure: false },
  { ssid: 'TurkTelekom_ZT7K', signal: 1, secure: true },
];

export const BT_DEVICES = [
  { id: 'buds', name: 'Galaxy Buds2', kind: 'headphones', battery: 80 },
  { id: 'band', name: 'Mi Band 8', kind: 'watch', battery: 54 },
  { id: 'car', name: 'Araç multimedya', kind: 'car', battery: null },
];

export const TRACKS = [
  { title: 'Yağmur Sonrası', artist: 'Deniz Aksoy', hue: 28 },
  { title: 'Kuzey Rüzgârı', artist: 'Ece Kalkan', hue: 205 },
  { title: 'Gece Treni', artist: 'Mert Ilgaz', hue: 280 },
];

export const CONNECT_STEPS = [
  'Telefon bulundu',
  'Güvenli bağlantı kuruldu',
  'Ekran hazırlanıyor',
  'Uygulamalar açılıyor',
];

// Telefondaki medya oturumları (DeX Medya Merkezi'nin gösterdiği liste). `queue`: önceki/sonraki ile dolaşılan parçalar;
// `hue`: kapak tonu (prototipte kapak bu tondan çizilir, vurgu rengi de buradan gelir).
const Q = (title, artist, album, durationMs, hue) => ({ title, artist, album, durationMs, hue });
export const MEDIA_QUEUES = {
  ytm: [
    Q('Yağmur Sonrası', 'Deniz Aksoy', 'Kıyı', 198_000, 28),
    Q('Kuzey Rüzgârı', 'Ece Kalkan', 'Kuzey', 224_000, 205),
    Q('Gece Treni', 'Mert Ilgaz', 'Gece Treni', 241_000, 280),
  ],
  yt: [
    Q('Haftanın teknoloji özeti', 'Teknoloji Kanalı', '', 760_000, 0),
    Q('Telefonu bilgisayara bağlamanın 5 yolu', 'Teknoloji Kanalı', '', 612_000, 350),
  ],
  podcast: [
    Q('Sabah Kahvesi #112 — Uzaktan çalışmanın görünmeyen maliyeti', 'Sabah Kahvesi', 'Podcast', 2_280_000, 140),
    Q('Sabah Kahvesi #111 — Odaklanma', 'Sabah Kahvesi', 'Podcast', 2_040_000, 160),
  ],
};

export const MEDIA_SESSIONS = (now = Date.now()) => [
  { id: 'ytm', pkg: 'com.google.android.apps.youtube.music', queueIndex: 0, playing: true, positionMs: 42_000, updatedAt: now, route: 'pc' },
  { id: 'yt', pkg: 'com.google.android.youtube', queueIndex: 0, playing: false, positionMs: 245_000, updatedAt: now, route: 'phone' },
  { id: 'podcast', pkg: 'com.spotify.music', queueIndex: 0, playing: false, positionMs: 1_120_000, updatedAt: now, route: 'phone' },
];
