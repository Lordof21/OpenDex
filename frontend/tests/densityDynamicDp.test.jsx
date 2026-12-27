// The density card (one component for the tray panel and the taskbar's DeX panel): a way is in force the moment it is pressed; only a FIXED
// figure is set up first and applied with "Uygula".
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const setWindowDpiPolicy = vi.fn(() => Promise.resolve());
vi.mock('../src/window/windowStore.js', async (importOriginal) => {
  const actual = await importOriginal();
  const store = Object.assign(() => ({}), { getState: () => ({ setWindowDpiPolicy }) });
  return { ...actual, useWindowStore: store };
});

import { Density, WindowTile } from '../src/flyout/WindowSettings.jsx';
import { readWindowTuning } from '../src/flyout/tuningModel.js';
import { useSystemStore } from '../src/state/systemStore.js';

const LIVE = { dynamic_resolution_enabled: true, resolution_mode: 'dynamic_fix' };
const windowWith = (dpiPolicy) => ({ id: 'w1', package: 'com.android.vending', w: 1200, h: 800, dpiPolicy, maximized: false });
const mount = (dpiPolicy) => {
  const win = windowWith(dpiPolicy);
  return render(<Density win={win} view={readWindowTuning({ win, live: LIVE })} live={LIVE} />);
};

beforeEach(() => {
  setWindowDpiPolicy.mockClear();
  useSystemStore.setState({ deviceProfile: { phone_density: 440 } });
});

describe('Density', () => {
  it('a fixed figure is a way like the others: nothing urges the user to turn anything on', () => {
    mount({ mode: 'custom', dpi: 164 });
    expect(screen.getByRole('radio', { name: 'Elle' })).toBeChecked();
    expect(screen.getAllByLabelText(/: 164 DPI$/)).toHaveLength(1);
    expect(screen.queryByText(/sığdırma/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Uygula' })).toBeNull();
  });

  it('another way is in force at once, also from a fixed figure', () => {
    mount({ mode: 'custom', dpi: 164 });
    fireEvent.click(screen.getByRole('radio', { name: 'Alan' }));
    expect(setWindowDpiPolicy).toHaveBeenCalledTimes(1);
    expect(setWindowDpiPolicy.mock.calls[0][1].mode).toBe('target');
  });

  it('a new fixed figure is a draft: nothing reaches the phone until "Uygula", the figures show what it would be', () => {
    mount({ mode: 'custom', dpi: 164 });
    fireEvent.click(screen.getByRole('button', { name: /^180/ }));
    expect(setWindowDpiPolicy).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Etkin DPI: 180 DPI$/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Uygula' }));
    expect(setWindowDpiPolicy.mock.calls).toEqual([['w1', { mode: 'custom', dpi: 180 }]]);
  });

  it('a draft can be dropped, or put back where it was', () => {
    mount({ mode: 'custom', dpi: 180 });
    fireEvent.click(screen.getByRole('button', { name: /^200/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    expect(screen.queryByRole('button', { name: 'Uygula' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^200/ }));
    fireEvent.click(screen.getByRole('button', { name: /^180/ }));
    expect(screen.queryByRole('button', { name: 'Uygula' })).toBeNull();
    expect(setWindowDpiPolicy).not.toHaveBeenCalled();
  });

  it('the quick choice on the window tile is the automatic way at that level', () => {
    const win = { ...windowWith({ mode: 'custom', dpi: 164 }), title: 'Play Store' };
    render(<WindowTile win={win} windows={[win]} live={LIVE} onOpen={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Yakın' }));
    expect(setWindowDpiPolicy).toHaveBeenCalledWith('w1', { mode: 'auto', density: 'close' });
  });
});
