// The phone app in Settings: its state with one button, a switch per paired phone, starting with Windows, and removing it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const post = vi.fn();
const put = vi.fn();
const patch = vi.fn();
vi.mock('../src/lib/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: { get: vi.fn().mockResolvedValue({}), post: (...a) => post(...a), put: (...a) => put(...a), patch: (...a) => patch(...a) },
}));
const invokeShell = vi.fn();
vi.mock('../src/lib/tauriShell.js', async (importOriginal) => ({ ...(await importOriginal()), invokeShell: (...a) => invokeShell(...a) }));

import { ApiError } from '../src/lib/api.js';
import { useCompanionStore } from '../src/devices/companionStore.js';
import { handleEvent } from '../src/events/eventStream.js';
import PhoneAppGroup from '../src/settings/PhoneAppGroup.jsx';
import { useSystemStore } from '../src/state/systemStore.js';

const PHONE = { phone: '0123456789abcdef', name: 'POCO', model: 'POCO X7', connected: true, line: 'usb', control: true, this_device: true, moved: true };
const SAME = {
  supported: true, state: 'same', action: 'open', obstacle: null, job: null, brand: 'POCO', remote: 'running', reply_access: false,
  installed: { version_code: 20, version_name: '0.9.7', protocol: 5 }, bundled: { version_code: 20, version_name: '0.9.7', protocol: 5 },
  answers: { card_no: false, later_version: null, later_until: null, never: false }, phones: [PHONE],
};
const EMPTY = { ...SAME, state: 'not_installed', action: 'install', installed: null, phones: [] };
const tell = (status) => act(async () => { handleEvent({ type: 'companion_state', payload: status }); });
const press = (name) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const autostart = () => invokeShell.mock.calls.filter(([command]) => command === 'set_remote_autostart').map(([, args]) => args.on);

beforeEach(() => {
  post.mockReset().mockResolvedValue(null);
  put.mockReset().mockResolvedValue(null);
  invokeShell.mockReset().mockImplementation(async (command, args) => (command === 'remote_autostart' ? true : args?.on ?? null));
  useCompanionStore.setState(useCompanionStore.getInitialState(), true);
  useSystemStore.setState({ toasts: [] });
});
afterEach(cleanup);

