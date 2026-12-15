// A realistic phone: long device name, two open windows (one handed to the phone), music playing, a full app list.
const names = [
  'ABB Mobile', 'Ayarlar', 'Bankacılık', 'Chrome', 'Dosya Yöneticisi', 'Drive', 'Gmail', 'Google', 'Haritalar', 'Hava Durumu',
  'Hesap Makinesi', 'Instagram', 'Kamera', 'Kişiler', 'Meet', 'Mesajlar', 'Netflix', 'Not Defteri', 'Play Store', 'Saat',
  'Spotify', 'Takvim', 'Telegram', 'Translate', 'WhatsApp', 'X', 'YouTube', 'YT Music',
];

export const APPS = names.map((display_name) => ({
  package: `demo.${display_name.toLowerCase().replace(/[^a-z0-9]+/g, '')}`,
  display_name,
}));

export const pkg = (name) => APPS.find((app) => app.display_name === name).package;

export const BATTERY = { level: 99, is_charging: false, temperature_c: 31.4, status: 'discharging', voltage_mv: 4310 };

export const WINDOWS = [
  { id: 'w1', package: pkg('YT Music'), title: 'YT Music', focused: true, zIndex: 9, handoffToPhone: true, canvasW: 1280, canvasH: 800 },
  { id: 'w2', package: pkg('Chrome'), title: 'Chrome', focused: false, zIndex: 5, handoffToPhone: false, canvasW: 1280, canvasH: 800 },
];

export const MEDIA = {
  active: true,
  package: pkg('YT Music'),
  title: 'Gece Yolculuğu (Uzun Versiyon)',
  artist: 'Deniz Kaya',
  album: 'Sahil',
  is_playing: true,
  duration: 214000,
  position: 61000,
};

export const FIXTURES = {
  'GET /api/auth/bootstrap': { token: 'report' },
  'GET /api/apps': APPS,
  'GET /api/settings': {
    windowing_mode: 'hybrid_auto', resolution_mode: 'dynamic_fix', video_fit_mode: 'fill', video_codec: 'h265', max_fps: 60,
    video_bit_rate: 8_000_000, dp_lock_enabled: false, dynamic_resolution_enabled: true, header_hover_mode: false,
    audio_output_mode: 'pc',
  },
  'GET /api/device/battery': BATTERY,
  // Every field a real phone sends (tests/batteryDetail.test.jsx, measured on a POCO), plus a cycle count: the longest page.
  'GET /api/device/battery/health': {
    ok: true, limited: false, level: 80, status: 'charging', plugged: 'usb', technology: 'Li-poly', voltage_v: 4.22,
    capacity: { now_mah: 4431, full_mah: 5539, design_mah: 6000, full_source: 'estimate' },
    health: { percent: 92, source: 'estimate', estimated: true }, cycles: 212, first_use: { at_ms: 1758535122427, age_days: 14 },
    charging: { source: 'pc_port', usb_type: 'SDP', direction: 'in', current_ma: 500, battery_w: 2.1, limit_ma: 500, limit_v: 5.0, limit_w: 2.5, eta: { minutes: 133, kind: 'full', tapers: true } },
    thermal: { battery_c: 33.8, battery_state: 'ok', soc_c: 41.0, soc_state: 'ok' },
    protection: { on: true, kind: 'xiaomi', night_charge: true }, session: { minutes: 120, delta_pct: 15, delta_mah: 900 },
    diagnoses: ['slow_port'],
  },
  'GET /api/device/states': { wifi: true, bluetooth: true, mobile_data: false, mute: false, torch: false, screen_on: true },
  'GET /api/device/volumes': {
    streams: [{ id: 3, current: 18, max: 30 }, { id: 2, current: 9, max: 15 }, { id: 5, current: 7, max: 15 }, { id: 4, current: 11, max: 15 }],
  },
  'GET /api/device/wifi': {
    status: { enabled: true, connected: true, ssid: 'Ev-Ag-5G', rssi: -48, bars: 4, band: '5 GHz', frequency: 5180, ip: '192.168.1.24', prefix: 24, tx_mbps: 866, rx_mbps: 780, standard: 'Wi-Fi 6', security: 'wpa2' },
    saved: [{ network_id: 1, ssid: 'Ev-Ag-5G', kind: 'wpa2' }, { network_id: 2, ssid: 'Ofis', kind: 'wpa2' }],
  },
  'GET /api/device/wifi/networks': { networks: [
    { ssid: 'Komsu-WiFi', bssid: '1', frequency: 2437, band: '2.4 GHz', rssi: -70, bars: 2, secured: true, security: 'wpa2', connectable: true },
    { ssid: 'Kafe', bssid: '2', frequency: 5200, band: '5 GHz', rssi: -62, bars: 3, secured: false, security: 'open', connectable: true },
  ] },
  'GET /api/device/bluetooth': { ok: true, enabled: true, readonly: false, devices: [
    { address: '00:11', name: 'WH-1000XM4', connected: true, bonded: true, battery: 80, type: 'audio' },
    { address: '00:22', name: 'Araba Teybi', connected: false, bonded: true, type: 'audio' },
  ] },
  'GET /api/clipboard': { supported: true, mode: 'auto', last: null },
  'GET /api/devices': [{ serial: '192.168.1.24:5555', state: 'device', model: '2412DPC0AG', transport: 'wireless', is_active: true }],
  'GET /api/devices/known': [],
  'GET /api/audio/apps': { mode: 'per_app', supported: true, apps: [
    { package: pkg('YT Music'), windows: ['w1'], volume: 0.8, muted: false, route: 'phone', on_phone: true },
    { package: pkg('Chrome'), windows: ['w2'], volume: 1, muted: false, route: 'pc', on_phone: false },
  ] },
  'GET /api/audio/multi-focus': { state: 'on' },
  'GET /api/notifications': [],
  'GET /api/device/footprint': { connected: true, read: true, items: [], managed: 0, active: 0 },
  'GET /api/media/status': MEDIA,
  'GET /api/updates': { status: 'current', current: '0.9.4', latest: null },
  'GET /api/pairing/network-assessment': {},
};
