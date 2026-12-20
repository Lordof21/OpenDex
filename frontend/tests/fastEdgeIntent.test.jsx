// A window's header opens when the pointer hits ITS top edge fast. Windows overlap: the pointer crossing the line where a window BEHIND
// has its top edge — while it is over the window in front — must not open the header of the one behind.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react';
import { overOtherFrame, useFastEdgeIntent } from '../src/window/pip/useFastEdgeReveal.js';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const frame = (attr, id, rect, parent = document.body) => {
  const el = document.createElement('section');
  el.setAttribute(attr, id);
  el.getBoundingClientRect = () => ({ left: rect[0], top: rect[1], right: rect[2], bottom: rect[3], width: rect[2] - rect[0], height: rect[3] - rect[1] });
  parent.appendChild(el);
  return el;
};

describe('overOtherFrame', () => {
  it('is false over the container itself, inside it, or over nothing', () => {
    const mine = frame('data-window-frame-id', 'a', [0, 100, 500, 400]);
    const inner = frame('data-task-frame-id', 't', [0, 100, 100, 200], mine);
    const bare = document.createElement('div');
    document.body.appendChild(bare);
    expect(overOtherFrame(mine, mine)).toBe(false);
    expect(overOtherFrame(inner, mine)).toBe(false);   // a Workspace task inside this window is this window
    expect(overOtherFrame(bare, mine)).toBe(false);
    expect(overOtherFrame(bare, null)).toBe(false);
  });

  it('is true over another window, or a task of another window', () => {
    const mine = frame('data-window-frame-id', 'a', [0, 100, 500, 400]);
    const other = frame('data-window-frame-id', 'b', [0, 100, 500, 400]);
    const task = frame('data-task-frame-id', 't', [0, 100, 100, 200], other);
    expect(overOtherFrame(other, mine)).toBe(true);
    expect(overOtherFrame(task, mine)).toBe(true);
  });
});

describe('useFastEdgeIntent over overlapping windows', () => {
  // `behind` has its top edge at y=100 (the strip is y 94..106); `front` covers it from y=60 to 600, and is the pointer's target.
  const setup = () => {
    const behind = frame('data-window-frame-id', 'behind', [0, 100, 600, 500]);
    const front = frame('data-window-frame-id', 'front', [0, 60, 400, 600]);
    const onIntent = vi.fn();
    renderHook(() => useFastEdgeIntent({ enabled: true, onIntent, containerRef: { current: behind } }));
    return { behind, front, onIntent };
  };
  const sweepUp = (target, from, to) => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    for (let y = from; y >= to; y -= 20) {
      now += 10;
      act(() => { fireEvent.pointerMove(target, { clientX: 200, clientY: y }); });
    }
  };

  it('a fast move up across the edge of the window behind, over the window in front, opens nothing', () => {
    const { front, onIntent } = setup();
    sweepUp(front, 200, 40);
    expect(onIntent).not.toHaveBeenCalled();
  });

  it('the same move over the window itself opens its header', () => {
    const { behind, onIntent } = setup();
    sweepUp(behind, 200, 90);
    expect(onIntent).toHaveBeenCalledTimes(1);
  });
});
