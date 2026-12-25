// Pairing the phone app by QR code: the picture renews itself, the four digits are compared, and nothing stays open afterwards.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const post = vi.fn();
vi.mock('../src/lib/api.js', async (importOriginal) => ({ ...(await importOriginal()), api: { post: (...a) => post(...a) } }));
const invokeShell = vi.fn().mockResolvedValue(true);
vi.mock('../src/lib/tauriShell.js', async (importOriginal) => ({ ...(await importOriginal()), invokeShell: (...a) => invokeShell(...a) }));
const toDataURL = vi.fn();
vi.mock('qrcode', () => ({ default: { toDataURL: (...a) => toDataURL(...a) } }));

import { ApiError } from '../src/lib/api.js';
import PhonePairQr from '../src/devices/PhonePairQr.jsx';
import { useCompanionStore } from '../src/devices/companionStore.js';

const QR = '/api/companion/qr';
const ANSWER = '/api/companion/qr/answer';
const asked = () => post.mock.calls.filter(([url]) => url === QR).length;
const answers = () => post.mock.calls.filter(([url]) => url === ANSWER).map(([, body]) => body.accept);
const pass = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const waiting = (pairing) => act(async () => { useCompanionStore.setState({ status: { pairing } }); });
const press = (name) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const open = async () => {
  const onClose = vi.fn();
  const view = render(<PhonePairQr onClose={onClose} />);
  await pass(0);
  return { onClose, ...view };
};

beforeEach(() => {
  vi.useFakeTimers();
  post.mockReset().mockImplementation(async (url) => (url === QR ? { url: 'opendex://pair?d=x', seconds: 120 } : null));
  toDataURL.mockReset().mockImplementation(async (text) => `data:${text}`);
  useCompanionStore.setState(useCompanionStore.getInitialState(), true);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('shows the code, renews it before it ends and gives up after five minutes', async () => {
  await open();
  expect(invokeShell).toHaveBeenCalledWith('ensure_remote');
  expect(screen.getByRole('img').getAttribute('src')).toBe('data:opendex://pair?d=x');
  await pass(110_000);
  expect(asked()).toBe(2);
  await pass(110_000);
  expect(asked()).toBe(3);
  await pass(110_000);
  expect(asked()).toBe(3);
  expect(screen.queryByRole('img')).toBeNull();
  await press('Yeni kod');
  expect(asked()).toBe(4);
  expect(screen.getByRole('img')).toBeTruthy();
});

it('the user compares the digits and agrees', async () => {
  const { onClose } = await open();
  await waiting({ code: '0482', model: 'POCO X7' });
  expect(document.body.textContent).toContain('0482');
  expect(screen.queryByRole('img')).toBeNull();
  await pass(110_000);
  expect(asked()).toBe(1);               // a new code would turn the waiting phone away
  await press('Onayla');
  expect(answers()).toEqual([true]);
  expect(onClose).toHaveBeenCalled();
});

it('a refused phone or one that left needs a new code', async () => {
  await open();
  await waiting({ code: '0482', model: 'POCO X7' });
  await press('Reddet');
  await waiting(null);
  expect(answers()).toEqual([false]);
  expect(document.body.textContent).toContain('süresi doldu');
});

it('the code ends with its picture', async () => {
  const { unmount } = await open();
  unmount();
  expect(answers()).toEqual([false]);
});

it('says why there is no code', async () => {
  post.mockRejectedValue(new ApiError(409, 'x', { code: 'no_network' }));
  await open();
  expect(document.body.textContent).toContain('ağa bağlı değil');
});
