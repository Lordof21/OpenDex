// Pairing the phone app by QR code: the picture renews itself, the four digits of the phone are typed, and nothing stays open afterwards.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const post = vi.fn();
const get = vi.fn();
vi.mock('../src/lib/api.js', async (importOriginal) => ({ ...(await importOriginal()), api: { post: (...a) => post(...a), get: (...a) => get(...a) } }));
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
  get.mockReset().mockRejectedValue(new Error('no answer'));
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

it('the user types the digits of the phone; a wrong number can be typed again', async () => {
  const { onClose } = await open();
  await waiting({ model: 'POCO X7' });
  expect(screen.queryByRole('img')).toBeNull();
  await pass(110_000);
  expect(asked()).toBe(1);               // a new code would turn the waiting phone away
  expect(screen.getByRole('button', { name: 'Onayla' }).disabled).toBe(true);
  const field = screen.getByLabelText('Telefondaki sayı');
  fireEvent.change(field, { target: { value: '04 83' } });
  expect(field.value).toBe('0483');
  post.mockResolvedValueOnce({ tries: 2 });
  await press('Onayla');
  expect(screen.getByRole('alert').textContent).toContain('2');
  expect(field.value).toBe('');
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: '0482' } });
  await press('Onayla');
  expect(post).toHaveBeenLastCalledWith(ANSWER, { accept: true, number: '0482' });
  expect(onClose).toHaveBeenCalled();
});

it('the last wrong number ends the code', async () => {
  await open();
  await waiting({ model: 'POCO X7' });
  fireEvent.change(screen.getByLabelText('Telefondaki sayı'), { target: { value: '0483' } });
  post.mockResolvedValueOnce({ tries: 0 });
  await press('Onayla');
  expect(document.body.textContent).toContain('süresi doldu');
});

it('a refused phone or one that left needs a new code', async () => {
  await open();
  await waiting({ model: 'POCO X7' });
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

it('asks for the number also when the news of the phone never came', async () => {
  get.mockResolvedValue({ pairing: { model: 'POCO X7' }, phones: [], state: null });
  await open();
  expect(screen.queryByRole('textbox')).toBeNull();
  await pass(2_000);
  expect(screen.getByRole('textbox')).toBeTruthy();
  expect(asked()).toBe(1);
});
