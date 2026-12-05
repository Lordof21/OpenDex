// Prototipin tek durum deposu. Gerçek üründe bu verinin çoğu backend'den (REST + olay akışı) gelir; burada her şey
// sahte ve zamanlayıcılarla "canlı" gibi davranır. Panelin kendi durumu (sekme, arama, son sekme) gerçek ürüne aynen geçer.
import { create } from 'zustand';
import { APPS, DEFAULT_PINNED, DEFAULT_TASKBAR_PINS, PHONE_SCREEN, appByPkg, seedUsage } from '../mock/apps.js';
import { DEFAULT_DEVICE, MEDIA_QUEUES, MEDIA_SESSIONS, SAVED_PHONES } from '../mock/device.js';
import { positionOf } from './media/mediaModel.js';
import { addPending, initialTab, launchBatches, nextTarget, SEARCH_MEMORY_MS } from './model.js';

const PINNED_LIMIT = 10;

// ── Zamanlayıcılar: bağlantı değişince eskileri iptal olsun diye hepsi bir "kuşak" numarasına bağlı. ─────────────
let generation = 0;
const timers = new Set();
function later(fn, ms) {
  const gen = generation;
  const t = setTimeout(() => {
    timers.delete(t);
    if (gen === generation) fn();
  }, ms);
  timers.add(t);
}
function newGeneration() {
  generation += 1;
  for (const t of timers) clearTimeout(t);
  timers.clear();
}

// ── Pencereler ─────────────────────────────────────────────────────────────────────────────────────────────
let cascade = 0;
export function makeWindow(pkg, over = {}) {
  const app = appByPkg(pkg) ?? PHONE_SCREEN;
  const landscape = app.orientation === 'landscape';
  const step = cascade++ % 6;
  return {
    id: `w-${pkg}`,
    pkg,
    location: 'pc', // 'pc' = kendi Windows penceresinde · 'phone' = telefonda bekliyor
    minimized: false,
    audio: 'pc', // 'pc' | 'phone' | 'both'
    volume: 80,
    onTop: false,
    playing: false,
    orientation: app.orientation,
    mirror: pkg === PHONE_SCREEN.pkg, // telefon ekranı penceresi: çözünürlüğü telefon belirler, başlık gizli
    // Hızlı DeX › "Bu pencere" ayarları (pencereye yazılır, kalıcı):
    dpiPolicy: { mode: 'auto', density: 'medium' }, // auto | custom (dpi) | target (dp) | phone
    overrides: {}, // resolution_mode, dp_lock_enabled — yoksa "Genele uy"
    fitMode: 'auto', // auto (= Genele uy) | fit | fill | cover | zoom125 | zoom150
    headerMode: 'follow', // follow | pinned | hover
    prelanding: 'follow', // follow | auto | on | off
    size: landscape ? { w: 608, h: 380 } : { w: 290, h: 516 },
    pos: { x: 260 + step * 34, y: 70 + step * 28 },
    ...over,
  };
}

const sampleWindows = () => {
  cascade = 0;
  return [
    makeWindow('com.android.chrome', { pos: { x: 250, y: 92 } }),
    makeWindow('com.google.android.apps.youtube.music', { location: 'phone', playing: true, volume: 70 }),
    makeWindow('com.whatsapp', { location: 'phone' }),
  ];
};

const APPS_VIEW_KEY = 'opendex-flyout-apps-view';
function readAppsView() {
  try {
    const v = globalThis.localStorage?.getItem(APPS_VIEW_KEY);
    return ['category', 'grid', 'list'].includes(v) ? v : 'category';
  } catch {
    return 'category';
  }
}

/** Oturuma kuyruktaki parçanın bilgilerini yazar (ad, sanatçı, albüm, süre, kapak tonu). */
function withTrack(session) {
  return { ...session, ...MEDIA_QUEUES[session.id][session.queueIndex] };
}

