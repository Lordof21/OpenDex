// The first connection is one screen: checks, notes about the phone, and the first app. Nothing else opens over it.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

let checks = [];
vi.mock('../src/lib/api.js', () => ({
  BASE: '', wsUrl: (p) => p,
  api: {
    get: vi.fn(async (path) => (path.includes('checks') ? { checks, report: {} } : { configured: false })),
    post: vi.fn(async () => ({})),
  },
}));

import SetupDialog from '../src/setup/SetupDialog.jsx';
import UpdateAvailableDialog from '../src/updates/UpdateAvailableDialog.jsx';
import { SHOWN_KEY, useSetupStore } from '../src/setup/setupModel.js';
import { useSystemStore } from '../src/state/systemStore.js';
import { useUpdatesStore } from '../src/updates/updatesStore.js';

const ok = (id) => ({ id, state: 'ok', value: null });
const connect = () => act(async () => {
  useSystemStore.setState({ connectionState: 'connected', deviceIdentity: { android_id: 'A1', transport: 'usb' } });
});

beforeEach(() => {
  localStorage.clear();
  checks = [ok('adb'), ok('phone')];
  useSetupStore.setState({ open: false, notices: [], firstSession: false });
  useSystemStore.setState({ connectionState: 'disconnected', deviceIdentity: null, launchpadOpen: false });
  useUpdatesStore.setState({ announced: null });
});
afterEach(cleanup);

describe('the first connection', () => {
  it('is one dialog: a line for a healthy phone, its notes, and the way to the first app', async () => {
    render(<><SetupDialog /><UpdateAvailableDialog /></>);
    await connect();
    act(() => useUpdatesStore.setState({ announced: { version: '9.9.9', security: false } }));
    await screen.findByText('Her şey yolunda');
    expect(await screen.findByText('Pano kullanımı')).toBeInTheDocument();
    expect(screen.getByText('Klavye düzeni')).toBeInTheDocument();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'İlk uygulamanı aç' })));
    expect(useSystemStore.getState().launchpadOpen).toBe(true);
    await waitFor(() => expect(JSON.parse(localStorage.getItem('opendex.notices.A1'))).toEqual(['clipboard_warning', 'keyboard_layout']));
  });

  it('gives room only to what is wrong', async () => {
    checks = [ok('adb'), { id: 'input', state: 'fail', value: null }];
    render(<SetupDialog />);
    await connect();
    await screen.findByText(/Güvenlik ayarları/, { selector: 'li[data-state=fail] > span *', ignore: 'details *' });
    expect(screen.queryByText('Her şey yolunda')).toBeNull();
  });

  it('a phone that has been read about before opens nothing', async () => {
    localStorage.setItem(SHOWN_KEY, '1');
    localStorage.setItem('opendex.notices.A1', '["clipboard_warning","keyboard_layout"]');
    render(<SetupDialog />);
    await connect();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
