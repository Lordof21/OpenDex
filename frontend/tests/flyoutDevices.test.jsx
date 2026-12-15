// The panel's device screen with a bound phone: the card reads the interaction context of the same Device Center.
import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/tauriShell.js', () => ({
  isFlyoutWebview: () => false,
  invokeShell: vi.fn().mockResolvedValue(false),
  emitShell: vi.fn().mockResolvedValue(true),
  listenShell: vi.fn(() => () => {}),
}));
vi.mock('../src/lib/apiToken.js', async (orig) => ({ ...(await orig()), ensureApiToken: vi.fn().mockResolvedValue('t') }));
vi.mock('../src/events/eventStream.js', async (orig) => ({ ...(await orig()), connectEventStream: vi.fn() }));
vi.mock('../src/lib/api.js', async (orig) => ({ ...(await orig()), api: { get: vi.fn().mockResolvedValue([]), post: vi.fn().mockResolvedValue({ ok: true }), put: vi.fn().mockResolvedValue({}), patch: vi.fn().mockResolvedValue({}), delete: vi.fn().mockResolvedValue({}) } }));

import FlyoutApp from '../src/flyout/FlyoutApp.jsx';
import { ThemeProvider } from '../src/state/ThemeContext.jsx';
import { useFlyoutStore } from '../src/flyout/flyoutStore.js';
import { useSystemStore } from '../src/state/systemStore.js';

afterEach(cleanup);

describe('tray panel: phones', () => {
  it('draws the bound phone’s card, with its own back button', async () => {
    useSystemStore.setState({
      connectionState: 'connected',
      activeDevice: { model: 'POCO', transport: 'wireless' },
      devices: [{ serial: '192.168.1.24:5555', state: 'device', model: 'POCO', transport: 'wireless', is_active: true }],
    });
    useFlyoutStore.setState({ tab: 'phone', view: null });
    render(<ThemeProvider><FlyoutApp /></ThemeProvider>);
    await act(async () => { useFlyoutStore.getState().setView('devices'); });
    expect(screen.getByRole('button', { name: /Bağlantıyı kes/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Geri' })).toBeTruthy();
  });
});
