// Cihaz yöneticisinin eylemleri ve paylaşılan durumu: taskbar'daki Cihaz Merkezi ile "Cihaz bağla" penceresi AYNI deposu
// kullanır, böylece bir yüzeyde başlayan iş (ör. kablosuza geçiş) ötekinde de "sürüyor" görünür.
//
// Her eylem gerçek bir backend çağrısıdır; sonuç uydurulmaz. Cihaz listesinin kendisi burada değil: backend her değişikliği
// `devices_changed` ile iter (wireless/deviceState.js → systemStore). Burada yalnız kayıtlı cihazlar (GET /devices/known —
// mDNS "ağda bulundu" bilgisi olay taşımadığından, bir yüzey açıkken yoklanır), süren eylem, satır içi sonuç notları ve
// pencerenin açık/kapalı durumu tutulur.
import { create } from 'zustand';
import { api } from '../lib/api.js';
import { invokeShell } from '../lib/tauriShell.js';
import { useSystemStore } from '../state/systemStore.js';
import { LINK_USB, LINK_WIFI, WAY_APP, WAY_PAIRED, addressRoute, appLine, connectRoute, linkChoices, wifiWays } from './deviceModel.js';
import { useCompanionStore } from './companionStore.js';
import { usePortExitStore } from './wifiSafety/portExitStore.js';
import { resetWifiSafety, useWifiSafetyStore } from './wifiSafety/wifiSafetyStore.js';
import { isPlainTcpPort } from './wifiSafety/wifiSafetyModel.js';
import { t } from '../i18n/index.js';

// Registered devices are re-read when adb's list changes (devices_changed, pushed) and, slowly, for the one thing that
// carries no event: mDNS "found on the network".
export const KNOWN_POLL_MS = 30000;
export const NOTE_MS = 6000;
const PORT_KEY = 'opendex.adbTcpPort';
export const DEFAULT_TCP_PORT = '5555';

function readPort() {
  try {
    const stored = window.localStorage.getItem(PORT_KEY);
    return /^\d{1,5}$/.test(stored || '') ? stored : DEFAULT_TCP_PORT;
  } catch {
    return DEFAULT_TCP_PORT;
  }
}

/** Why the encrypted line of the app did not come up (`code` of POST /device/app-line), as what to do about it. */
const APP_LINE_TEXT = {
  app_missing: () => t('devices.app_missing'),
  not_installed: () => t('devices.app_missing'),
  app_old: () => t('devices.app_old'),
  app_silent: () => t('devices.app_silent'),
  open_app: () => t('devices.app_open_it'),
  needs_cable: () => t('devices.app_needs_cable'),
  no_network: () => t('companion.why_no_network'),
  remote_off: () => t('companion.why_remote_off'),
  other_phone: () => t('pair.added_other_phone'),
};
export const appLineText = (code) => (APP_LINE_TEXT[code] || (() => t('devices.app_failed')))();

const noteTimers = new Map();
let watchers = 0;
let pollTimer = null;
let stopListWatch = null;

const toast = (message, tone) => useSystemStore.getState().pushToast(message, tone ? { tone } : undefined);
const errorText = (err, fallback) => (typeof err?.detail === 'string' && err.detail.trim() ? err.detail : fallback);

