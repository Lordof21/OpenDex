// The real FlyoutApp on fake data, driven into each of its states.
import { unknownRequests } from './fakes.js';
import React from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import { ThemeProvider } from '../../src/state/ThemeContext.jsx';
import FlyoutApp from '../../src/flyout/FlyoutApp.jsx';
import { useFlyoutStore } from '../../src/flyout/flyoutStore.js';
import { useSystemStore } from '../../src/state/systemStore.js';
import { useWindowStore } from '../../src/window/windowStore.js';
import { useNotificationStore } from '../../src/state/notificationStore.js';
import { useAudioMixerStore } from '../../src/state/audioMixerStore.js';
import { useLauncherStore } from '../../src/taskbar/launcher/launcherStore.js';
import { dumpPanel } from './dump.js';
import { BATTERY, FIXTURES, MEDIA, pkg, WINDOWS } from './fixtures.js';

createRoot(document.getElementById('root')).render(
  <ThemeProvider>
    <FlyoutApp />
  </ThemeProvider>,
);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const click = async (selector, text) => {
  const el = [...document.querySelectorAll(selector)].find((node) => !text || node.textContent.trim() === text);
  if (!el) return false;
  el.click();
  await wait(350);
  return true;
};

async function base({ media = true, windows = WINDOWS, connectionState = 'connected' } = {}) {
  useFlyoutStore.setState({ tab: 'phone', view: null, search: '', section: 'density' });
  useSystemStore.setState({
    connectionState,
    activeDevice: connectionState === 'disconnected' ? null : { model: '2412DPC0AG', transport: 'wireless', serial: '192.168.1.24:5555' },
    devices: FIXTURES['GET /api/devices'],
    batteryInfo: BATTERY,
    hardwareStates: FIXTURES['GET /api/device/states'],
    volumeStreams: FIXTURES['GET /api/device/volumes'].streams,
  });
  useWindowStore.setState({ windows });
  useAudioMixerStore.setState({
    mode: 'per_app', supported: true,
    apps: Object.fromEntries(FIXTURES['GET /api/audio/apps'].apps.map((app) => [app.package, app])),
  });
  useNotificationStore.setState(media
    ? { mediaStatus: MEDIA, mediaStatusByPkg: { [MEDIA.package]: MEDIA }, liveSessionPkgs: [MEDIA.package] }
    : { mediaStatus: { active: false }, mediaStatusByPkg: {}, liveSessionPkgs: [] });
  useLauncherStore.setState({
    favorites: ['Chrome', 'WhatsApp', 'Spotify'].map(pkg),
    usage: Object.fromEntries(['Gmail', 'Haritalar', 'Instagram', 'Kamera', 'YouTube', 'Telegram'].map((name, i) => [pkg(name), { score: 10 - i, at: Date.now() }])),
    hidden: [],
    view: 'grid',
  });
  await wait(450);
}

const tab = (id) => async () => { useFlyoutStore.getState().setTab(id); await wait(450); };
const view = (name) => async () => { useFlyoutStore.getState().setView(name); await wait(600); };
const then = (...steps) => async () => { for (const step of steps) await step(); };
const press = (selector, text) => async () => { await click(selector, text); };

const SCENARIOS = [
  { id: 'phone', title: 'Telefon sekmesi (müzik çalıyor, 2 pencere)', steps: [] },
  { id: 'phone-idle', title: 'Telefon sekmesi (müzik yok, pencere yok)', base: { media: false, windows: [] }, steps: [] },
  { id: 'apps', title: 'Uygulamalar sekmesi', steps: [tab('apps')] },
  { id: 'apps-search', title: 'Uygulamalar — arama "ya"', steps: [tab('apps'), async () => { useFlyoutStore.getState().setSearch('ya'); await wait(300); }] },
  { id: 'window', title: 'Pencere sekmesi', steps: [tab('window')] },
  { id: 'window-resolution', title: 'Pencere sekmesi — çözünürlük açık', steps: [then(tab('window'), press('[data-section="resolution"]'))] },
  { id: 'window-empty', title: 'Pencere sekmesi (açık pencere yok)', base: { windows: [] }, steps: [tab('window')] },
  { id: 'window-pc', title: 'Pencere sekmesi — bilgisayardaki pencere', base: { windows: [{ ...WINDOWS[1], focused: true }, { ...WINDOWS[0], focused: false }] }, steps: [tab('window')] },
  { id: 'settings', title: 'Ayarlar — Genel', steps: [view('settings')] },
  { id: 'settings-system', title: 'Ayarlar — Sistem', steps: [then(view('settings'), press('#fly-set-tab-system'))] },
  { id: 'footprint', title: 'Telefon ayarları', steps: [view('footprint')] },
  { id: 'media', title: 'Medya ayrıntısı', steps: [view('media')] },
  { id: 'media-many', title: 'Medya ayrıntısı — üç akış', steps: [then(async () => {
    const others = ['Spotify', 'YouTube'].map((name) => ({ ...MEDIA, package: pkg(name), title: `${name} parçası`, is_playing: name === 'Spotify' }));
    const all = [MEDIA, ...others];
    useNotificationStore.setState({
      mediaStatus: { ...MEDIA, sessions: all },
      mediaStatusByPkg: Object.fromEntries(all.map((m) => [m.package, m])),
      liveSessionPkgs: all.map((m) => m.package),
    });
  }, view('media'))] },
  { id: 'wifi', title: 'Wi-Fi ayrıntısı', steps: [view('wifi')] },
  { id: 'bluetooth', title: 'Bluetooth ayrıntısı', steps: [view('bluetooth')] },
  { id: 'battery', title: 'Pil ayrıntısı', steps: [view('battery')] },
  { id: 'mixer', title: 'Ses mikseri', steps: [view('mixer')] },
  { id: 'devices', title: 'Telefonlar', steps: [view('devices')] },
  { id: 'disconnected', title: 'Telefon bağlı değil', base: { connectionState: 'disconnected', media: false, windows: [] }, steps: [] },
  { id: 'reconnecting', title: 'Yeniden bağlanıyor', base: { connectionState: 'reconnecting' }, steps: [] },
];

for (const id of ['bitrate', 'default-fit']) {
  SCENARIOS.push({ id: `set-${id}`, title: `Ayarlar — ${id} açık`, steps: [then(view('settings'), press(`[data-section="${id}"]`))] });
}
SCENARIOS.push({ id: 'set-windowing', title: 'Ayarlar — Sistem, pencereleme açık', steps: [then(view('settings'), press('#fly-set-tab-system'), press('[data-section="windowing"]'))] });
SCENARIOS.push({ id: 'menu-route', title: 'Menü — ses çıkışı', base: { windows: [{ ...WINDOWS[1], focused: true }] }, steps: [then(tab('window'), async () => { document.querySelector('[aria-haspopup="menu"][title]')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); await wait(500); })] });

window.report = {
  ids: SCENARIOS.map((s) => s.id),
  async run(id) {
    const scenario = SCENARIOS.find((s) => s.id === id);
    // A menu left open by the previous state closes on a press outside it.
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await base(scenario.base);
    for (const step of scenario.steps) await step();
    await wait(500);
    return { id, title: scenario.title, ...dumpPanel() };
  },
  unknown: () => [...unknownRequests].sort(),
};
