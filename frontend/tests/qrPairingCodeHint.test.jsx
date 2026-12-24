// The QR code never dies in silence: it renews itself while it is looked at, says so when the phone has read it, and offers the
// way that needs no discovery when it does not work. The timers are read through a setTimeout spy (real timers let the request
// chain settle), so nothing here waits for them.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));

vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,stub') },
}));

import { api } from '../src/lib/api.js';
import { applyPairingState, usePairingStore } from '../src/wireless/pairingStore.js';
import { resetDeviceHubStore, useDeviceHubStore } from '../src/devices/deviceHubStore.js';
import PairingMethods, { CableMethod } from '../src/wireless/QrPairing.jsx';

const event = (state, reason) => act(() => applyPairingState({ state, service_name: 'opendex-test', reason }));
const qrRequests = () => api.post.mock.calls.filter(([path]) => path === '/api/pairing/qr').length;

describe('pairing methods', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetDeviceHubStore();
    usePairingStore.setState({ service: null, state: null, reason: null });
    api.post.mockImplementation((path) => {
      if (path === '/api/pairing/qr') {
        return Promise.resolve({ service_name: 'opendex-test', password: 'pw', text: 'WIFI:T:ADB;S:opendex-test;P:pw;;', expires_in_s: 300 });
      }
      return Promise.resolve({});
    });
    api.get.mockResolvedValue({ ip: null });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const openQr = async () => {
    useDeviceHubStore.getState().openConnectDialog('add', 'qr');
    const spy = vi.spyOn(window, 'setTimeout');
    render(<PairingMethods />);
    await waitFor(() => expect(screen.getByAltText('OpenDeX Wireless Pairing QR')).toBeTruthy(), { timeout: 10_000 });
    await waitFor(() => expect(spy.mock.calls.some(([, delay]) => delay === 45000)).toBe(true), { timeout: 10_000 });
    return { timer: (ms) => spy.mock.calls.filter(([, delay]) => delay === ms).at(-1)?.[0], armed: (ms) => spy.mock.calls.filter(([, delay]) => delay === ms).length };
  };

  it('starts with the cable, and asks for no code nobody is looking at', async () => {
    render(<PairingMethods />);
    expect(screen.getByRole('button', { name: /Kabloyla başla/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/7 kez dokun/)).toBeTruthy();
    expect(qrRequests()).toBe(0);
  });

  it('suggests the 6-digit code after 45 s without a scan', async () => {
    const { timer } = await openQr();
    expect(screen.queryByText(/6 haneli kodu dene/)).toBeNull();
    await act(async () => { timer(45000)(); });
    expect(screen.getByText(/6 haneli kodu dene/)).toBeTruthy();
  }, 30_000);

  it('asks for a new code before this one stops being listened for', async () => {
    const { timer } = await openQr();
    await act(async () => { timer(290_000)(); });
    expect(qrRequests()).toBe(2);
  }, 30_000);

  it('once the phone has read it: says so, and never renews under the pairing', async () => {
    const cleared = vi.spyOn(window, 'clearTimeout');
    const { armed } = await openQr();
    const before = armed(290_000);
    event('scanned');
    expect(screen.getByRole('status').textContent).toContain('Telefon kodu okudu');
    expect(cleared).toHaveBeenCalled();
    expect(armed(290_000)).toBe(before);
    expect(qrRequests()).toBe(1);
  }, 30_000);

  it('an expired or failed code says so and offers both ways on', async () => {
    await openQr();
    event('expired');
    expect(screen.getByText('Bu kodun süresi doldu')).toBeTruthy();
    await act(async () => { screen.getByRole('button', { name: 'Yeni kod' }).click(); });
    expect(qrRequests()).toBe(2);
    event('failed', 'pair');
    await act(async () => { screen.getAllByRole('button', { name: '6 haneli kod' }).at(-1).click(); });
    expect(screen.getByRole('textbox', { name: /1\. hane/ })).toBeTruthy();
  }, 30_000);

  it('an event about an older code leaves this one alone', async () => {
    await openQr();
    act(() => applyPairingState({ state: 'expired', service_name: 'opendex-older' }));
    expect(screen.queryByText('Bu kodun süresi doldu')).toBeNull();
  }, 30_000);

  const enterCode = async (answer) => {
    useDeviceHubStore.getState().openConnectDialog('add', 'code');
    api.get.mockResolvedValue({ ip: '192.168.1.9' });
    api.post.mockResolvedValue(answer);
    render(<PairingMethods />);
    await act(async () => {});
    fireEvent.change(screen.getByRole('textbox', { name: 'Eşleme Portu' }), { target: { value: '37000' } });
    fireEvent.change(screen.getByRole('textbox', { name: /1\. hane/ }), { target: { value: '123456' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Eşle ve bağlan/ })); });
    expect(api.post).toHaveBeenCalledWith('/api/pairing/pair-code', { ip: '192.168.1.9', port: 37000, pairing_code: '123456' });
  };

  it('a pairing code is one step when the phone is found', async () => {
    await enterCode({ ok: true, status: 'connected' });
    expect(screen.queryByRole('textbox', { name: 'Bağlantı Portu' })).toBeNull();
  });

  it('the second number is asked for only when it is needed', async () => {
    await enterCode({ ok: true, status: 'needs_port' });
    expect(screen.getByRole('textbox', { name: 'Bağlantı Portu' })).toBeTruthy();
  });

  it.each([
    ['public_profile', { level: 'danger', host: 'router', reasons: ['public_profile'] }, /Ortak/],
    ['phone hotspot', { level: 'safe', host: 'phone', reasons: [] }, /hotspot'una bağlı/],
    ['private', { level: 'safe', host: 'router', reasons: ['shared_router'] }, null],
  ])('warns about the network only when it is true (%s)', async (_name, assessment, text) => {
    api.get.mockImplementation((path) => Promise.resolve(path.includes('network-assessment') ? assessment : { ip: null }));
    useDeviceHubStore.getState().openConnectDialog('add', 'ip');
    render(<PairingMethods />);
    await act(async () => {});
    const note = screen.queryByRole('note');
    if (text) expect(note.textContent).toMatch(text);
    else expect(note).toBeNull();
  });
});

describe('the cable, as the computer sees it', () => {
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it.each([
    ['unauthorized', /izin ver/],
    ['offline', /yanıt vermiyor/],
    ['ready', /Telefon göründü/],
    ['none', /Kablo bekleniyor/],
  ])('%s', (usb, text) => {
    render(<CableMethod usb={usb} />);
    expect(screen.getByRole('status').textContent).toMatch(text);
  });

  it('nothing on the cable for 20 s: the three things that can be wrong', async () => {
    vi.useFakeTimers();
    render(<CableMethod usb="none" />);
    expect(screen.queryByText(/yalnız şarj/)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_100); });
    expect(screen.getByRole('status').querySelectorAll('li')).toHaveLength(3);
  });
});