const initialState = () => ({
  // Prototip denetimleri (üründe yok)
  theme: 'light',
  reducedMotion: false,
  keepOpen: false,
  controlsOpen: true,
  apkOutcome: 'install', // 'install' | 'denied'

  // Panel
  open: false,
  openedVia: 'tray',
  closedAt: 0,
  tab: 'phone',
  windowSection: 'control', // Pencere sekmesinin alt bölümü: control | density | display | general
  search: '',
  phoneView: null, // null | 'wifi' | 'bluetooth' | 'battery'
  toast: null,
  dropResult: null,

  // Uygulama / bağlantı
  quit: false,
  conn: 'connected', // 'connected' | 'connecting' | 'disconnected' | 'lost'
  connectStep: 0,
  retry: 0,
  device: { ...DEFAULT_DEVICE },
  insecure5555: false,
  mode: 'window', // 'window' | 'desktop'
  backgroundNoticeShown: false,
  quitOnX: false, // "X'e basınca tamamen kapat" (ilk X bildirimindeki seçenek)
  winToast: null,

  // Hızlı DeX › "Tüm pencereler" (genel ayarlar; "Genele uy" diyen pencereler bunları izler)
  settings: {
    smartResize: true, // Gerçek Çözünürlük
    dragTitle: false, // Sürükleyici başlık (varsayılan)
    flexLock: false, // Varsayılan Flex DP kilidi
    resolution: 'dynamic_fix',
    canvasFit: 'fill',
    bitrate: '8',
    fps: '60',
    codec: 'h265',
    handoffWindowing: 'fullscreen',
    prelanding: 'auto',
    appClosed: 'close',
    windowMode: 'hybrid',
  },
  customResolutions: ['custom_1200x900', 'custom_1600x1000'],

  // Telefon
  toggles: { wifi: true, bluetooth: true, data: true, sound: true, dnd: false, flashlight: false, screenOff: false, awake: true },
  volume: 62,
  wifiSsid: 'Ev_Ağı_5G',
  wifiJoining: null,
  btConnected: ['buds', 'band'],
  // Medya oturumları: her biri bir kuyruktaki parçayı çalar. Görünür alanlar (title, artist…) `withTrack` ile türetilir.
  media: { sessions: MEDIA_SESSIONS().map(withTrack), activeId: 'ytm' },

  // Uygulamalar ve pencereler
  apps: APPS,
  pinned: [...DEFAULT_PINNED],
  usage: seedUsage(), // pkg → { count, last } (frecency: öneriler, arama sırası, kategori içi sıra)
  hiddenSuggestions: [], // "Önerilerde gösterme"
  categoryOverrides: {}, // pkg → kategori (kullanıcı düzeltmesi)
  appsView: readAppsView(), // 'category' | 'grid' | 'list' — Windows gibi hatırlanır
  taskbarPins: [...DEFAULT_TASKBAR_PINS],
  windows: sampleWindows(),
  zOrder: ['w-com.android.chrome'],
  focusedId: 'w-com.android.chrome',
  pending: [],
  moving: {}, // id → hedef konum (aktarma sürerken)
  flash: null, // ekran görüntüsü parlaması alan pencere
});

