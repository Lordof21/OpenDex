// The phone app's card, row and panel: when the panel opens by itself, what the buttons ask of the backend, and what it never does
// (take the keyboard, come back after "later", talk over something else).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

// An exit animation runs on real frames, which the fake clock does not move.
vi.mock('framer-motion', async (importOriginal) => ({ ...(await importOriginal()), AnimatePresence: ({ children }) => children }));
const post = vi.fn();
const put = vi.fn();
vi.mock('../src/lib/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: { get: vi.fn().mockResolvedValue({}), post: (...a) => post(...a), put: (...a) => put(...a) },
}));
const shell = { invokeShell: vi.fn(), listeners: {} };
vi.mock('../src/lib/tauriShell.js', async (importOriginal) => ({
  ...(await importOriginal()),
  invokeShell: (...a) => shell.invokeShell(...a),
  listenShell: (name, handler) => { shell.listeners[name] = handler; return () => {}; },
}));
vi.mock('../src/links/appLinks.js', async (importOriginal) => ({ ...(await importOriginal()), ensureIcon: vi.fn() }));

import { ApiError } from '../src/lib/api.js';
import CompanionSurface from '../src/devices/CompanionPanel.jsx';
import { TOAST_ID, useCompanionStore } from '../src/devices/companionStore.js';
import { handleEvent } from '../src/events/eventStream.js';
import { useUpdatesStore } from '../src/updates/updatesStore.js';
import { useWindowStore } from '../src/window/windowStore.js';

const BASE = {
  supported: true, state: 'not_installed', action: 'install', obstacle: null, job: null, brand: 'Google', remote: 'running', reply_access: false,
  installed: { version_code: 19, version_name: '0.9.6', protocol: 5 },
  bundled: { version_code: 20, version_name: '0.9.7', protocol: 5 },
  answers: { card_no: false, later_version: null, later_until: null, never: false }, phones: [],
};
let status;
/** What the backend tells next: the last status with these changes. */
const tell = async (change) => {
  status = { ...status, ...change };
  await act(async () => { handleEvent({ type: 'companion_state', payload: status }); });
};
const job = (step, more = {}) => ({ job: { id: 'j1', action: 'update', step, waiting: false, percent: null, code: null, ...more } });
const pass = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const shown = (what) => screen.queryByTestId(`companion-${what}`);
const press = (name) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });

beforeEach(() => {
  vi.useFakeTimers();
  status = BASE;
  post.mockReset().mockResolvedValue({});
  put.mockReset().mockImplementation(async () => status);
  shell.invokeShell.mockReset().mockResolvedValue(null);
  useCompanionStore.setState(useCompanionStore.getInitialState(), true);
  useUpdatesStore.setState({ announced: null });
  useWindowStore.setState({ windows: [] });
  render(<CompanionSurface />);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the offer', () => {
  it('installs with one press and never blocks what is behind it', async () => {
    await tell({});
    expect(shown('card')).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
    expect(document.querySelector('[aria-modal]')).toBeNull();
    await press('Kur ve kumandaya izin ver');
    expect(post).toHaveBeenCalledWith('/api/companion/install', { action: 'install' });
    expect(shown('panel')).not.toBeNull();
  });

  it('"not now" is remembered by the backend', async () => {
    await tell({});
    await press('Şimdi değil');
    expect(put).toHaveBeenCalledWith('/api/companion/answer', { answer: 'card_no' });
  });

  it('an update is one line, and waits behind a newer OpenDeX', async () => {
    useUpdatesStore.setState({ announced: { version: '1.0.0', security: false } });
    await tell({ state: 'old_ok', action: 'update' });
    expect(shown('row')).toBeNull();
    await act(async () => { useUpdatesStore.setState({ announced: null }); });
    expect(shown('row')).not.toBeNull();
    await press('Sonra');
    expect(put).toHaveBeenCalledWith('/api/companion/answer', { answer: 'later' });
  });
});

