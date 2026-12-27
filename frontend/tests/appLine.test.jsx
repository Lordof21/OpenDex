// The encrypted line of the phone app: which way a link takes, what "Wi-Fi" means once the app is paired, and the connect window.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,stub') } }));

import { api } from '../src/lib/api.js';
import { useSystemStore } from '../src/state/systemStore.js';
import { useCompanionStore } from '../src/devices/companionStore.js';
import { resetDeviceHubStore, useDeviceHubStore } from '../src/devices/deviceHubStore.js';
import { deviceMenu, groupDevices, linkOf, savedWay, wayOf, wifiWays } from '../src/devices/deviceModel.js';
import { SavedWayChip, WayList } from '../src/devices/DeviceParts.jsx';
import { statusLine } from '../src/devices/deviceText.js';
import { DeviceCenter } from '../src/taskbar/DeviceCenter.jsx';
import { useWifiSafetyStore } from '../src/devices/wifiSafety/wifiSafetyStore.js';
import { AppMethod } from '../src/wireless/QrPairing.jsx';

const phone = (serial, more = {}) => ({ serial, state: 'device', model: 'Phone', android_id: 'A1', transport: serial.includes(':') ? 'wireless' : 'usb', ...more });
const APP = '127.0.0.1:28130';
const status = (more = {}) => ({ supported: true, phones: [{ phone: '1'.repeat(16), name: 'Phone', model: 'M', android_id: 'A1', connected: false, ...more }] });
const active = (devices, serial) => groupDevices({
  devices: devices.map((d) => ({ ...d, is_active: d.serial === serial })), session: { phase: 'ready' },
}).active;
const hub = () => useDeviceHubStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  resetDeviceHubStore();
  api.get.mockResolvedValue([]);
  api.post.mockResolvedValue({ ok: true });
  useWifiSafetyStore.setState({ decide: vi.fn().mockResolvedValue('continue') });
  useCompanionStore.setState({ status: status() });
  useSystemStore.setState({ toasts: [], devices: [] });
});
afterEach(cleanup);

describe('the ways over Wi-Fi', () => {
  it.each([[APP, 'app'], ['192.168.1.5:5555', 'plain'], ['192.168.1.5:41234', 'paired'], ['R5CT', null]])('%s', (serial, way) => {
    expect(wayOf(linkOf(phone(serial)))).toBe(way);
  });

  it('offers the app only on a phone that is paired with it, and 5555 only with a cable', () => {
    const wifi = active([phone('192.168.1.5:41234')], '192.168.1.5:41234');
    expect(wifiWays(wifi, status(), '5555').map((w) => [w.way, w.active, w.available])).toEqual([
      ['app', false, true], ['paired', true, true], ['plain', false, false]]);
    expect(wifiWays(wifi, { supported: true, phones: [] }, '5555').map((w) => w.way)).toEqual(['paired', 'plain']);
  });
});