describe('the app in Settings', () => {
  it('is not mentioned where there is no remote control', async () => {
    const { container } = render(<PhoneAppGroup />);
    await tell({ ...EMPTY, supported: false });
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    [{ state: 'not_installed', action: 'install' }, 'Hesap istemez', 'Kur'], [{ state: 'removed', action: 'install' }, 'kaldırılmış', 'Yeniden kur'],
    [{ state: 'old_ok', action: 'update' }, 'yenisi hazır', 'Güncelle'], [{ state: 'same', action: 'install' }, 'eşleşmemiş', 'Eşle'],
    [{ state: 'same', action: 'open' }, 'Güncel', null], [{ state: 'newer_ok', action: 'open' }, 'daha yeni', null],
    [{ state: null, action: null }, 'Telefon bağlı değil', null],
    [{ state: 'not_installed', action: 'install', obstacle: 'unsupported' }, 'desteklenmiyor', null],
  ])('%o', async (change, words, button) => {
    render(<PhoneAppGroup only="app" />);
    await tell({ ...SAME, ...change });
    expect(document.body.textContent).toContain(words);
    expect(screen.queryAllByRole('button').map((el) => el.textContent)).toEqual(button ? [button] : []);
  });

  it('starts the control process before it installs', async () => {
    render(<PhoneAppGroup only="app" />);
    await tell(EMPTY);
    await press('Kur');
    expect(invokeShell).toHaveBeenCalledWith('ensure_remote');
    expect(post).toHaveBeenCalledWith('/api/companion/install', { action: 'install' });
    expect(useCompanionStore.getState().panel).toBe('open');
  });

  it('a phone can be denied control and disconnected', async () => {
    render(<PhoneAppGroup />);
    await tell(SAME);
    await press(/Kumandaya izin ver: POCO/);
    expect(put).toHaveBeenCalledWith('/api/companion/permission', { phone: PHONE.phone, on: false });
    await press('Bağlantıyı kes');
    expect(post).toHaveBeenCalledWith('/api/companion/cut', { phone: PHONE.phone });
    await tell({ ...SAME, phones: [{ ...PHONE, connected: false, line: null }] });
    expect(screen.queryByRole('button', { name: 'Bağlantıyı kes' })).toBeNull();
  });

  it.each([
    ['opens over the lock screen', /kilitliyken/, 'phone_over_lock'],
    ['writes Turkish letters by itself', /Türkçe harfleri/, 'phone_direct_typing'],
  ])('%s only when that was chosen', async (_what, name, field) => {
    render(<PhoneAppGroup />);
    await tell(EMPTY);
    expect(screen.queryByRole('button', { name })).toBeNull();
    await tell(SAME);
    const row = screen.getByRole('button', { name });
    expect(row).toHaveAttribute('aria-pressed', 'false');
    patch.mockImplementation(async (_path, body) => body);
    await press(name);
    expect(patch).toHaveBeenCalledWith('/api/settings', { [field]: true });
    expect(row).toHaveAttribute('aria-pressed', 'true');
  });

  it('lets the button beside the file window be switched off', async () => {
    invokeShell.mockImplementation(async (command, args) => (command === 'file_dialog_enabled' ? true : args?.on ?? null));
    render(<PhoneAppGroup />);
    await tell(SAME);
    const row = screen.getByRole('button', { name: /Dosya seçerken/ });
    expect(row).toHaveAttribute('aria-pressed', 'true');
    await press(/Dosya seçerken/);
    expect(invokeShell).toHaveBeenCalledWith('set_file_dialog_enabled', { on: false });
    expect(row).toHaveAttribute('aria-pressed', 'false');
  });

  it('is removed after one question', async () => {
    render(<PhoneAppGroup />);
    await tell(SAME);
    await press('Uygulamayı kaldır');
    expect(post).not.toHaveBeenCalled();
    post.mockResolvedValue(EMPTY);
    await press('Uygulamayı kaldır');
    expect(post).toHaveBeenCalledWith('/api/companion/remove');
    expect(screen.queryByRole('button', { name: 'Uygulamayı kaldır' })).toBeNull();
    expect(autostart()).toEqual([false]);
  });

  it('says why something could not be done', async () => {
    render(<PhoneAppGroup />);
    await tell(SAME);
    put.mockRejectedValue(new ApiError(409, 'x', { code: 'remote_off' }));
    await press(/Kumandaya izin ver/);
    expect(useSystemStore.getState().toasts.at(-1).message).toContain('Kumanda süreci çalışmıyor');
  });
});

describe('starting with Windows', () => {
  it('begins with the first paired phone and stays the user\'s choice', async () => {
    render(<PhoneAppGroup />);
    await tell({ ...EMPTY, remote: 'off' });
    await tell(EMPTY);
    await tell(SAME);
    expect(autostart()).toEqual([true]);
    await press(/Windows açılınca/);
    expect(autostart()).toEqual([true, false]);
    await tell({ ...SAME, phones: [PHONE, { ...PHONE, phone: 'f'.repeat(16) }] });
    expect(autostart()).toEqual([true, false]);
  });

  it('is not switched on again by a control process that is only being started', async () => {
    await tell({ ...SAME, phones: [], remote: 'off' });
    await tell(SAME);
    await tell({ ...SAME, phones: [], remote: 'off' });
    expect(autostart()).toEqual([]);
  });

  it('gives the app notification access, and says where to go when the phone wants to be asked itself', async () => {
    render(<PhoneAppGroup />);
    await tell(SAME);
    put.mockResolvedValue({ result: 'open_on_phone' });
    await press(/Bildirimlere PC'den cevap ver/);
    expect(put).toHaveBeenCalledWith('/api/companion/reply-access', { on: true });
    expect(useSystemStore.getState().toasts.map((toast) => toast.message).join()).toContain("OpenDeX'e izin ver");
    await tell({ ...SAME, reply_access: true });
    await press(/Bildirimlere PC'den cevap ver/);
    expect(put).toHaveBeenLastCalledWith('/api/companion/reply-access', { on: false });
    await tell(EMPTY);
    expect(screen.queryByRole('button', { name: /cevap ver/ })).toBeNull();
  });
});
