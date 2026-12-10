// 5555 ile bağlanmadan önce ağ incelenir (devices/wifiSafety) ve karar penceresi HER seferinde çıkar — güvenli ağda da, daha önce devam
// edilmiş ağda da ("bir daha sorma" yok): eşleştirme koduna geç · devam · vazgeç. Ortak/açık/kalabalık ağda "yine de devam" bilinçli onay ister.
// Aynı pencere üç yoldan açılır: USB'den Wi-Fi'ye geçiş, kayıtlı/açık ip:5555 hattına bağlanma, elle IP:5555.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));

import { api } from '../src/lib/api.js';
import { useSystemStore } from '../src/state/systemStore.js';
import { resetDeviceHubStore, useDeviceHubStore } from '../src/devices/deviceHubStore.js';
import { groupDevices } from '../src/devices/deviceModel.js';
import { applyDeviceState } from '../src/wireless/deviceState.js';
import WifiSafetyDialog from '../src/devices/wifiSafety/WifiSafetyDialog.jsx';
import { CACHE_MS, resetWifiSafety, useWifiSafetyStore } from '../src/devices/wifiSafety/wifiSafetyStore.js';
import { evidenceRows, isPlainTcpPort, pairingAvailable, titleKey } from '../src/devices/wifiSafety/wifiSafetyModel.js';

const net = (over = {}) => ({
  level: 'caution', host: 'router', ssid: 'Ev Wi-Fi', others: 4, reasons: ['shared_router', 'others_present'],
  pairing_supported: true, fingerprint: 'fp-home', ...over,
});
const SAFE = net({ level: 'safe', host: 'phone', others: 0, reasons: ['own_hotspot', 'nobody_else'], fingerprint: 'fp-hotspot' });
const CAUTION = net();
const DANGER = net({
  level: 'danger', ssid: 'Kafe', others: 31, reasons: ['shared_router', 'others_present', 'crowded', 'public_profile', 'open_wifi'], fingerprint: 'fp-cafe',
});

const answerWith = (assessment) => api.get.mockImplementation((path) => Promise.resolve(path === '/api/pairing/network-assessment' ? assessment : null));
const dialogOpen = () => waitFor(() => expect(useWifiSafetyStore.getState().dialog).not.toBeNull());

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  resetDeviceHubStore();
  answerWith(SAFE);
});
afterEach(cleanup);

describe('model', () => {
  it('titles and evidence say what was seen, in words (colour is never the only cue)', () => {
    expect(titleKey(SAFE)).toBe('wifisafety.title_safe');
    expect(titleKey(DANGER)).toBe('wifisafety.title_danger');
    expect(titleKey(CAUTION)).toBe('wifisafety.title_caution');
    expect(titleKey(net({ reasons: ['unmeasured'], others: null }))).toBe('wifisafety.title_unmeasured');

    const texts = evidenceRows(DANGER).map((r) => r.text);
    expect(texts).toEqual(expect.arrayContaining([
      expect.stringContaining('Kafe'), expect.stringContaining('ortak bir yönlendirici'), expect.stringContaining('31'),
      expect.stringContaining('Genel'), expect.stringContaining('şifresiz'), expect.stringContaining('Kalabalık'),
    ]));
    expect(evidenceRows(SAFE).map((r) => r.tone)).toEqual(['muted', 'ok', 'ok']);
    expect(evidenceRows(net({ others: null, ssid: null, host: 'unknown' })).map((r) => r.tone)).toEqual(['muted', 'muted', 'muted']);
  });

  it('pairing by code is unavailable only when the phone is known to be older than Android 11', () => {
    expect(pairingAvailable(net({ pairing_supported: false }))).toBe(false);
    expect(pairingAvailable(net({ pairing_supported: true }))).toBe(true);
    expect(pairingAvailable(net({ pairing_supported: null }))).toBe(true);
  });

  it('the plain-TCP port is 5555 or the one the user set; a pairing code\'s random TLS port is not', () => {
    expect(isPlainTcpPort('5555')).toBe(true);
    expect(isPlainTcpPort(5555)).toBe(true);
    expect(isPlainTcpPort('5566', '5566')).toBe(true);
    expect(isPlainTcpPort('37123')).toBe(false);
    expect(isPlainTcpPort('')).toBe(false);
    expect(isPlainTcpPort(undefined)).toBe(false);
  });

  it('the old "this is my own network" memory is wiped when the store loads', async () => {
    window.localStorage.setItem('opendex.trustedNetworks', '["fp-home"]');
    vi.resetModules();
    await import('../src/devices/wifiSafety/wifiSafetyStore.js');
    expect(window.localStorage.getItem('opendex.trustedNetworks')).toBeNull();
  });
});

