import React from 'react';
// A PiP header that floats over the picture stays down while something hangs below it — and lets go when that something is gone.
// Before: the header moved between two places in the tree when the window went full screen / maximized, so the <TitleBar> was remounted
// and what it had told its owner ("the layout menu is open") was never taken back: the header stayed down for good.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn().mockResolvedValue([]), post: vi.fn().mockResolvedValue({ ok: true }), put: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));
vi.mock('../src/settings/settingsApi.js', () => ({
  getSettings: vi.fn().mockResolvedValue({}),
  saveSettings: vi.fn().mockResolvedValue({}),
  subscribeSettings: vi.fn(() => () => {}),
}));

import PipFrame from '../src/window/pip/PipFrame.jsx';
import TitleBar from '../src/window/TitleBar.jsx';

afterEach(cleanup);

const OS = { maximized: false, fullscreen: false, edges: { left: false, top: false, right: false, bottom: false }, startResize() {} };
const HUB = { hubOpen: false, panelProps: {} };

describe('PipFrame — the header keeps its place in the tree', () => {
  it('going from a row to a floating header does not remount the title bar', () => {
    let mounts = 0;
    function Probe() {
      React.useEffect(() => { mounts += 1; }, []);
      return <div data-testid="bar">bar</div>;
    }
    const frame = (headerOverlay) => (
      <PipFrame os={OS} headerOverlay={headerOverlay} headerRevealed={false} titleBar={<Probe />} hub={HUB}>
        <div>picture</div>
      </PipFrame>
    );
    const view = render(frame(false));
    const before = screen.getByTestId('bar');
    view.rerender(frame(true));
    expect(screen.getByTestId('bar')).toBe(before);   // the very same element
    expect(mounts).toBe(1);
    view.rerender(frame(false));
    expect(mounts).toBe(1);
  });

  it('a floating header is held down by keyboard focus only, not by the button a mouse click left focused', () => {
    render(
      <PipFrame os={OS} headerOverlay headerRevealed={false} titleBar={<button type="button">x</button>} hub={HUB}>
        <div>picture</div>
      </PipFrame>,
    );
    const moving = document.querySelector('[data-pip-fullscreen-header]').firstElementChild;
    expect(moving.className).toContain('has-[:focus-visible]:translate-y-0');
    expect(moving.className).not.toContain('focus-within');
  });
});

describe('TitleBar — what hangs below the header', () => {
  const WIN = { id: 'w1', package: 'com.example.app', title: 'App', focused: true, x: 0, y: 0, w: 600, h: 400 };
  const bar = (onHoldChange) => render(
    <TitleBar win={WIN} onDragStart={() => {}} frameRef={{ current: null }} pipWindow={window} setPipWindow={() => {}} isPip onSnap={() => {}} onHoldChange={onHoldChange} />,
  );

  it('tells its owner while the layout menu is open, and "no" again when it goes away with the menu open', () => {
    const hold = vi.fn();
    const view = bar(hold);
    fireEvent.mouseEnter(screen.getByLabelText('Ekranı kapla').parentElement);
    expect(hold).toHaveBeenLastCalledWith(true);
    view.unmount();
    expect(hold).toHaveBeenLastCalledWith(false);
  });

  it('the maximize button shows no tooltip while its layout menu is open', () => {
    bar(() => {});
    const button = screen.getByLabelText('Ekranı kapla');
    expect(button.getAttribute('data-tooltip')).toBe('Ekranı kapla');
    fireEvent.mouseEnter(button.parentElement);
    expect(button.hasAttribute('data-tooltip')).toBe(false);
  });
});
