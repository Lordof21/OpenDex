// A PiP that has no window yet (boot splash, "waiting for the window") used to have no header at all: nothing to drag, nothing to close.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const closeThisTauriWindow = vi.fn();
vi.mock('../src/window/titlebar/useOsWindowController.js', () => ({ closeThisTauriWindow: () => closeThisTauriWindow() }));

import { PipBooting, PipWaiting } from '../src/window/pip/PipFrame.jsx';

const osStub = () => ({ startDragging: vi.fn(), minimize: vi.fn() });

describe('PiP without a window yet', () => {
  it('the waiting screen has a header that comes down when the cursor rests on the top edge, and it can drag, minimise and close', () => {
    const os = osStub();
    const { container } = render(<PipWaiting os={os} />);
    const header = container.querySelector('[data-pip-escape-header]');
    expect(header.className).toContain('-translate-y-full');                       // out of the way until asked

    fireEvent.pointerEnter(container.querySelector('.top-0.h-2'));                 // the cursor rests on the top strip
    expect(header.className).toContain('translate-y-0');
    expect(header.className).not.toContain('-translate-y-full');

    fireEvent.pointerDown(header.firstChild, { button: 0 });
    expect(os.startDragging).toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Simge durumuna küçült'));
    expect(os.minimize).toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Kapat'));
    expect(closeThisTauriWindow).toHaveBeenCalled();
  });

  it('the boot splash gets the same way out', () => {
    const { container } = render(<PipBooting os={osStub()}><div>splash</div></PipBooting>);
    expect(screen.getByText('splash')).toBeInTheDocument();
    expect(container.querySelector('[data-pip-escape-header]')).not.toBeNull();
  });
});