describe('store — the decision', () => {
  it('every network shows the dialog, a safe one too, and again the next time — nothing is remembered', async () => {
    for (let round = 0; round < 2; round += 1) {
      const decision = useWifiSafetyStore.getState().decide();
      await dialogOpen();
      expect(useWifiSafetyStore.getState().dialog.assessment.level).toBe('safe');
      act(() => useWifiSafetyStore.getState().answer('continue'));
      await expect(decision).resolves.toBe('continue');
    }
    expect(window.localStorage.getItem('opendex.trustedNetworks')).toBeNull();
  });

  it('a network that cannot be read is an honest caution, never "safe": the user is asked', async () => {
    api.get.mockRejectedValue(new Error('offline'));
    const decision = useWifiSafetyStore.getState().decide();
    await dialogOpen();
    expect(useWifiSafetyStore.getState().dialog.assessment.reasons).toEqual(['unmeasured']);
    act(() => useWifiSafetyStore.getState().answer('cancel'));
    await expect(decision).resolves.toBe('cancel');
  });

  it('the answer reaches the caller', async () => {
    answerWith(CAUTION);
    const first = useWifiSafetyStore.getState().decide();
    await dialogOpen();
    act(() => useWifiSafetyStore.getState().answer('pair'));
    await expect(first).resolves.toBe('pair');

    const second = useWifiSafetyStore.getState().decide();
    await dialogOpen();
    act(() => useWifiSafetyStore.getState().answer('continue'));
    await expect(second).resolves.toBe('continue');
  });

  it('a second press while one dialog is open joins it: one dialog, one answer', async () => {
    answerWith(CAUTION);
    const a = useWifiSafetyStore.getState().decide();
    await dialogOpen();
    const b = useWifiSafetyStore.getState().decide();
    act(() => useWifiSafetyStore.getState().answer('cancel'));
    await expect(Promise.all([a, b])).resolves.toEqual(['cancel', 'cancel']);
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it('the look is cached for a while, so a warmed-up check costs no wait at the click', async () => {
    vi.useFakeTimers();
    try {
      const ask = async () => {
        const decision = useWifiSafetyStore.getState().decide();
        await vi.advanceTimersByTimeAsync(0);
        expect(useWifiSafetyStore.getState().dialog).not.toBeNull();
        act(() => useWifiSafetyStore.getState().answer('cancel'));
        await decision;
      };
      useWifiSafetyStore.getState().warm();
      await vi.advanceTimersByTimeAsync(0);
      await ask();
      expect(api.get).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(CACHE_MS + 1);
      await ask();
      expect(api.get).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('dialog — the three ways out', () => {
  const open = async (assessment) => {
    answerWith(assessment);
    render(<WifiSafetyDialog />);
    const decision = useWifiSafetyStore.getState().decide();
    await screen.findByRole('dialog');
    return { decision };   // in an object: a bare Promise would be awaited (= the user's answer) by the caller's `await`
  };

  it('says what is wrong and what was seen; the safe way (pairing code) is first and focused', async () => {
    const { decision } = await open(DANGER);
    expect(screen.getByRole('heading', { name: 'Bu ağ ortak görünüyor' })).toBeInTheDocument();
    expect(screen.getByText(/şifre ya da eşleştirme kodu istemez/)).toBeInTheDocument();
    expect(screen.getByText(/Ağdaki başka cihazlar: 31/)).toBeInTheDocument();
    const pair = screen.getByRole('button', { name: /Eşleştirme koduyla bağlan/ });
    expect(pair).toHaveFocus();
    fireEvent.click(pair);
    await expect(decision).resolves.toBe('pair');
  });

  it('on a safe network the SAME dialog is calm: green title, "continue with 5555" first and focused, pairing code second', async () => {
    const { decision } = await open(SAFE);
    expect(screen.getByRole('heading', { name: 'Bu ağ yalnız sizin görünüyor' })).toBeInTheDocument();
    expect(screen.getByText(/şifre ya da eşleştirme kodu istemez/)).toBeInTheDocument();     // the same main fact as on every other network
    expect(screen.getByText('Bilmeniz gereken')).toBeInTheDocument();
    const proceed = screen.getByRole('button', { name: /5555 ile devam et/ });
    expect(proceed).toHaveFocus();
    expect(screen.getByRole('button', { name: /Eşleştirme koduyla bağlan/ })).toBeEnabled();
    expect(screen.queryByLabelText(/riski anlıyorum/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/bir daha sorma/)).not.toBeInTheDocument();                 // no "don't ask again", on any network
    fireEvent.click(proceed);
    await expect(decision).resolves.toBe('continue');
  });

  it('on a danger network "continue anyway" needs a deliberate acknowledgement', async () => {
    const { decision } = await open(DANGER);
    const proceed = screen.getByRole('button', { name: /Yine de 5555 ile devam et/ });
    expect(proceed).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/riski anlıyorum/));
    expect(proceed).toBeEnabled();
    fireEvent.click(proceed);
    await expect(decision).resolves.toBe('continue');
  });

  it('on a caution network "continue anyway" needs no acknowledgement and offers no "don\'t ask again"', async () => {
    const { decision } = await open(CAUTION);
    expect(screen.getByRole('heading', { name: 'Bu ağda başka cihazlar olabilir' })).toBeInTheDocument();
    const proceed = screen.getByRole('button', { name: /Yine de 5555 ile devam et/ });
    expect(proceed).toBeEnabled();                                      // no acknowledgement needed below "danger"
    expect(screen.queryByLabelText(/bir daha sorma/)).not.toBeInTheDocument();
    fireEvent.click(proceed);
    await expect(decision).resolves.toBe('continue');
  });

  it('a phone older than Android 11 has no pairing code: the button says why and the safe exit is focused', async () => {
    const { decision } = await open(net({ pairing_supported: false }));
    const pair = screen.getByRole('button', { name: /Eşleştirme koduyla bağlan/ });
    expect(pair).toBeDisabled();
    expect(pair).toHaveTextContent(/Android 11'den eski/);
    expect(screen.getByRole('button', { name: /Vazgeç, USB'de kal/ })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: /Vazgeç, USB'de kal/ }));
    await expect(decision).resolves.toBe('cancel');
  });

  it('Esc and a click outside cancel — the safe default', async () => {
    const { decision } = await open(CAUTION);
    fireEvent.keyDown(window, { key: 'Escape' });
    await expect(decision).resolves.toBe('cancel');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('a network that could not be read says so instead of pretending', async () => {
    const { decision } = await open(net({ host: 'unknown', ssid: null, others: null, reasons: ['unmeasured'], fingerprint: null }));
    expect(screen.getByRole('heading', { name: 'Bu ağı inceleyemedik' })).toBeInTheDocument();
    expect(screen.getByText(/Başka cihaz olup olmadığı ölçülemedi/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/bir daha sorma/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Vazgeç/ }));
    await decision;
  });

  it('fits inside compact windows (flyout) and scrolls instead of clipping at the top', async () => {
    const { decision } = await open(DANGER);
    const card = screen.getByRole('dialog');
    const overlay = card.parentElement;
    expect(overlay.className).toContain('overflow-y-auto');
    expect(overlay.className).toContain('items-start');
    expect(overlay.className).not.toContain('items-center');
    expect(card.className).toContain('max-h-full');
    expect(card.firstElementChild.className).toContain('overflow-y-auto');
    fireEvent.click(screen.getByRole('button', { name: /Vazgeç/ }));
    await decision;
  });
});

describe('the device hub switch to Wi-Fi', () => {
  const USB = { serial: 'R5CT123', state: 'device', model: 'Pixel_8', transport: 'usb', android_id: 'A1' };
  const switchToWifi = () => {
    act(() => applyDeviceState({
      devices: [{ ...USB, is_active: true }], active_serial: USB.serial, active_android_id: 'A1', session: 'ready',
      auto_connect_paused: false, switching: false, seq: 9000 + Math.floor(Math.random() * 1000),
    }));
    const active = groupDevices({
      devices: useSystemStore.getState().devices, known: [], session: { phase: 'ready' }, fallbackName: 'Android',
    }).active;
    return useDeviceHubStore.getState().switchLink(active, 'wifi');
  };

  beforeEach(() => {
    api.post.mockResolvedValue({ ok: true });
    useSystemStore.setState({ toasts: [] });
  });

  it('on a safe network the dialog opens too; "continue" runs `adb tcpip` as before', async () => {
    answerWith(SAFE);
    const pending = switchToWifi();
    await waitFor(() => expect(useWifiSafetyStore.getState().dialog?.assessment.level).toBe('safe'));
    act(() => useWifiSafetyStore.getState().answer('continue'));
    await act(async () => { await pending; });
    expect(api.post).toHaveBeenCalledWith('/api/device/tcpip?port=5555');
  });

  it('a network continued on before is asked about again (every time, whatever the network)', async () => {
    answerWith(SAFE);
    for (let round = 0; round < 2; round += 1) {
      api.post.mockClear();
      const pending = switchToWifi();
      await waitFor(() => expect(useWifiSafetyStore.getState().dialog).not.toBeNull());
      act(() => useWifiSafetyStore.getState().answer('continue'));
      await act(async () => { await pending; });
      expect(api.post).toHaveBeenCalledWith('/api/device/tcpip?port=5555');
    }
  });

  it('choosing the pairing code sends NOTHING to the phone and opens the pairing-code method', async () => {
    answerWith(DANGER);
    let result;
    const pending = (async () => { result = await switchToWifi(); })();
    await dialogOpen();
    expect(useDeviceHubStore.getState().busy).toBeNull();               // the look is over: the row is not "busy" behind the dialog
    act(() => useWifiSafetyStore.getState().answer('pair'));
    await act(async () => { await pending; });
    expect(result).toBe(false);
    expect(api.post).not.toHaveBeenCalled();
    expect(useDeviceHubStore.getState().dialog.open).toBe(true);
    expect(useDeviceHubStore.getState().pairingTab.id).toBe('code');
  });

  it('cancelling leaves the session on USB: nothing is sent, nothing is opened', async () => {
    answerWith(CAUTION);
    let result;
    const pending = (async () => { result = await switchToWifi(); })();
    await dialogOpen();
    act(() => useWifiSafetyStore.getState().answer('cancel'));
    await act(async () => { await pending; });
    expect(result).toBe(false);
    expect(api.post).not.toHaveBeenCalled();
    expect(useDeviceHubStore.getState().dialog.open).toBe(false);
  });

  it('"continue anyway" runs the switch exactly as before', async () => {
    answerWith(CAUTION);
    const pending = switchToWifi();
    await dialogOpen();
    act(() => useWifiSafetyStore.getState().answer('continue'));
    await act(async () => { await pending; });
    expect(api.post).toHaveBeenCalledWith('/api/device/tcpip?port=5555');
  });
});

describe('connecting to a phone again', () => {
  const groupOf = ({ devices = [], known = [] }) => groupDevices({ devices, known, session: { phase: 'ready' }, fallbackName: 'Android' }).all[0];
  const KNOWN = (over = {}) => ({
    android_id: 'K1', model: 'Pixel_8', last_transport: 'wireless', last_known_ip: '10.0.0.5', last_known_port: 5555,
    wireless_debugging_paired: false, last_seen_at: 1, ...over,
  });
  const WIFI = (serial) => ({ serial, state: 'device', model: 'Pixel_8', transport: 'wireless', android_id: 'K1', is_active: false });

  beforeEach(() => {
    api.post.mockResolvedValue({ ok: true });
    api.get.mockImplementation((path) => Promise.resolve(path === '/api/pairing/network-assessment' ? CAUTION : []));
    useSystemStore.setState({ toasts: [] });
  });

  it('a saved 5555 phone (never paired with a code) asks first; "continue" reconnects, "cancel" sends nothing', async () => {
    const group = groupOf({ known: [KNOWN()] });
    const pending = useDeviceHubStore.getState().connect(group);
    await dialogOpen();
    expect(api.post).not.toHaveBeenCalled();
    act(() => useWifiSafetyStore.getState().answer('continue'));
    await act(async () => { await pending; });
    expect(api.post).toHaveBeenCalledWith('/api/devices/known/K1/connect');

    api.post.mockClear();
    const again = useDeviceHubStore.getState().connect(group);
    await dialogOpen();
    act(() => useWifiSafetyStore.getState().answer('cancel'));
    await act(async () => { await again; });
    expect(api.post).not.toHaveBeenCalled();
  });

  it('a saved phone paired with a code (TLS, no password-less port) reconnects without the question', async () => {
    await act(async () => { await useDeviceHubStore.getState().connect(groupOf({ known: [KNOWN({ wireless_debugging_paired: true })] })); });
    expect(useWifiSafetyStore.getState().dialog).toBeNull();
    expect(api.post).toHaveBeenCalledWith('/api/devices/known/K1/connect');
  });

  it('an open ip:5555 link asks; a link on a random (pairing-code) port and a USB link do not', async () => {
    const plain = groupOf({ devices: [WIFI('10.0.0.5:5555')], known: [KNOWN()] });
    const pending = useDeviceHubStore.getState().connect(plain);
    await dialogOpen();
    act(() => useWifiSafetyStore.getState().answer('pair'));
    await act(async () => { await pending; });
    expect(api.post).not.toHaveBeenCalled();
    expect(useDeviceHubStore.getState().pairingTab.id).toBe('code');

    resetWifiSafety();
    await act(async () => { await useDeviceHubStore.getState().connect(groupOf({ devices: [WIFI('10.0.0.5:37123')] })); });
    expect(api.post).toHaveBeenCalledWith('/api/device/bind', { serial: '10.0.0.5:37123' });

    api.post.mockClear();
    const usb = { serial: 'R5CT123', state: 'device', model: 'Pixel_8', transport: 'usb', android_id: 'U1', is_active: false };
    await act(async () => { await useDeviceHubStore.getState().connect(groupOf({ devices: [usb] })); });
    expect(useWifiSafetyStore.getState().dialog).toBeNull();
    expect(api.post).toHaveBeenCalledWith('/api/device/bind', { serial: 'R5CT123' });
  });
});

describe('disconnecting', () => {
  it('says when the password-less port was closed with the session', async () => {
    api.post.mockResolvedValue({ ok: true, tcpip_closed: true });
    useSystemStore.setState({ toasts: [] });
    await act(async () => { await useDeviceHubStore.getState().disconnect({ key: 'id:A1', name: 'Pixel' }); });
    const messages = useSystemStore.getState().toasts.map((x) => x.message).join(' | ');
    expect(messages).toMatch(/5555 kapısı da kapatıldı/);
  });

  it('says nothing about the port when it stayed as it was', async () => {
    api.post.mockResolvedValue({ ok: true, tcpip_closed: false });
    useSystemStore.setState({ toasts: [] });
    await act(async () => { await useDeviceHubStore.getState().disconnect({ key: 'id:A1', name: 'Pixel' }); });
    expect(useSystemStore.getState().toasts.map((x) => x.message).join(' | ')).not.toMatch(/5555/);
  });
});

afterEach(() => resetWifiSafety());
