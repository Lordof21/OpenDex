// The button beside Windows' "Open" window: when it may appear, what a press does, and where the files go.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const { get, post, invokeShell, shell, backend } = vi.hoisted(() => ({
  get: vi.fn(), post: vi.fn(), invokeShell: vi.fn(), shell: { hear: null }, backend: { hear: null },
}));
vi.mock('../src/lib/api.js', () => ({ api: { get, post } }));
vi.mock('../src/lib/apiToken.js', () => ({ ensureApiToken: async () => 'token' }));
vi.mock('../src/lib/tauriShell.js', () => ({
  invokeShell,
  listenShell: (_name, handler) => { shell.hear = handler; return () => { shell.hear = null; }; },
}));
vi.mock('../src/events/eventStream.js', () => ({
  connectEventStream: vi.fn(),
  subscribeToBackendEvents: (handler) => { backend.hear = handler; return () => { backend.hear = null; }; },
}));

import PickApp from '../src/pick/PickApp.jsx';

const NUMBER = 'e'.repeat(16);
const phones = (...list) => get.mockResolvedValue({ phones: list });
const open = () => act(async () => { render(<PickApp />); });
const press = (name) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const picked = (paths, pick = NUMBER) => act(async () => { backend.hear({ type: 'phone_pick_result', payload: { pick, paths } }); });
const asked = (command) => invokeShell.mock.calls.filter(([name]) => name === command);

beforeEach(() => {
  vi.useFakeTimers();
  get.mockReset();
  phones({ connected: true, this_device: true });
  post.mockReset().mockResolvedValue({ pick: NUMBER });
  invokeShell.mockReset().mockImplementation(async (command) => (command === 'file_dialog_ask' ? { accept: 'image', multiple: true } : true));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the button beside the file window', () => {
  it.each([
    [[{ connected: true, this_device: false }], 1], [[{ connected: false, this_device: true }], 1],
    [[{ connected: false, this_device: false }], 0], [[], 0],
  ])('appears only with a phone that can be asked: %o', async (list, times) => {
    phones(...list);
    await open();
    expect(asked('file_dialog_show')).toHaveLength(times);
  });

  it('stays away when the backend does not answer', async () => {
    get.mockRejectedValue(new Error('off'));
    await open();
    expect(asked('file_dialog_show')).toHaveLength(0);
  });

  it('puts what was chosen into the window', async () => {
    await open();
    await press('Telefondan');
    expect(post).toHaveBeenCalledWith('/api/companion/pick', { accept: 'image', multiple: true });
    expect(screen.getByRole('button', { name: 'Telefonda seç' })).toBeDisabled();
    await picked(['C:\\other.jpg'], 'f'.repeat(16));
    expect(asked('file_dialog_fill')).toHaveLength(0);
    await picked(['C:\\a.jpg', 'C:\\b.jpg']);
    expect(asked('file_dialog_fill')).toEqual([['file_dialog_fill', { paths: ['C:\\a.jpg', 'C:\\b.jpg'] }]]);
    expect(screen.getByRole('button', { name: 'Telefondan' })).toBeEnabled();
  });

  it('is free again when nothing was chosen, and after two minutes', async () => {
    await open();
    await press('Telefondan');
    await picked([]);
    expect(asked('file_dialog_fill')).toHaveLength(0);
    await press('Telefondan');
    await act(async () => { vi.advanceTimersByTime(120_000); });
    expect(screen.getByRole('button', { name: 'Telefondan' })).toBeEnabled();
    await picked(['C:\\late.jpg']);
    expect(asked('file_dialog_fill')).toHaveLength(0);
  });

  it('says it when the phone cannot be reached', async () => {
    post.mockRejectedValue(new Error('409'));
    await open();
    await press('Telefondan');
    expect(screen.getByText('Telefona ulaşılamadı')).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(4_000); });
    expect(screen.getByRole('button', { name: 'Telefondan' })).toBeEnabled();
  });

  it('keeps waiting while the user looks at another window, and starts anew beside another file window', async () => {
    await open();
    await press('Telefondan');
    await act(async () => { shell.hear(false); });
    expect(screen.getByText('Telefonda seç')).toBeInTheDocument();
    expect(asked('file_dialog_show')).toHaveLength(2);
    await act(async () => { shell.hear(true); });
    expect(screen.getByRole('button', { name: 'Telefondan' })).toBeEnabled();
    await picked(['C:\\a.jpg']);
    expect(asked('file_dialog_fill')).toHaveLength(0);
  });

  it('can be sent away for this window or for good', async () => {
    await open();
    await press('Seçenekler');
    await press('Bu pencerede gösterme');
    await press('Hiç gösterme');
    expect(asked('file_dialog_hide')).toHaveLength(1);
    expect(asked('set_file_dialog_enabled')).toEqual([['set_file_dialog_enabled', { on: false }]]);
  });
});