describe('switching', () => {
  it('cable to Wi-Fi takes the encrypted line and never asks about 5555', async () => {
    await hub().switchLink(active([phone('R5CT')], 'R5CT'), 'wifi');
    expect(api.post).toHaveBeenCalledWith('/api/device/app-line', { android_id: 'A1' });
    expect(useWifiSafetyStore.getState().decide).not.toHaveBeenCalled();
  });

  it('an open 5555 link is not preferred to the encrypted one', async () => {
    await hub().switchLink(active([phone('R5CT'), phone('192.168.1.5:5555')], 'R5CT'), 'wifi');
    expect(api.post.mock.calls.map(([path]) => path)).toEqual(['/api/device/app-line']);
  });

  it('back to the cable', async () => {
    await hub().switchLink(active([phone(APP), phone('R5CT')], APP), 'usb');
    expect(api.post).toHaveBeenCalledWith('/api/device/bind', { serial: 'R5CT' });
  });

  it('to Android\'s pairing: its link when there is one, otherwise the window for the code', async () => {
    await hub().switchWay(active([phone(APP), phone('192.168.1.5:41234')], APP), 'paired');
    expect(api.post).toHaveBeenCalledWith('/api/device/bind', { serial: '192.168.1.5:41234' });
    await hub().switchWay(active([phone(APP)], APP), 'paired');
    expect(hub().pairingTab.id).toBe('code');
  });

  it('5555 still asks first', async () => {
    useWifiSafetyStore.setState({ decide: vi.fn().mockResolvedValue('cancel') });
    await hub().switchWay(active([phone(APP), phone('192.168.1.5:5555')], APP), 'plain');
    expect(useWifiSafetyStore.getState().decide).toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('a failure says what to do', async () => {
    api.post.mockRejectedValue({ code: 'open_app', detail: 'x' });
    await hub().switchLink(active([phone('R5CT')], 'R5CT'), 'wifi');
    expect(hub().notes['id:A1']).toEqual({ tone: 'error', text: 'Telefonda OpenDeX uygulamasını aç.' });
  });
});

describe('a saved phone', () => {
  const record = (more) => ({ android_id: 'A1', model: 'Phone', last_transport: 'wireless', last_known_ip: '192.168.1.5', last_known_port: 5555, ...more });
  const saved = (more) => groupDevices({ known: [record(more)] }).saved[0];

  it.each([[{ app_paired: true }, 'app'], [{ app_paired: true, last_transport: 'usb' }, 'app'], [{}, 'plain'],
    [{ wireless_debugging_paired: true }, 'paired'], [{ last_transport: 'usb' }, null]])('%j goes back by %s', (more, way) => {
    expect(savedWay(saved(more))).toBe(way);
  });

  it('takes the encrypted line of its app and does not ask about 5555', async () => {
    await hub().connect(saved({ app_paired: true }));
    expect(api.post.mock.calls).toEqual([['/api/device/app-line', { android_id: 'A1' }]]);
    expect(useWifiSafetyStore.getState().decide).not.toHaveBeenCalled();
  });

  it('has 5555 in the menu, with its question', async () => {
    const group = saved({ app_paired: true });
    expect(deviceMenu(group).map((item) => item.id)).toContain('connect-plain');
    expect(deviceMenu(saved()).map((item) => item.id)).not.toContain('connect-plain');
    await hub().connect(group, { byAddress: true });
    expect(useWifiSafetyStore.getState().decide).toHaveBeenCalled();
    expect(api.post).toHaveBeenCalledWith('/api/devices/known/A1/connect');
  });

  it('says which way it is', () => {
    render(<SavedWayChip group={saved({ app_paired: true })} />);
    expect(screen.getByText('Uygulama').title).toBe('Uçtan uca şifreli');
    expect(statusLine(saved({ app_paired: true })).text).toContain('Şifreli');
    expect(statusLine(saved()).text).toContain('Şifresiz');
  });
});

describe('what is on the screen', () => {
  it('the list names the way in use and changes it with one press', () => {
    const onPick = vi.fn();
    render(<WayList ways={wifiWays(active([phone(APP), phone('R5CT')], APP), status(), '5555')} onPick={onPick} />);
    const rows = screen.getAllByRole('radio');
    expect(rows.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    fireEvent.click(rows[0]);
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(rows[2]);
    expect(onPick).toHaveBeenCalledWith('plain');
  });

  it('the connect window shows the code at once, and a phone that is ready with one button', async () => {
    api.post.mockImplementation((path) => Promise.resolve(path === '/api/companion/qr' ? { url: 'opendex://pair?d=x', seconds: 120 } : {}));
    useCompanionStore.setState({ status: { supported: true, phones: [] } });
    render(<AppMethod />);
    expect(await screen.findByAltText('Eşleme için QR kodu')).toBeTruthy();
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    act(() => useCompanionStore.setState({ status: status() }));
    expect(screen.getByText('Telefonda OpenDeX uygulamasını aç.')).toBeTruthy();
    act(() => useCompanionStore.setState({ status: status({ connected: true }) }));
    fireEvent.click(screen.getByRole('button', { name: 'Bağlan' }));
    expect(api.post).toHaveBeenCalledWith('/api/device/app-line', { android_id: 'A1' });
  });

  it('the four digits are typed in place', async () => {
    api.post.mockImplementation((path) => Promise.resolve(path === '/api/companion/qr' ? { url: 'opendex://pair?d=x', seconds: 120 } : { tries: null }));
    useCompanionStore.setState({ status: { supported: true, phones: [], pairing: { phone: '2'.repeat(16), model: 'Phone' } } });
    render(<AppMethod />);
    fireEvent.change(screen.getByLabelText('Telefondaki sayı'), { target: { value: '0427' } });
    fireEvent.click(screen.getByRole('button', { name: 'Onayla' }));
    expect(await screen.findByText('Telefon eklendi')).toBeTruthy();
    expect(await screen.findByText('Bağlı')).toBeTruthy();
    expect(api.post).toHaveBeenCalledWith('/api/companion/connect', { phone: '2'.repeat(16) });
    expect(api.post).toHaveBeenCalledWith('/api/companion/qr/answer', { accept: true, number: '0427' });
  });

  it('a connected phone is asked before there is a code', async () => {
    api.post.mockResolvedValue({ url: 'opendex://pair?d=x', seconds: 120 });
    useSystemStore.setState({ devices: [{ ...phone(APP), is_active: true }] });
    render(<AppMethod />);
    expect(screen.getByText('Bağlısın. Yeniden bağlanmak ister misin?')).toBeTruthy();
    expect(screen.queryByAltText('Eşleme için QR kodu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Yeniden bağlan' }));
    expect(await screen.findByAltText('Eşleme için QR kodu')).toBeTruthy();
    act(() => useCompanionStore.setState({ status: { ...status(), pairing: { model: 'Phone', known: true } } }));
    expect(screen.getByText('Bu telefon zaten ekli. Yeniden bağlamak ister misin?')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Telefondaki sayı'), { target: { value: '0427' } });
    fireEvent.click(screen.getByRole('button', { name: 'Onayla' }));
    expect(await screen.findByText('Yeniden bağlandı')).toBeTruthy();
  });

  it.each([
    ['needs_cable', 'Kabloyu bir kez tak'], ['allow_on_phone', 'Telefonda izin verilmedi'], ['open_app', 'Telefonda OpenDeX uygulamasını aç.'],
  ])('an added phone that cannot come yet says the one thing to do: %s', async (code, words) => {
    api.post.mockImplementation((path) => (path === '/api/companion/connect' ? Promise.reject(Object.assign(new Error('x'), { code })) : Promise.resolve({ url: 'opendex://pair?d=x', seconds: 120 })));
    const [phone] = status().phones;
    useCompanionStore.setState({ status: { supported: true, phones: [{ ...phone, android_id: '', connected: true }] } });
    render(<AppMethod />);
    fireEvent.click(screen.getByRole('button', { name: 'Bağlan' }));
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByAltText('Eşleme için QR kodu')).toBeNull();
    api.post.mockResolvedValue({});
    fireEvent.click(screen.getByRole('button', { name: 'Yeniden dene' }));
    expect(await screen.findByText('Bağlı')).toBeTruthy();
  });

  it('an old pairing without a phone does not stand beside the real one', () => {
    api.post.mockResolvedValue({ url: 'opendex://pair?d=x', seconds: 120 });
    const [phone] = status().phones;
    useCompanionStore.setState({ status: { supported: true, phones: [{ ...phone, phone: '2'.repeat(16), android_id: '' }, phone] } });
    render(<AppMethod />);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });
});

describe('a phone that only controls this PC', () => {
  const open = async (more) => {
    useCompanionStore.setState({ status: status({ connected: true, control: true, ...more }) });
    await act(async () => { render(<DeviceCenter />); });
  };

  it('"not connected" says that the remote is still on, and ends it', async () => {
    await open();
    expect(screen.getByText('Telefon kumandası açık')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Kes' })); });
    expect(api.post).toHaveBeenCalledWith('/api/companion/cut', { phone: '1'.repeat(16) });
  });

  it.each([[{ connected: false }], [{ control: false }]])('nothing is said of one that cannot: %o', async (more) => {
    await open(more);
    expect(screen.queryByText('Telefon kumandası açık')).toBeNull();
  });
});