describe('the panel opens by itself', () => {
  const broken = { state: 'old_broken', action: 'update' };

  it('when the two cannot work together, without taking the keyboard', async () => {
    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    await tell(broken);
    expect(shown('panel')).not.toBeNull();
    await pass(1000);
    expect(document.activeElement).toBe(field);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(useCompanionStore.getState().panel).toBe('open');       // that Esc was meant for the field
    field.remove();
  });

  it('once per connection, and not again within the day the user asked for', async () => {
    await tell(broken);
    put.mockImplementation(async () => ({ ...status, answers: { ...status.answers, later_until: Date.now() / 1000 + 86_400 } }));
    await press('Sonra');
    expect(put).toHaveBeenCalledWith('/api/companion/answer', { answer: 'later_broken' });
    status = await put();
    for (let plugged = 0; plugged < 10; plugged += 1) {
      await tell({ state: null, action: null });
      await tell(broken);
      await pass(1000);
      expect(shown('panel')).toBeNull();
    }
  });

  it('after a full-screen window is gone for a moment, not in the gap between two', async () => {
    useWindowStore.setState({ windows: [{ id: 'w', fullscreen: true }] });
    await tell(broken);
    await pass(15_000);
    expect(shown('panel')).toBeNull();
    useWindowStore.setState({ windows: [] });
    await pass(15_000);
    useWindowStore.setState({ windows: [{ id: 'w', fullscreen: true }] });
    await pass(10_000);
    expect(shown('panel')).toBeNull();
    useWindowStore.setState({ windows: [] });
    await pass(25_000);
    expect(shown('panel')).not.toBeNull();
  });

  it('as a Windows notification while OpenDeX is in the tray; its button brings the panel', async () => {
    shell.invokeShell.mockImplementation(async (command) => (command === 'desktop_visible' ? false : null));
    await tell(broken);
    expect(shown('panel')).toBeNull();
    const toasts = shell.invokeShell.mock.calls.filter(([command]) => command === 'win_toast_show');
    expect(toasts).toHaveLength(1);
    expect(toasts[0][1].spec).toMatchObject({ id: TOAST_ID, buttons: [{ label: 'Güncelle' }] });
    await act(async () => { await shell.listeners['opendex://toast']({ id: TOAST_ID, action: 'show' }); });
    expect(shell.invokeShell).toHaveBeenCalledWith('show_desktop');
    expect(shown('panel')).not.toBeNull();
  });
});

describe('a job', () => {
  const begin = async () => {
    await tell({ state: 'old_ok', action: 'update' });
    await press('Güncelle');
  };

  it('from the press to the end', async () => {
    await begin();
    await tell(job('copying', { percent: 40 }));
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('40');
    expect(shown('panel').querySelector('[aria-live]').textContent).toBe('Telefona kopyalanıyor 25%');
    await tell(job('installing'));
    await press('Kapat');
    expect(shown('minimised').textContent).toContain('Telefona kuruluyor');
    expect(post).toHaveBeenCalledTimes(1);                          // nothing was stopped
    await tell({ state: 'same', action: 'open', ...job('done') });
    await pass(2900);
    expect(useCompanionStore.getState().panel).toBe('minimised');
    await pass(200);
    expect(post).toHaveBeenLastCalledWith('/api/companion/cancel');
    await tell({ job: null });
    await pass(1000);
    expect(shown('minimised')).toBeNull();
  });

  it('closing it while copying stops it, and nothing comes back by itself', async () => {
    await begin();
    await tell(job('copying', { percent: 40 }));
    await press('İptal');
    expect(post).toHaveBeenLastCalledWith('/api/companion/cancel');
    await tell({ job: null });
    await pass(1000);
    expect(shown('panel')).toBeNull();
    expect(shown('row')).toBeNull();
  });

  it('that needs the user comes back up', async () => {
    await begin();
    await tell(job('installing'));
    await press('Kapat');
    await tell(job('blocked', { code: 'user_restricted' }));
    await pass(1000);
    expect(shown('panel').querySelector('svg[role="img"]').getAttribute('aria-label')).toBe('USB ile yükle');
    await press('Yeniden dene');
    expect(post).toHaveBeenLastCalledWith('/api/companion/install', { action: 'update' });
  });

  it('started on the phone shows as one line', async () => {
    await tell({ state: 'same', action: 'open' });
    await tell(job('checking'));
    expect(shown('minimised')).not.toBeNull();
  });

  it('a first installation ends with the first move', async () => {
    await tell({});
    await press('Kur ve kumandaya izin ver');
    const phone = { phone: '0'.repeat(16), this_device: true, moved: false };
    await tell({ state: 'same', action: 'open', phones: [phone], ...job('done', { action: 'install' }) });
    await pass(30_000);
    expect(shown('panel')).not.toBeNull();
    await tell({ phones: [{ ...phone, moved: true }] });
    await pass(3000);
    expect(useCompanionStore.getState().panel).toBe('closed');
  });

  it('that the backend refuses says why', async () => {
    post.mockRejectedValue(new ApiError(409, 'x', { code: 'no_device' }));
    await begin();
    expect(screen.getByRole('alert').textContent).toBe('Telefon bağlı değil.');
  });
});
