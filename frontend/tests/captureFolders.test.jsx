// The settings group that says where screenshots and videos are saved: one folder each, picked by the shell.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const bridge = vi.hoisted(() => ({ available: true, folders: null, pick: vi.fn(), reset: vi.fn() }));
vi.mock('../src/window/captureFolders.js', () => ({
  foldersAvailable: () => bridge.available,
  readFolders: vi.fn(async () => bridge.folders),
  pickFolder: (...args) => bridge.pick(...args),
  resetFolder: (...args) => bridge.reset(...args),
  baseName: (path) => String(path || '').split(/[\\/]/).filter(Boolean).pop() || '',
}));

import CaptureFoldersGroup from '../src/settings/CaptureFoldersGroup.jsx';

const DEFAULTS = {
  screenshots: { path: 'C:\\Users\\a\\Pictures\\OpenDeX', custom: false, fallback: false },
  videos: { path: 'C:\\Users\\a\\Videos\\OpenDeX', custom: false, fallback: false },
};

beforeEach(() => {
  bridge.available = true;
  bridge.folders = DEFAULTS;
  bridge.pick = vi.fn();
  bridge.reset = vi.fn();
});
afterEach(cleanup);

const mount = (props = {}) => render(<CaptureFoldersGroup {...props} />);
const line = (kind) => document.querySelector(`[data-capture-folder="${kind}"]`);

describe('capture folders', () => {
  it('names both kinds and says the default is in use', async () => {
    mount();
    await waitFor(() => expect(line('screenshots').textContent).toContain('Varsayılan'));
    expect(line('screenshots').textContent).toContain('Ekran görüntüleri');
    expect(line('videos').textContent).toContain('Videolar');
    expect(line('screenshots').getAttribute('title') ?? line('screenshots').querySelector('[title]').getAttribute('title')).toContain('Pictures');
    expect(line('screenshots').querySelector('button[aria-label="Varsayılana dön"]')).toBeNull();     // nothing to go back from
  });

  it('opens the shell\'s picker for the kind asked and shows the folder it chose', async () => {
    bridge.pick.mockResolvedValue({ ...DEFAULTS, videos: { path: 'D:\\Clips\\Dex', custom: true, fallback: false } });
    mount();
    await waitFor(() => expect(line('videos')).toBeTruthy());
    fireEvent.click(line('videos').querySelector('button:not([aria-label])'));
    await waitFor(() => expect(line('videos').textContent).toContain('Dex'));
    expect(bridge.pick).toHaveBeenCalledWith('videos');
    expect(line('screenshots').textContent).toContain('Varsayılan');                                    // the other kind is untouched
    expect(line('videos').querySelector('button[aria-label="Varsayılana dön"]')).toBeTruthy();
  });

  it('goes back to the default', async () => {
    bridge.folders = { ...DEFAULTS, screenshots: { path: 'E:\\Shots', custom: true, fallback: false } };
    bridge.reset.mockResolvedValue(DEFAULTS);
    mount();
    await waitFor(() => expect(line('screenshots').textContent).toContain('Shots'));
    fireEvent.click(line('screenshots').querySelector('button[aria-label="Varsayılana dön"]'));
    await waitFor(() => expect(line('screenshots').textContent).toContain('Varsayılan'));
    expect(bridge.reset).toHaveBeenCalledWith('screenshots');
  });

  it('leaves everything as it was when the picker is cancelled', async () => {
    bridge.pick.mockResolvedValue(null);
    mount();
    await waitFor(() => expect(line('videos')).toBeTruthy());
    fireEvent.click(line('videos').querySelector('button:not([aria-label])'));
    await act(async () => {});
    expect(line('videos').textContent).toContain('Varsayılan');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says so when the chosen folder cannot be written to', async () => {
    bridge.pick.mockRejectedValue(new Error('folder not writable'));
    mount();
    await waitFor(() => expect(line('videos')).toBeTruthy());
    fireEvent.click(line('videos').querySelector('button:not([aria-label])'));
    expect((await screen.findByRole('status')).textContent).toContain('yazılamıyor');
  });

  it('warns when the chosen folder is gone and the default stands in', async () => {
    bridge.folders = { ...DEFAULTS, videos: { path: 'C:\\Users\\a\\Videos\\OpenDeX', custom: true, fallback: true } };
    mount();
    expect((await screen.findByRole('status')).textContent).toContain('varsayılana kaydediliyor');
  });

  it('is not there outside the desktop app', () => {
    bridge.available = false;
    const { container } = mount();
    expect(container.textContent).toBe('');
  });
});
