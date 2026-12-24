// Dynamic DP in the density section (the flyout's Window tab and the taskbar's quick DeX settings share it): it SAYS when it is off, and
// nothing set while it is off turns it on by itself — the other ways are a draft until "Apply and turn on".
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const setWindowDpiPolicy = vi.fn(() => Promise.resolve());
vi.mock('../src/window/windowStore.js', async (importOriginal) => {
  const actual = await importOriginal();
  const store = Object.assign(() => ({}), { getState: () => ({ setWindowDpiPolicy }) });
  return { ...actual, useWindowStore: store };
});

import { Density } from '../src/flyout/WindowTuning.jsx';
import { readWindowTuning } from '../src/flyout/tuningModel.js';
import { useSystemStore } from '../src/state/systemStore.js';

const LIVE = { dynamic_resolution_enabled: true, resolution_mode: 'dynamic_fix' };
const windowWith = (dpiPolicy) => ({ id: 'w1', package: 'com.android.vending', w: 1200, h: 800, dpiPolicy, maximized: false });
const mount = (dpiPolicy) => {
  const win = windowWith(dpiPolicy);
  return render(<Density win={win} view={readWindowTuning({ win, live: LIVE })} live={LIVE} open onOpen={() => {}} />);
};

beforeEach(() => {
  setWindowDpiPolicy.mockClear();
  useSystemStore.setState({ deviceProfile: { phone_density: 440 } });
});

describe('Density — dynamic DP', () => {
  it('on: it is the normal state, so there is no row at all (it is only said when it is off)', () => {
    const { container } = mount({ mode: 'auto' });
    expect(container.querySelector('[data-dynamic-dp]')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByText("İçeriği sığdırmayı aç")).toBeNull();
    expect(screen.queryByText('Dinamik DP açık')).toBeNull();
  });

  it('off (Manual): says "İçeriği sığdırma kapalı" with the fixed DPI, and a button that turns it on', () => {
    const { container } = mount({ mode: 'custom', dpi: 164 });
    expect(container.querySelector('[data-dynamic-dp="off"]')).not.toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('İçeriği sığdırma kapalı');
    expect(screen.getByText(/164 DPI/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("İçeriği sığdırmayı aç"));
    expect(setWindowDpiPolicy).toHaveBeenCalledTimes(1);
    expect(setWindowDpiPolicy.mock.calls[0][1].mode).toBe('auto');
  });

  it('off: choosing another way is a draft — nothing is applied until "Uygula ve aç"', () => {
    mount({ mode: 'custom', dpi: 164 });
    fireEvent.click(screen.getByRole('button', { name: 'Alan' }));
    expect(setWindowDpiPolicy).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toMatch(/Taslak · açılınca ≈ \d+ DPI/);

    fireEvent.click(screen.getByText('Uygula ve aç'));
    expect(setWindowDpiPolicy).toHaveBeenCalledTimes(1);
    expect(setWindowDpiPolicy.mock.calls[0][1].mode).toBe('target');
  });

  it('off: moving the fixed DPI is a draft too — nothing reaches the phone until "Uygula", and it stays off', () => {
    mount({ mode: 'custom', dpi: 164 });
    fireEvent.click(screen.getByRole('button', { name: /^180/ }));                        // a preset chip: the slider's commit takes the same road
    expect(setWindowDpiPolicy).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toMatch(/taslak 180 DPI/);
    expect(screen.queryByText('Uygula ve aç')).toBeNull();                                 // it does not turn dynamic DP on

    fireEvent.click(screen.getByText('Uygula'));
    expect(setWindowDpiPolicy).toHaveBeenCalledTimes(1);
    expect(setWindowDpiPolicy.mock.calls[0][1]).toEqual({ mode: 'custom', dpi: 180 });
  });

  it('off: a draft can be dropped, and changing the fixed DPI itself never turns anything on', () => {
    mount({ mode: 'custom', dpi: 164 });
    fireEvent.click(screen.getByRole('button', { name: 'Telefon' }));
    fireEvent.click(screen.getByText('Vazgeç'));
    expect(setWindowDpiPolicy).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('İçeriği sığdırma kapalı');
    expect(screen.queryByText('Uygula ve aç')).toBeNull();
  });
});
