// Dragging a Workspace task: one step per screen frame, nothing asked of the phone when nothing moved, and a drag that is taken away
// leaves the task where it was.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn(), post: vi.fn().mockResolvedValue({ ok: true }) },
  wsUrl: (p) => `ws://test${p}`,
}));

import { api } from '../src/lib/api.js';
import { followPointer } from '../src/window/followPointer.js';
import WorkspaceTaskFrame from '../src/window/WorkspaceTaskFrame.jsx';
import { useWindowStore } from '../src/window/windowStore.js';

const TASK = { windowId: 't1', package: 'com.whatsapp', title: 'WhatsApp', bounds: [100, 100, 900, 700] };
const bounds = () => useWindowStore.getState().windows[0].tasks[0].bounds;
const resizes = () => api.post.mock.calls.filter(([path]) => path === '/api/windows/workspace/resize-task');
const point = (type, clientX = 0, clientY = 0) => fireEvent(window, new MouseEvent(type, { clientX, clientY, bubbles: true }));

let frames;
beforeEach(() => {
  frames = [];
  vi.clearAllMocks();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { frames[id - 1] = () => {}; });
  useWindowStore.setState({ windows: [{ id: 'eco-workspace', isEcoWorkspace: true, tasks: [TASK], focusedTaskId: 't1' }], nextZ: 1 });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('followPointer', () => {
  it('moves once per frame, and the last place comes before the end', () => {
    const seen = [];
    followPointer(window, { onMove: (e) => seen.push(e.clientX), onEnd: () => seen.push('end') });
    point('pointermove', 1); point('pointermove', 2); point('pointermove', 3);
    expect(seen).toEqual([]);
    frames.shift()();
    expect(seen).toEqual([3]);
    point('pointermove', 9);
    point('pointerup', 9);
    expect(seen).toEqual([3, 9, 'end']);
    point('pointermove', 20);
    expect(frames.filter((f) => f.length)).toHaveLength(0);
  });
});

describe('a task in the Workspace', () => {
  const grab = () => {
    render(<WorkspaceTaskFrame task={TASK} vdW={1920} vdH={1080} frameW={1920} frameH={1080} isFocused onFocus={() => {}} />);
    return screen.getByRole('toolbar');
  };

  it('a click on its header asks the phone for nothing', () => {
    fireEvent.pointerDown(grab(), { button: 0, clientX: 200, clientY: 110 });
    point('pointerup', 200, 110);
    expect(resizes()).toHaveLength(0);
  });

  it('a drag is carried out where it ends', () => {
    fireEvent.pointerDown(grab(), { button: 0, clientX: 200, clientY: 110 });
    point('pointermove', 250, 140);
    point('pointerup', 250, 140);
    expect(bounds()).toEqual([150, 130, 950, 730]);
    expect(resizes()).toHaveLength(1);
  });

  it('a drag that is taken away puts it back', () => {
    fireEvent.pointerDown(grab(), { button: 0, clientX: 200, clientY: 110 });
    point('pointermove', 250, 140);
    frames.at(-1)();
    expect(bounds()[0]).toBe(150);
    point('pointercancel');
    expect(bounds()).toEqual(TASK.bounds);
    expect(resizes()).toHaveLength(0);
  });
});