export const useFly = create((set, get) => {
  const toast = (text, tone = 'neutral') => set({ toast: { id: Date.now() + Math.random(), text, tone } });
  const notify = (title, body, action) => set({ winToast: { id: Date.now(), title, body, action } });
  const appName = (pkg) => (appByPkg(pkg) ?? PHONE_SCREEN).name;
  // Pencerelerin "ses çalıyor" rozeti medya oturumlarını izler.
  const syncWindowsPlaying = () =>
    set((s) => ({
      windows: s.windows.map((w) => {
        const m = s.media.sessions.find((x) => x.pkg === w.pkg);
        return m && m.playing !== w.playing ? { ...w, playing: m.playing } : w;
      }),
    }));

  const focusWindow = (id) =>
    set((s) => ({
      focusedId: id,
      zOrder: [...s.zOrder.filter((x) => x !== id), id],
      windows: s.windows.map((w) => (w.id === id ? { ...w, minimized: false } : w)),
    }));

  const ensureWindow = (pkg, location) => {
    const s = get();
    const existing = s.windows.find((w) => w.pkg === pkg);
    if (existing) {
      set({ windows: s.windows.map((w) => (w.pkg === pkg ? { ...w, location, minimized: false } : w)) });
      return existing.id;
    }
    const win = makeWindow(pkg, { location });
    set({ windows: [...s.windows, win] });
    return win.id;
  };

  const finishConnect = () => {
    const { pending } = get();
    set({ conn: 'connected', connectStep: 0, retry: 0 });
    if (!pending.length) return;
    set({ tab: 'apps' });
    toast(pending.length === 1 ? `${appName(pending[0])} açılıyor` : `Bekleyen ${pending.length} uygulama açılıyor`);
    launchBatches(pending).forEach((batch, i) => {
      later(
        () => {
          for (const pkg of batch) focusWindow(ensureWindow(pkg, 'pc'));
          set((s) => ({ pending: s.pending.filter((p) => !batch.includes(p)) }));
        },
        450 + i * 1100,
      );
    });
  };

  return {
    ...initialState(),

    // ── Prototip denetimleri ──
    setTheme: (theme) => set({ theme }),
    setReducedMotion: (reducedMotion) => set({ reducedMotion }),
    setKeepOpen: (keepOpen) => set({ keepOpen }),
    setControlsOpen: (controlsOpen) => set({ controlsOpen }),
    setApkOutcome: (apkOutcome) => set({ apkOutcome }),
    set5555: (insecure5555) => set((s) => ({ insecure5555, device: { ...s.device, transport: insecure5555 ? 'wifi' : s.device.transport } })),
    setBattery: (battery) => set((s) => ({ device: { ...s.device, battery } })),
    setCharging: (charging) => set((s) => ({ device: { ...s.device, charging } })),
    setHot: (hot) => set((s) => ({ device: { ...s.device, tempC: hot ? 44 : 36, load: hot ? 'yüksek' : 'düşük' } })),
    // Prototip: 0 / 1 / 3 medya oturumu.
    setMediaCount: (n) =>
      set(() => {
        const all = MEDIA_SESSIONS().map(withTrack);
        const sessions = n === 0 ? [] : n === 1 ? all.slice(0, 1) : all;
        return { media: { sessions, activeId: sessions[0]?.id ?? null } };
      }),
    clearWindows: () => set({ windows: [], zOrder: [], focusedId: null }),
    restoreSample: () => set({ windows: sampleWindows(), zOrder: ['w-com.android.chrome'], focusedId: 'w-com.android.chrome' }),
    reset: () => {
      newGeneration();
      const keep = { theme: get().theme, controlsOpen: get().controlsOpen };
      set({ ...initialState(), ...keep });
    },

    // ── Panel ──
    openFlyout: (via = 'tray') => {
      const s = get();
      if (s.quit) return;
      const tab = initialTab({ viaShortcut: via === 'shortcut' });
      const keepSearch = via !== 'shortcut' && Date.now() - s.closedAt < SEARCH_MEMORY_MS;
      set({ open: true, openedVia: via, tab, search: keepSearch ? s.search : '', phoneView: null });
    },
    closeFlyout: () => set({ open: false, closedAt: Date.now() }),
    toggleFlyout: (via = 'tray') => (get().open ? get().closeFlyout() : get().openFlyout(via)),
    setTab: (tab) => set({ tab }),
    setWindowSection: (windowSection) => set({ windowSection }),
    setSearch: (search) => set({ search }),
    setPhoneView: (phoneView) => set({ phoneView }),
    showToast: toast,
    clearToast: (id) => set((s) => (s.toast?.id === id ? { toast: null } : {})),
    clearWinToast: (id) => set((s) => (s.winToast?.id === id ? { winToast: null } : {})),

    // ── Uygulamalar ──
    openApp: (pkg, where = 'pc') => {
      const s = get();
      get().recordUse(pkg);
      if (s.conn !== 'connected') {
        get().queueApp(pkg);
        return;
      }
      const id = ensureWindow(pkg, where);
      if (where === 'pc') {
        focusWindow(id);
        if (!get().keepOpen) get().closeFlyout();
      } else {
        set({ focusedId: id });
        toast(`${appName(pkg)} telefonda açıldı`);
      }
    },
    recordUse: (pkg) => set((s) => ({ usage: { ...s.usage, [pkg]: { count: (s.usage[pkg]?.count ?? 0) + 1, last: Date.now() } } })),
    hideSuggestion: (pkg) => {
      set((s) => ({ hiddenSuggestions: [...s.hiddenSuggestions, pkg] }));
      toast(`${appName(pkg)} önerilerde gösterilmeyecek`);
    },
    setCategory: (pkg, category) =>
      set((s) => {
        const next = { ...s.categoryOverrides };
        if (category) next[pkg] = category;
        else delete next[pkg];
        return { categoryOverrides: next };
      }),
    setAppsView: (appsView) => {
      try {
        globalThis.localStorage?.setItem(APPS_VIEW_KEY, appsView);
      } catch {
        /* özel kip */
      }
      set({ appsView });
    },
    togglePin: (pkg) => {
      const { pinned } = get();
      if (pinned.includes(pkg)) {
        set({ pinned: pinned.filter((p) => p !== pkg) });
        toast(`${appName(pkg)} sabitlenenlerden çıkarıldı`);
      } else if (pinned.length >= PINNED_LIMIT) {
        toast(`En fazla ${PINNED_LIMIT} uygulama sabitlenebilir`, 'warning');
      } else {
        set({ pinned: [...pinned, pkg] });
        toast(`${appName(pkg)} sabitlendi`);
      }
    },
    movePinned: (from, to) =>
      set((s) => {
        if (from === to) return {};
        const next = [...s.pinned];
        const [item] = next.splice(from, 1);
        next.splice(to, 0, item);
        return { pinned: next };
      }),
    toggleTaskbarPin: (pkg) => {
      const { taskbarPins } = get();
      const on = taskbarPins.includes(pkg);
      set({ taskbarPins: on ? taskbarPins.filter((p) => p !== pkg) : [...taskbarPins, pkg] });
      toast(on ? `${appName(pkg)} görev çubuğundan kaldırıldı` : `${appName(pkg)} görev çubuğuna sabitlendi`);
    },

    // Görev çubuğundaki sabitli telefon uygulaması (rapor §5.11)
    launchFromTaskbar: (pkg) => {
      const s = get();
      if (s.quit) {
        get().relaunch();
        get().queueApp(pkg);
        return;
      }
      if (s.conn === 'connected') {
        const win = s.windows.find((w) => w.pkg === pkg && w.location === 'pc');
        if (win && !win.minimized && s.focusedId === win.id) {
          set({ windows: s.windows.map((w) => (w.id === win.id ? { ...w, minimized: true } : w)) });
          return;
        }
        focusWindow(ensureWindow(pkg, 'pc'));
        return;
      }
      get().queueApp(pkg);
    },
    queueApp: (pkg) => {
      const s = get();
      const { pending, result } = addPending(s.pending, pkg);
      set({ pending });
      if (!s.open) get().openFlyout('taskbar');
      if (result === 'full') toast('En fazla 3 uygulama bekleyebilir', 'warning');
      else if (result === 'exists') toast(`${appName(pkg)} zaten bekliyor`);
      else toast(`${appName(pkg)} bağlanınca açılacak`);
    },
    removePending: (pkg) => set((s) => ({ pending: s.pending.filter((p) => p !== pkg) })),

    // ── Pencereler ──
    focusWindow,
    setTarget: (id) => set({ focusedId: id }),
    dragWindow: (id, pos) => set((s) => ({ windows: s.windows.map((w) => (w.id === id ? { ...w, pos } : w)) })),
    minimizeWindow: (id) => set((s) => ({ windows: s.windows.map((w) => (w.id === id ? { ...w, minimized: true } : w)) })),
    moveWindow: (id, location) => {
      const s = get();
      const win = s.windows.find((w) => w.id === id);
      if (!win || win.location === location || s.moving[id]) return;
      set({ moving: { ...s.moving, [id]: location } });
      later(() => {
        set((st) => {
          const { [id]: _, ...moving } = st.moving;
          return {
            moving,
            windows: st.windows.map((w) => (w.id === id ? { ...w, location, minimized: false } : w)),
          };
        });
        if (location === 'pc') focusWindow(id);
        toast(location === 'pc' ? `${appName(win.pkg)} bilgisayara alındı` : `${appName(win.pkg)} telefona aktarıldı`);
      }, 850);
    },
    setSetting: (key, value) => set((s) => ({ settings: { ...s.settings, [key]: value } })),
    patchWindow: (id, patch) => set((s) => ({ windows: s.windows.map((w) => (w.id === id ? { ...w, ...patch } : w)) })),
    setDpiPolicy: (id, dpiPolicy) => set((s) => ({ windows: s.windows.map((w) => (w.id === id ? { ...w, dpiPolicy } : w)) })),
    setOverride: (id, key, value) =>
      set((s) => ({
        windows: s.windows.map((w) => {
          if (w.id !== id) return w;
          const overrides = { ...w.overrides };
          if (value === null || value === undefined) delete overrides[key];
          else overrides[key] = value;
          return { ...w, overrides };
        }),
      })),
    addCustomResolution: (mode) => set((s) => ({ customResolutions: [mode, ...s.customResolutions.filter((m) => m !== mode)].slice(0, 8) })),
    removeCustomResolution: (mode) => set((s) => ({ customResolutions: s.customResolutions.filter((m) => m !== mode) })),
    setAudio: (id, audio) => set((s) => ({ windows: s.windows.map((w) => (w.id === id ? { ...w, audio } : w)) })),
    setWindowVolume: (id, volume) => set((s) => ({ windows: s.windows.map((w) => (w.id === id ? { ...w, volume } : w)) })),
    setOnTop: (id, onTop) => set((s) => ({ windows: s.windows.map((w) => (w.id === id ? { ...w, onTop } : w)) })),
    closeWindow: (id) => {
      // "Pencereyi kapat" = pencere kapanır, uygulama telefonda bekler (CLOSE_KEEPS_APP); hedef sıradakine geçer.
      const s = get();
      const win = s.windows.find((w) => w.id === id);
      if (!win) return;
      const windows = s.windows.map((w) => (w.id === id ? { ...w, location: 'phone', minimized: false } : w));
      const next = nextTarget(windows, id, s.zOrder) ?? id;
      set({ windows, focusedId: next, zOrder: s.zOrder.filter((x) => x !== id) });
      toast(`${appName(win.pkg)} telefonda bekliyor`);
    },
    removeApp: (id) => {
      const s = get();
      const win = s.windows.find((w) => w.id === id);
      const windows = s.windows.filter((w) => w.id !== id);
      set({ windows, focusedId: nextTarget(s.windows, id, s.zOrder), zOrder: s.zOrder.filter((x) => x !== id) });
      if (win) toast(`${appName(win.pkg)} kapatıldı`);
    },
    screenshot: (id) => {
      const win = get().windows.find((w) => w.id === id);
      if (!win) return;
      set({ flash: id });
      later(() => set((s) => (s.flash === id ? { flash: null } : {})), 380);
      toast("Ekran görüntüsü panoya kopyalandı · Resimler'e kaydedildi");
    },

    // ── Telefon ──
    toggle: (key) => set((s) => ({ toggles: { ...s.toggles, [key]: !s.toggles[key] } })),
    setVolume: (v) => {
      const volume = Math.max(0, Math.min(100, Math.round(v)));
      set((s) => ({ volume, toggles: { ...s.toggles, sound: volume > 0 ? true : s.toggles.sound } }));
    },
    joinWifi: (ssid) => {
      if (get().wifiSsid === ssid) return;
      set({ wifiJoining: ssid });
      later(() => set({ wifiSsid: ssid, wifiJoining: null }), 900);
    },
    toggleBt: (id) => set((s) => ({ btConnected: s.btConnected.includes(id) ? s.btConnected.filter((x) => x !== id) : [...s.btConnected, id] })),
    // ── Medya (DeX Medya Merkezi ile aynı eylemler) ──
    mediaToggle: (id) => {
      const now = Date.now();
      set((s) => ({
        media: {
          ...s.media,
          sessions: s.media.sessions.map((m) => (m.id === id ? { ...m, playing: !m.playing, positionMs: positionOf(m, now), updatedAt: now } : m)),
        },
      }));
      syncWindowsPlaying();
    },
    mediaStep: (id, dir) => {
      const now = Date.now();
      set((s) => ({
        media: {
          ...s.media,
          sessions: s.media.sessions.map((m) => {
            if (m.id !== id) return m;
            // "Önceki" parçanın 3. saniyesinden sonra basılınca parçanın başına döner (yaygın oynatıcı alışkanlığı).
            if (dir < 0 && positionOf(m, now) > 3_000) return { ...m, positionMs: 0, updatedAt: now };
            const q = MEDIA_QUEUES[m.id];
            const queueIndex = (m.queueIndex + dir + q.length) % q.length;
            return withTrack({ ...m, queueIndex, positionMs: 0, updatedAt: now, playing: true });
          }),
        },
      }));
      syncWindowsPlaying();
    },
    mediaSeek: (id, positionMs) => {
      const now = Date.now();
      set((s) => ({
        media: {
          ...s.media,
          sessions: s.media.sessions.map((m) => (m.id === id ? { ...m, positionMs: Math.max(0, Math.min(m.durationMs, positionMs)), updatedAt: now } : m)),
        },
      }));
    },
    mediaSelect: (activeId) => set((s) => ({ media: { ...s.media, activeId } })),
    mediaPauseAll: () => {
      const now = Date.now();
      set((s) => ({
        media: {
          ...s.media,
          sessions: s.media.sessions.map((m) => (m.playing ? { ...m, playing: false, positionMs: positionOf(m, now), updatedAt: now } : m)),
        },
      }));
      syncWindowsPlaying();
      toast('Tüm medya duraklatıldı');
    },
    // Ses yolu: uygulamanın penceresi varsa Pencere › Ses ile aynı değer (tek kaynak gibi davranır).
    mediaRoute: (id, route) => {
      const s = get();
      const session = s.media.sessions.find((m) => m.id === id);
      if (!session) return;
      set({
        media: { ...s.media, sessions: s.media.sessions.map((m) => (m.id === id ? { ...m, route } : m)) },
        windows: s.windows.map((w) => (w.pkg === session.pkg ? { ...w, audio: route } : w)),
      });
      toast(route === 'phone' ? 'Ses telefonda' : route === 'pc' ? 'Ses bilgisayarda' : 'Ses ikisinde');
    },
    openPhoneScreen: () => {
      if (get().conn !== 'connected') return;
      focusWindow(ensureWindow(PHONE_SCREEN.pkg, 'pc'));
      if (!get().keepOpen) get().closeFlyout();
    },

    // ── Bağlantı ──
    connect: (phoneId) => {
      newGeneration();
      const phone = SAVED_PHONES.find((p) => p.id === phoneId);
      set((s) => ({
        conn: 'connecting',
        connectStep: 0,
        retry: 0,
        insecure5555: false,
        device: phone ? { ...s.device, id: phone.id, name: phone.name, transport: phone.via === 'USB' ? 'usb' : 'wifi' } : s.device,
      }));
      [1, 2, 3].forEach((step) => later(() => set({ connectStep: step }), step * 650));
      later(finishConnect, 4 * 650);
    },
    cancelConnect: () => {
      newGeneration();
      set({ conn: 'disconnected', connectStep: 0 });
    },
    disconnect: () => {
      newGeneration();
      set({ conn: 'disconnected', windows: [], zOrder: [], focusedId: null, moving: {}, insecure5555: false, phoneView: null });
    },
    loseConnection: () => {
      newGeneration();
      set({ conn: 'lost', retry: 1 });
      later(() => set({ retry: 2 }), 1300);
      later(() => set({ retry: 3 }), 2600);
      later(() => {
        set({ conn: 'connected', retry: 0 });
        toast('Bağlantı yeniden kuruldu');
      }, 3900);
    },
    setConn: (state) => {
      const api = get();
      if (state === 'connecting') api.connect();
      else if (state === 'disconnected') api.disconnect();
      else if (state === 'lost') {
        if (api.conn === 'connected') api.loseConnection();
      } else {
        newGeneration();
        set({ conn: 'connected', connectStep: 0, retry: 0 });
      }
    },
    switchPhone: (phoneId) => {
      if (phoneId === get().device.id) return;
      get().disconnect();
      get().connect(phoneId);
    },
    close5555: () => {
      set((s) => ({ insecure5555: false, device: { ...s.device, transport: 'wifi' } }));
      toast('5555 kapatıldı · bağlantı şifreli sürüyor');
    },

    // ── Mod ──
    setMode: (mode) => {
      const s = get();
      if (s.mode === mode) return;
      if (s.conn !== 'connected') {
        set({ mode });
        toast(mode === 'desktop' ? 'Bağlanınca DeX masaüstü açılır' : 'Bağlanınca uygulamalar kendi pencerelerinde açılır');
        return;
      }
      if (mode === 'desktop') {
        set({ mode, windows: s.windows.map((w) => (w.location === 'pc' ? { ...w, minimized: false } : w)) });
        if (!s.keepOpen) get().closeFlyout();
        return;
      }
      get().leaveDesktop();
    },
    // Masaüstü modundan çıkış (mod anahtarı ya da DeX penceresinin X'i): masaüstü kapanır, uygulamalar telefonda bekler,
    // bağlantı sürer, OpenDeX tepside yaşar (K15 önerisi).
    leaveDesktop: () => {
      const s = get();
      set({ mode: 'window', windows: s.windows.map((w) => ({ ...w, location: 'phone', minimized: false })) });
      if (!s.backgroundNoticeShown) {
        set({ backgroundNoticeShown: true });
        notify('OpenDeX arka planda çalışıyor', 'Telefon bağlı kaldı. Tepsideki simgeden açabilirsin.', {
          label: "X'e basınca tamamen kapat",
          id: 'quit-on-x',
        });
      }
    },

    // DeX masaüstü penceresinin X'i.
    closeDesktop: () => (get().quitOnX ? get().quitApp() : get().leaveDesktop()),
    setQuitOnX: (quitOnX) => {
      set({ quitOnX });
      notify('Tercih kaydedildi', quitOnX ? "Masaüstünde X'e basınca OpenDeX tamamen kapanacak." : 'X artık OpenDeX’i tepside bırakır.');
    },

    // ── Uygulama yaşam döngüsü ──
    quitApp: () => {
      newGeneration();
      set({ quit: true, open: false, conn: 'disconnected', windows: [], zOrder: [], focusedId: null, mode: 'window', pending: [] });
    },
    relaunch: () => {
      set({ quit: false });
      get().connect();
    },

    // ── Dosya bırakma (onaylanan özellik 6 + 9) ──
    dropFiles: (files) => {
      const file = files[0];
      if (!file) return;
      const isApk = file.name.toLowerCase().endsWith('.apk');
      set({ tab: 'apps', search: '', dropResult: { phase: 'working', name: file.name, isApk } });
      later(
        () => {
          const st = get();
          const path = `Telefon › Download › OpenDeX › ${file.name}`;
          let result;
          if (st.conn !== 'connected') result = { kind: 'failed' };
          else if (isApk && st.apkOutcome === 'install') result = { kind: 'installed' };
          else if (isApk) result = { kind: 'sent-apk', path };
          else result = { kind: 'sent', path };
          set({ dropResult: { phase: 'done', name: file.name, isApk, ...result } });
        },
        isApk ? 1600 : 1100,
      );
    },
    dismissDrop: () => set({ dropResult: null }),
  };
});

// Parça bitince: müzik/podcast sıradakine geçer, video sonunda durur (saniyede bir bakılır).
if (typeof window !== 'undefined') {
  setInterval(() => {
    const st = useFly.getState();
    const now = Date.now();
    for (const m of st.media.sessions) {
      if (m.playing && positionOf(m, now) >= m.durationMs) {
        if (m.id === 'yt') st.mediaToggle(m.id);
        else st.mediaStep(m.id, 1);
      }
    }
  }, 1000);
}
