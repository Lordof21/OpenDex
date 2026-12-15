// The round sound-route button: a click swaps DeX and the phone, a right click or a long press lists all three.
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LONG_PRESS_MS, RouteDot } from '../src/ui/RouteDot.jsx';
import { MixerRow } from '../src/taskbar/MixerRow.jsx';
import { Volume2 } from 'lucide-react';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const dot = () => screen.getByRole('button', { name: /^Ses çıkışı/ });

describe('RouteDot', () => {
  it('a click swaps DeX and the phone; from both it goes to DeX', () => {
    const onChange = vi.fn();
    const view = render(<RouteDot value="pc" label="Ses çıkışı" onChange={onChange} />);
    fireEvent.click(dot());
    view.rerender(<RouteDot value="phone" label="Ses çıkışı" onChange={onChange} />);
    fireEvent.click(dot());
    view.rerender(<RouteDot value="both" label="Ses çıkışı" onChange={onChange} />);
    fireEvent.click(dot());
    expect(onChange.mock.calls.map(([value]) => value)).toEqual(['phone', 'pc', 'pc']);
  });

  it('a right click lists all three, and Escape puts the list away', async () => {
    const onChange = vi.fn();
    render(<RouteDot value="pc" label="Ses çıkışı" onChange={onChange} />);
    fireEvent.contextMenu(dot());
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(3);
    fireEvent.click(screen.getByRole('menuitemradio', { name: /İkisi/ }));
    expect(onChange).toHaveBeenCalledWith('both');
    fireEvent.contextMenu(dot());
    fireEvent.keyDown(screen.getAllByRole('menuitemradio')[0], { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('a long press opens the list and does not swap', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(<RouteDot value="pc" label="Ses çıkışı" onChange={onChange} />);
    fireEvent.pointerDown(dot(), { button: 0 });
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS); });
    fireEvent.pointerUp(dot());
    fireEvent.click(dot());
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('a volume slider', () => {
  const rect = { left: 0, width: 200, top: 0, height: 32, right: 200, bottom: 32 };
  const at = (x) => ({ pointerId: 1, button: 0, clientX: x });

  it('has no knob, ignores a click anywhere and moves only when dragged, from where it was', () => {
    const onChange = vi.fn();
    render(<MixerRow icon={Volume2} label="Ses" value={20} max={100} onChange={onChange} />);
    const slider = screen.getByRole('slider', { name: 'Ses' });
    slider.getBoundingClientRect = () => rect;
    expect(document.querySelector('[data-slider-thumb]')).toBeNull();
    fireEvent.pointerDown(slider, at(180));              // far from the level
    fireEvent.pointerMove(slider, at(182));              // a shaky click
    fireEvent.pointerUp(slider, at(182));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.pointerDown(slider, at(180));
    fireEvent.pointerMove(slider, at(160));              // 20 px of 200 = 10 down
    expect(onChange).toHaveBeenLastCalledWith(10);
    fireEvent.pointerUp(slider, at(160));
  });
});
