// The X of the desktop: asked once, remembered, and never a surprise quit.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const calls = [];
vi.mock('../src/lib/tauriShell.js', () => ({ invokeShell: vi.fn(async (command, args) => { calls.push([command, args]); return null; }) }));

import CloseQuestionDialog from '../src/shell/CloseQuestionDialog.jsx';
import { CLOSE_ACTION_KEY, readCloseAction, useCloseAction } from '../src/shell/closeAction.js';

beforeEach(() => {
  localStorage.clear();
  calls.length = 0;
  useCloseAction.setState({ action: 'ask', asking: false });
});
afterEach(cleanup);

const ask = () => { render(<CloseQuestionDialog />); act(() => useCloseAction.getState().ask()); };

describe('the first X', () => {
  it('answers the shell, and "tray" is kept unless the box is cleared', () => {
    ask();
    expect(calls).toEqual([['close_ack', undefined]]);
    fireEvent.click(screen.getByText('Tepside çalışsın'));
    expect(calls.slice(1)).toEqual([['set_close_action', { action: 'tray' }], ['hide_desktop', undefined]]);
    expect(localStorage.getItem(CLOSE_ACTION_KEY)).toBe('tray');
  });

  it('quits once without keeping it when the box is cleared', () => {
    ask();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByText("OpenDeX'i kapat"));
    expect(calls).toEqual([['close_ack', undefined], ['quit_app', { standby: true }]]);   // the icon stays
    expect(localStorage.getItem(CLOSE_ACTION_KEY)).toBeNull();
  });

  it('Esc leaves the window where it is', () => {
    ask();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(calls.map(([c]) => c)).toEqual(['close_ack']);
    expect(useCloseAction.getState().asking).toBe(false);
  });

  it('understands the choice of the older switch', () => {
    localStorage.setItem('opendex-quit-on-close', '1');
    expect(readCloseAction()).toBe('quit');
    localStorage.setItem('opendex-quit-on-close', '0');
    expect(readCloseAction()).toBe('tray');
    localStorage.setItem(CLOSE_ACTION_KEY, 'ask');
    expect(readCloseAction()).toBe('ask');
  });
});