export const useDeviceHubStore = create((set, get) => {
  const clearNote = (key) => {
    clearTimeout(noteTimers.get(key));
    noteTimers.delete(key);
    if (get().notes[key]) {
      set((s) => {
        const { [key]: _gone, ...rest } = s.notes;
        return { notes: rest };
      });
    }
  };
  /** Satır içi sonuç notu (eylemin yapıldığı satırın altında, birkaç saniye). */
  const note = (key, tone, text) => {
    clearTimeout(noteTimers.get(key));
    set((s) => ({ notes: { ...s.notes, [key]: { tone, text } } }));
    noteTimers.set(key, setTimeout(() => clearNote(key), NOTE_MS));
  };

  /**
   * Tek seferde bir eylem: ikinci tıklama (ya da başka yüzeyden aynı anda gelen) yok sayılır. Başarısızlık satır içinde VE
   * sistem bildiriminde söylenir (panel o sırada kapanmış olabilir); başarı, oturumu değiştirenler için bildirimle duyurulur.
   */
  const run = async (key, action, work, { success, failure }) => {
    if (get().busy) return false;
    set({ busy: { key, action } });
    clearNote(key);
    try {
      await work();
      const text = typeof success === 'function' ? success() : success;
      if (text) toast(text, 'success');
      return true;
    } catch (err) {
      const text = errorText(err, failure);
      note(key, 'error', text);
      toast(text, 'error');
      return false;
    } finally {
      set({ busy: null });
    }
  };

  /**
   * 5555 (düz `adb tcpip`, şifresiz) ile bağlanmadan önce ağ incelenir ve karar penceresi gösterilir — her seferinde (wifiSafety/).
   * true: devam; false: vazgeçildi ya da eşleştirme koduna geçildi (o pencere açıldı). Satır, inceleme sürerken "kontrol ediliyor" der.
   */
  const confirmPlainTcp = async (key, action) => {
    set({ busy: { key, action } });
    note(key, 'info', t('wifisafety.checking'));
    const looked = () => {   // the look is over: no more "checking" and the row is free (a dialog, if any, is modal)
      clearNote(key);
      if (get().busy?.key === key && get().busy.action === action) set({ busy: null });
    };
    let decision = 'cancel';
    try {
      decision = await useWifiSafetyStore.getState().decide({ onChecked: looked });
    } finally {
      looked();
    }
    if (decision === 'pair') get().openConnectDialog('add', 'code');
    return decision === 'continue';
  };

  return {
    known: [],
    knownLoaded: false,
    busy: null, // { key, action } — süren eylem
    notes: {}, // key → { tone, text }
    port: readPort(),
    dialog: { open: false, reason: null }, // reason: 'disconnected' | 'add' | 'first-run'
    pairingTab: null, // { id, n } — a request (from the Wi-Fi safety dialog) for the window to show one pairing method

    setPort(value) {
      const port = String(value || '').replace(/\D/g, '').slice(0, 5);
      set({ port });
      try {
        if (/^\d{1,5}$/.test(port) && Number(port) >= 1 && Number(port) <= 65535) window.localStorage.setItem(PORT_KEY, port);
      } catch {
        /* depolama yoksa yalnız bu oturum için */
      }
    },

    async fetchKnown() {
      try {
        const list = await api.get('/api/devices/known');
        set({ known: Array.isArray(list) ? list : [], knownLoaded: true });
      } catch {
        set({ knownLoaded: true }); // okunamadı: son bilinen liste kalır (yoksa boş)
      }
    },

    /** Bir yüzey açıkken kayıtlıları tazeler (referans sayaçlı); dönen fonksiyon bırakır. */
    watchKnown() {
      watchers += 1;
      if (watchers === 1) {
        get().fetchKnown();
        pollTimer = setInterval(() => get().fetchKnown(), KNOWN_POLL_MS);
        stopListWatch = useSystemStore.subscribe((state, prev) => {
          if (state.devices !== prev.devices) get().fetchKnown();
        });
      }
      return () => {
        watchers -= 1;
        if (watchers === 0) {
          clearInterval(pollTimer);
          pollTimer = null;
          stopListWatch?.();
          stopListWatch = null;
        }
      };
    },

    // `tab`: the pairing method the window should show ('qr' | 'code' | 'ip'); null leaves the user's own choice alone.
    openConnectDialog(reason = 'add', tab = null) {
      set({ dialog: { open: true, reason }, ...(tab ? { pairingTab: { id: tab, n: (get().pairingTab?.n ?? 0) + 1 } } : {}) });
    },
    closeConnectDialog() {
      if (get().dialog.open) set({ dialog: { open: false, reason: null } });
    },

    /**
     * Bir cihaza bağlan: canlı hattı varsa onu seçer (USB öncelikli), yoksa eşli uygulamanın şifreli hattı, o da yoksa kayıtlı
     * kablosuz adres. `byAddress`: kullanıcı menüden uygulama yerine adresi seçti.
     */
    async connect(group, { byAddress = false } = {}) {
      const route = (byAddress && addressRoute(group)) || connectRoute(group);
      if (route?.kind === 'app') {
        if (get().busy) return false;
        await invokeShell('ensure_remote');   // the app's line ends in the control process
        return get().connectByApp(group);
      }
      if (!route) {
        note(group.key, 'info', group.known?.last_transport === 'usb' ? t('devices.note_plug_usb') : t('devices.note_no_route'));
        return false;
      }
      // Kayıtlı bir 5555 (eşleştirme koduyla bağlanmamış) cihaza ya da açık bir ip:5555 hattına bağlanmak da şifresiz kapıdan geçer.
      const plainTcp = route.kind === 'known'
        ? !group.known?.wireless_debugging_paired
        : route.transport === LINK_WIFI && isPlainTcpPort(String(route.serial).split(':').pop(), get().port);
      if (plainTcp) {
        if (get().busy) return false;
        if (!(await confirmPlainTcp(group.key, 'connect'))) return false;
      }
      const ok = await run(group.key, 'connect', async () => {
        if (route.kind === 'bind') await api.post('/api/device/bind', { serial: route.serial });
        else await api.post(`/api/devices/known/${encodeURIComponent(route.androidId)}/connect`);
      }, {
        success: t('devices.toast_connected', { name: group.name }),
        failure: route.kind === 'known' ? t('devices.error_reconnect') : t('devices.error_connect'),
      });
      if (ok) get().fetchKnown();
      return ok;
    },

    /** The session onto the encrypted line of the phone app. `group` may be a phone that is not connected but has the app open. */
    async connectByApp(group) {
      const ok = await run(group.key, 'switch-app', async () => {
        try {
          await api.post('/api/device/app-line', { android_id: group.androidId });
        } catch (err) {
          throw { detail: appLineText(err?.code) };
        }
      }, { success: t('devices.toast_on_app'), failure: t('devices.app_failed') });
      if (ok) get().fetchKnown();
      return ok;
    },

    /** A phone that was just added by QR code comes here by itself. Null once it is, otherwise the code of what is in the way: the page says it
     * in place (AddedPhone.jsx), so there is no toast. */
    async connectAdded(phone) {
      await invokeShell('ensure_remote');
      try {
        await api.post('/api/companion/connect', { phone });
      } catch (err) {
        return err?.code ?? 'failed';
      }
      get().fetchKnown();
      return null;
    },

    /** One of the rows under Wi-Fi was pressed (deviceModel.wifiWays). */
    async switchWay(group, way) {
      const row = wifiWays(group, useCompanionStore.getState().status, get().port).find((one) => one.way === way);
      if (!row?.available || row.active) return false;
      if (way === WAY_APP) return get().connectByApp(group);
      if (row.link) {
        if (way !== WAY_PAIRED) {
          if (get().busy) return false;
          if (!(await confirmPlainTcp(group.key, 'switch-wifi'))) return false;
        }
        return run(group.key, 'switch-wifi', () => api.post('/api/device/bind', { serial: row.link.serial }),
          { success: t('devices.toast_on_wifi'), failure: t('devices.error_switch_wifi') });
      }
      if (way === WAY_PAIRED) {
        get().openConnectDialog('add', 'code');
        return false;
      }
      return get().switchPlain(group);
    },

    /**
     * Etkin cihazın hattını değiştir. Wi-Fi: telefonda OpenDeX uygulaması eşliyse HER ZAMAN onun şifreli hattı; yoksa aynı telefonun
     * açık Wi-Fi hattı, o da yoksa USB'den `adb tcpip`.
     */
    async switchLink(group, target) {
      if (!group?.active || (target !== LINK_USB && target !== LINK_WIFI)) return false;
      const usb = target === LINK_USB;
      if (!usb && appLine(group, useCompanionStore.getState().status) && linkChoices(group)[LINK_WIFI].reason !== 'busy') {
        return get().connectByApp(group);
      }
      const link = usb ? group.usbLink : group.wifiLink;
      if (link?.state === 'device' && (usb || !link.active)) {
        return run(group.key, `switch-${target}`, () => api.post('/api/device/bind', { serial: link.serial }), usb
          ? { success: t('devices.toast_on_usb'), failure: t('devices.error_switch_usb') }
          : { success: t('devices.toast_on_wifi'), failure: t('devices.error_switch_wifi') });
      }
      if (usb) {
        note(group.key, 'info', t('devices.note_plug_usb'));
        return false;
      }
      // The cable is gone: nothing can open the port now, but the phone may still answer where it was on Wi-Fi the last time. Fails
      // before the session is touched, so its windows go on waiting for the cable.
      if (linkChoices(group)[LINK_WIFI].viaKnown) {
        if (get().busy) return false;
        if (!group.known.wireless_debugging_paired && !(await confirmPlainTcp(group.key, 'connect'))) return false;
        return run(group.key, 'switch-wifi', () => api.post(`/api/devices/known/${encodeURIComponent(group.known.android_id)}/connect`), {
          success: t('devices.toast_on_wifi'),
          failure: t('devices.error_lost_wifi'),
        });
      }
      return get().switchPlain(group);
    },

    /** `adb tcpip`: the cable stays in until the phone has answered over Wi-Fi. */
    async switchPlain(group) {
      const port = get().port;
      if (!(Number(port) >= 1 && Number(port) <= 65535)) {
        note(group.key, 'error', t('devices.error_port'));
        return false;
      }
      // `adb tcpip` opens the phone to EVERY host on the network, no password: the network is looked at first and the user decides
      // (wifiSafety/) — every time, whatever the network.
      if (get().busy) return false;
      if (!(await confirmPlainTcp(group.key, 'switch-wifi'))) return false;
      return run(group.key, 'switch-wifi', () => api.post(`/api/device/tcpip?port=${encodeURIComponent(port)}`), {
        success: t('devices.toast_on_wifi_unplug'),
        failure: t('devices.error_switch_wifi'),
      });
    },

    /** "Durdur" next to "… aranıyor": nothing connects by itself until the user picks a phone. */
    async stopLooking() {
      await api.post('/api/device/auto-connect/pause').catch(() => toast(t('devices.error_connect'), 'error'));
    },

    /** Oturumu bitir; backend otomatik bağlanmayı duraklatır ve "Cihaz bağla" penceresi kayıtlılarla açılır. */
    async disconnect(group) {
      if (!(await usePortExitStore.getState().ask())) return false;   // the 5555 port: the user decides, or gives up
      let portClosed = false;   // the backend closed the password-less 5555 port with the session (setting: adb_tcpip_on_exit)
      const ok = await run(group?.key || 'active', 'disconnect', async () => {
        const res = await api.post('/api/device/disconnect');
        portClosed = res?.tcpip_closed === true;
      }, {
        success: () => t('devices.toast_disconnected', { name: group?.name || t('common.android_cihazi') }) + (portClosed ? ` ${t('wifisafety.toast_port_closed')}` : ''),
        failure: t('devices.error_disconnect'),
      });
      if (ok) {
        get().fetchKnown();
        get().openConnectDialog('disconnected');
      }
      return ok;
    },

    async forget(group) {
      const androidId = group?.known?.android_id;
      if (!androidId) return false;
      const ok = await run(group.key, 'forget', () => api.delete(`/api/devices/known/${encodeURIComponent(androidId)}`), {
        success: t('devices.toast_forgotten', { name: group.name }),
        failure: t('devices.error_forget'),
      });
      if (ok) set((s) => ({ known: s.known.filter((d) => d.android_id !== androidId) }));
      return ok;
    },

    async rename(group, alias) {
      const androidId = group?.known?.android_id;
      if (!androidId) return false;
      const next = String(alias || '').trim();
      if ((group.known.alias || '') === next) return true;
      let saved = null;
      const ok = await run(group.key, 'rename', async () => {
        saved = await api.patch(`/api/devices/known/${encodeURIComponent(androidId)}`, { alias: next || null });
      }, { success: null, failure: t('devices.error_rename') });
      if (ok) {
        set((s) => ({ known: s.known.map((d) => (d.android_id === androidId ? { ...d, ...(saved || {}), alias: next || null } : d)) }));
      }
      return ok;
    },

    async copy(text, label) {
      try {
        await navigator.clipboard.writeText(text);
        toast(t('devices.toast_copied', { value: label || text }), 'success');
      } catch {
        toast(t('devices.error_copy'), 'error');
      }
    },
  };
});

/** Yalnız testler için: zamanlayıcıları ve sayaçları sıfırlar. */
export function resetDeviceHubStore() {
  resetWifiSafety();
  noteTimers.forEach((id) => clearTimeout(id));
  noteTimers.clear();
  clearInterval(pollTimer);
  pollTimer = null;
  watchers = 0;
  useDeviceHubStore.setState({ known: [], knownLoaded: false, busy: null, notes: {}, port: DEFAULT_TCP_PORT, dialog: { open: false, reason: null }, pairingTab: null });
}
