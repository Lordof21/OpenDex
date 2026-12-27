// Turning the phone's Wi-Fi on may shut its hotspot, and with it this very connection: it is asked before, not explained after.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({ BASE: '', wsUrl: (p) => p, api: { get: vi.fn(), post: vi.fn().mockResolvedValue({}), put: vi.fn() } }));

import { api } from '../src/lib/api.js';
import RadioGuardDialog from '../src/devices/RadioGuardDialog.jsx';
import { useRadioGuard } from '../src/devices/radioGuardStore.js';
import { useSystemStore } from '../src/state/systemStore.js';

const WIRELESS = [{ serial: '127.0.0.1:28130', transport: 'wireless', is_active: true }];
const wifi = () => useSystemStore.getState().hardwareStates.wifi;
const turn = () => act(async () => { useSystemStore.getState().toggleHardwareState('wifi'); });
const sent = () => api.post.mock.calls.filter(([path]) => path === '/api/device/states').map(([, body]) => body);

beforeEach(() => {
  vi.clearAllMocks();
  useRadioGuard.setState({ question: null });
  useSystemStore.setState({ devices: WIRELESS, hardwareStates: { wifi: false } });
  render(<RadioGuardDialog />);
});
afterEach(cleanup);

describe('the phone’s Wi-Fi switch', () => {
  it('over its hotspot: turning Wi-Fi on asks first; staying connected changes nothing', async () => {
    api.get.mockResolvedValue({ over_hotspot: true, band: '5', over_wifi: false });
    await turn();
    expect(screen.getByRole('dialog', { name: /açılırsa bağlantı kopar/ })).toBeInTheDocument();
    expect(sent()).toEqual([]);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Bağlı kal/ })); });
    expect(sent()).toEqual([]);
    expect(wifi()).toBe(false);
  });

  it('it is still the user’s to turn on', async () => {
    api.get.mockResolvedValue({ over_hotspot: true, over_wifi: false });
    await turn();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Yine de aç/ })); });
    expect(sent()).toEqual([{ key: 'wifi', value: true }]);
    expect(wifi()).toBe(true);
  });

  it('on the same Wi-Fi: turning it OFF asks', async () => {
    useSystemStore.setState({ hardwareStates: { wifi: true } });
    api.get.mockResolvedValue({ over_hotspot: false, over_wifi: true });
    await turn();
    expect(screen.getByRole('dialog', { name: /kapanırsa bağlantı kopar/ })).toBeInTheDocument();
  });

  it('nothing is asked where nothing would be cut: over the cable, for another switch, or when the phone does not answer', async () => {
    useSystemStore.setState({ devices: [{ serial: 'ABC', transport: 'usb', is_active: true }] });
    await turn();
    expect(api.get).not.toHaveBeenCalled();
    expect(sent()).toHaveLength(1);

    useSystemStore.setState({ devices: WIRELESS, hardwareStates: { wifi: false, torch: false } });
    await act(async () => { useSystemStore.getState().toggleHardwareState('torch'); });
    expect(api.get).not.toHaveBeenCalled();

    api.get.mockRejectedValue(new Error('timeout'));
    await turn();
    expect(sent().at(-1)).toEqual({ key: 'wifi', value: true });
  });
});
