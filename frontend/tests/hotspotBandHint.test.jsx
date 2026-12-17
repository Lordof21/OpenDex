// The 5 GHz suggestion: only over the phone's 2.4 GHz hotspot, and its steps survive the disconnect that changing the band causes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const get = vi.fn();
const post = vi.fn();
vi.mock('../src/lib/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: { get: (...a) => get(...a), post: (...a) => post(...a) },
}));

import HotspotBandHint, { NEVER_KEY } from '../src/wireless/HotspotBandHint.jsx';
import { useSystemStore } from '../src/state/systemStore.js';

const wifi = [{ serial: '10.39.184.121:5555', transport: 'wireless', is_active: true }];
const usb = [{ serial: 'ABC123', transport: 'usb', is_active: true }];
const connect = (devices) => act(() => { useSystemStore.setState({ connectionState: 'connected', devices }); });
const drop = () => act(() => { useSystemStore.setState({ connectionState: 'disconnected', devices: [] }); });
const answer = (band, over = true) => get.mockResolvedValue({ over_hotspot: over, band });
const card = () => screen.queryByTestId('hotspot-band-hint');
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  localStorage.removeItem(NEVER_KEY);
  useSystemStore.setState({ connectionState: 'disconnected', devices: [] });
});
afterEach(cleanup);

describe('HotspotBandHint', () => {
  it('appears over a 2.4 GHz hotspot', async () => {
    answer('2.4');
    render(<HotspotBandHint />);
    connect(wifi);
    await waitFor(() => expect(card()).not.toBeNull());
  });

  it.each([['5', true], ['6', true], [null, true], [null, false]])('says nothing for band %s (over the hotspot: %s)', async (band, over) => {
    answer(band, over);
    render(<HotspotBandHint />);
    connect(wifi);
    await flush();
    expect(get).toHaveBeenCalledWith('/api/device/hotspot-link');
    expect(card()).toBeNull();
  });

  it('does not even ask over USB', async () => {
    render(<HotspotBandHint />);
    connect(usb);
    await flush();
    expect(get).not.toHaveBeenCalled();
    expect(card()).toBeNull();
  });

  it('goes away when the connection does, while it is only a question', async () => {
    answer('2.4');
    render(<HotspotBandHint />);
    connect(wifi);
    await waitFor(() => expect(card()).not.toBeNull());
    drop();
    expect(card()).toBeNull();
  });

  it('"later" keeps it away for this link, also after a reconnect', async () => {
    answer('2.4');
    render(<HotspotBandHint />);
    connect(wifi);
    await waitFor(() => expect(card()).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Sonra' }));
    drop();
    connect(wifi);
    await flush();
    expect(card()).toBeNull();
  });

  it('"do not show again" is remembered', async () => {
    answer('2.4');
    render(<HotspotBandHint />);
    connect(wifi);
    await waitFor(() => expect(card()).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Bir daha gösterme' }));
    expect(localStorage.getItem(NEVER_KEY)).toBe('1');
    cleanup();
    get.mockClear();
    render(<HotspotBandHint />);
    await flush();
    expect(get).not.toHaveBeenCalled();
  });

  it('after opening the setting the steps stay up through the disconnect', async () => {
    answer('2.4');
    post.mockResolvedValue({ ok: true });
    render(<HotspotBandHint />);
    connect(wifi);
    await waitFor(() => expect(card()).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Telefonda aç' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Tamam' })).not.toBeNull());
    expect(post).toHaveBeenCalledWith('/api/device/hotspot-settings');
    drop();
    expect(card()).not.toBeNull();
  });

  it('and close by themselves when the phone comes back on 5 GHz', async () => {
    answer('2.4');
    post.mockResolvedValue({ ok: true });
    render(<HotspotBandHint />);
    connect(wifi);
    await waitFor(() => expect(card()).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Telefonda aç' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Tamam' })).not.toBeNull());
    drop();
    answer('5');
    connect(wifi);
    await waitFor(() => expect(card()).toBeNull());
  });
});
