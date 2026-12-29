// The backend behind the windows ends: the page said "connected" for as long as it stayed open (2026-12-28).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({
  api: { get: vi.fn(async () => { throw new Error('nobody'); }), post: vi.fn(), put: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));

import { api } from '../src/lib/api.js';
import HelperNote from '../src/devices/HelperNote.jsx';
import { whatToDo } from '../src/devices/linkTrouble.js';
import { useWindowStore } from '../src/window/windowStore.js';
import { connectEventStream, disconnectEventStream, handleEvent } from '../src/events/eventStream.js';
import { useSystemStore } from '../src/state/systemStore.js';
import Toasts from '../src/ui/Toasts.jsx';

const sockets = [];
class FakeSocket {
  constructor() { sockets.push(this); }
  close() {}
}
const last = () => sockets[sockets.length - 1];
const wait = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  useSystemStore.setState({ connectionState: 'connected', backendDown: null, linkWeak: false, toasts: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('says so after a moment, says when it takes long, and stops when it is back', async () => {
  render(<Toasts />);
  connectEventStream();
  await act(async () => last().onclose());
  await wait(5000);
  expect(useSystemStore.getState().backendDown).toBe(null);   // it has never been there: the boot page speaks

  await act(async () => last().onopen());
  await act(async () => last().onclose());
  await wait(1500);
  await act(async () => last().onopen());
  await wait(10000);
  expect(useSystemStore.getState().backendDown).toBe(null);   // a blip

  await act(async () => last().onclose());
  await wait(3000);
  await act(async () => last().onclose());                    // an attempt that failed does not begin the wait anew
  await wait(1500);
  expect(useSystemStore.getState().connectionState).toBe('reconnecting');
  expect(screen.getByText('Yeniden başlatılıyor…')).toBeTruthy();
  expect(screen.queryByText('Bağlantı koptu')).toBe(null);    // one message, not two
  await wait(60000);
  expect(screen.getByText('Yeniden açılamıyor. Denemeye devam ediyor.')).toBeTruthy();

  await act(async () => last().onopen());
  expect(useSystemStore.getState().backendDown).toBe(null);
  disconnectEventStream();
});

it('a phone that stays away is waited for without a wheel', async () => {
  useSystemStore.setState({ connectionState: 'reconnecting', devices: [{ serial: 'R5CT', is_active: true, state: 'offline' }] });
  render(<Toasts />);
  expect(screen.getByText(/pencereleriniz korunuyor/)).toBeTruthy();
  await wait(30500);
  fireEvent.click(screen.getByText('Kabloyu kontrol et. Pencerelerin yerinde bekliyor.'));
  expect(api.post).toHaveBeenCalledWith('/api/device/repair', {});
});

it('what to do goes by the way the phone came', () => {
  const lost = (serial) => [{ serial, is_active: true, state: 'offline' }];
  expect(whatToDo(lost('127.0.0.1:28140'))).toBe('link.open_app');
  expect(whatToDo(lost('192.168.1.5:5555'))).toBe('link.same_wifi');
  expect(whatToDo([...lost('R5CT'), { serial: 'R5CT', state: 'unauthorized' }])).toBe('link.allow_on_phone');
  expect(whatToDo([])).toBe('link.waits');
});

it('"it is back" is said when the windows are', async () => {
  const win = { id: 'w1', package: 'com.a', frozen: false, freezeReason: null };
  useWindowStore.setState({ windows: [win], syncWindowsWithBackend: vi.fn() });
  render(<Toasts />);
  const back = () => useSystemStore.getState().toasts.some((toast) => toast.message.includes('yeniden bağlandı'));
  await act(async () => handleEvent({ type: 'device_lost', payload: { reason: 'transport' } }));
  await act(async () => handleEvent({ type: 'device_reconnected', payload: { android_id: 'a' } }));
  expect(screen.getByText('1 pencere hazırlanıyor')).toBeTruthy();
  expect(back()).toBe(false);
  await act(async () => handleEvent({ type: 'window_unfrozen', payload: { window_id: 'w1' } }));
  expect(back()).toBe(true);
});

it('the missing helper is said where it is missed, with a button once it stays away', async () => {
  const say = (helper) => act(async () => useSystemStore.setState({ deviceSession: { phase: 'ready', helper } }));
  render(<HelperNote />);
  await say('ok');
  expect(screen.queryByTestId('helper-note')).toBe(null);
  await say('repairing');
  expect(screen.queryByRole('button')).toBe(null);
  await say('down');
  api.post.mockClear();
  fireEvent.click(screen.getByRole('button', { name: 'Onar' }));
  expect(api.post).toHaveBeenCalledWith('/api/device/repair', {});
  await wait(20500);
  expect(screen.getByText(/bir kez kabloyla/)).toBeTruthy();
  await say('ok');
  expect(screen.queryByTestId('helper-note')).toBe(null);
});
