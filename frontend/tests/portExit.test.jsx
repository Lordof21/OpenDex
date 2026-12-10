// Leaving with the password-less 5555 port open: the question, the answer, and the shell's quit.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const calls = [];
vi.mock('../src/lib/tauriShell.js', () => ({
  invokeShell: vi.fn(async (command, args) => {
    calls.push([command, args]);
    return command === 'desktop_visible' ? false : null;
  }),
  emitShell: vi.fn(async () => true),
  listenShell: vi.fn(() => () => {}),
  isFlyoutWebview: () => false,
}));

import { api } from '../src/lib/api.js';
import { answerQuit } from '../src/flyout/desktopHost.js';
import PortExitDialog from '../src/devices/wifiSafety/PortExitDialog.jsx';
import { usePortExitStore } from '../src/devices/wifiSafety/portExitStore.js';

const OPEN = { ask: true, port: 5555 };

beforeEach(() => {
  calls.length = 0;
  usePortExitStore.setState({ dialog: null });
  vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const question = (answer) => vi.spyOn(api, 'get').mockResolvedValue(answer);

describe('the 5555 question', () => {
  it('goes on without a dialog when there is nothing to ask, or nobody answers', async () => {
    question({ ask: false, port: null });
    expect(await usePortExitStore.getState().ask()).toBe(true);
    vi.spyOn(api, 'get').mockRejectedValue(new Error('down'));
    expect(await usePortExitStore.getState().ask()).toBe(true);
    expect(api.post).not.toHaveBeenCalled();
  });

  it('sends the choice and the "remember" box', async () => {
    question(OPEN);
    render(<PortExitDialog />);
    const leaving = usePortExitStore.getState().ask();
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(screen.getByText('Açık bırak'));
    expect(await leaving).toBe(true);
    expect(api.post).toHaveBeenCalledWith('/api/device/tcpip/exit-choice', { close: false, remember: true }, expect.anything());
  });

  it('closes when the safe answer is picked', async () => {
    question(OPEN);
    render(<PortExitDialog />);
    const leaving = usePortExitStore.getState().ask();
    fireEvent.click(await screen.findByText('Kapat'));
    expect(await leaving).toBe(true);
    expect(api.post).toHaveBeenCalledWith('/api/device/tcpip/exit-choice', { close: true, remember: false }, expect.anything());
  });

  it('stays when the user gives up', async () => {
    question(OPEN);
    render(<PortExitDialog />);
    const leaving = usePortExitStore.getState().ask();
    fireEvent.click(await screen.findByText('Vazgeç'));
    expect(await leaving).toBe(false);
    expect(api.post).not.toHaveBeenCalled();
  });
});

describe('quitting', () => {
  const names = () => calls.map(([command]) => command);

  it('acknowledges and finishes when there is nothing to ask', async () => {
    question({ ask: false });
    await answerQuit();
    expect(names()).toEqual(['quit_ack', 'finish_quit']);
  });

  it('shows the hidden window for the question, and hides it again when the user stays', async () => {
    question(OPEN);
    render(<PortExitDialog />);
    const quitting = answerQuit();
    fireEvent.click(await screen.findByText('Vazgeç'));
    await quitting;
    await waitFor(() => expect(names()).toContain('cancel_quit'));
    expect(names()).not.toContain('finish_quit');
    expect(calls.filter(([command]) => command === 'reveal_for_question').map(([, args]) => args.visible)).toEqual([true, false]);
  });
});
