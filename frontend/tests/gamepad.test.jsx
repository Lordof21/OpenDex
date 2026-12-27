// The game controller: what is read of it, which way it goes, what it does on a key layout, and that nothing stays pressed on the phone.
import React, { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { DEAD_ZONE, PAD_BUTTONS, REST, brandOf, changes, padCap, readPad, routeOf, stick } from '../src/gamepad/padModel.js';
import { drive, padState, setVirtual, subscribePad, usePadStore } from '../src/gamepad/padSource.js';
import { usePad } from '../src/gamepad/usePad.js';
import VirtualPad from '../src/gamepad/VirtualPad.jsx';
import { useKeymapStore } from '../src/keymapper/keymapStore.js';
import { DPAD_POINTER_ID, FIRST_TAP_POINTER_ID, LOOK_POINTER_ID, handleKeymapperInput, handlePadInput, releaseKeymapperInput, turnByStick } from '../src/keymapper/keymapperEngine.js';
import { fillPad, findConflicts, sanitizeLayout } from '../src/keymapper/model.js';
import { TEMPLATES, buildTemplate } from '../src/keymapper/templates.js';
import { useSystemStore } from '../src/state/systemStore.js';

const bit = (...names) => names.reduce((b, name) => b | (1 << PAD_BUTTONS.indexOf(name)), 0);
const raw = ({ pressed = [], axes = [0, 0, 0, 0], values = {} } = {}) => ({
  index: 0, id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)', connected: true, mapping: 'standard', axes,
  buttons: PAD_BUTTONS.map((_, i) => ({ pressed: pressed.includes(i), value: values[i] ?? (pressed.includes(i) ? 1 : 0) })),
});
const touch = () => {
  const calls = [];
  const put = (kind) => (x, y, pid) => calls.push([kind, x, y, pid]);
  return { calls, down: put('down'), move: put('move'), up: put('up'), pad: vi.fn(), padOff: vi.fn(), releaseAll: vi.fn() };
};
const FIRE = { id: 'f', type: 'tap', key: 'f', pad: 'PadA', rx: 0.8, ry: 0.5, mode: 'hold' };
const MOVE = { id: 'j', type: 'dpad', pad: 'left', rx: 0.2, ry: 0.6, radius: 0.1 };
const LOOK = { id: 'l', type: 'look', pad: 'right', rx: 0.7, ry: 0.5, radius: 0.2, sensX: 1, sensY: 1, invertY: false };
const W = 'pad-window';

beforeEach(() => {
  localStorage.clear();
  drive(REST);
  releaseKeymapperInput(W, null);
  usePadStore.setState({ connected: null, virtual: false, hand: 'keys', answer: null });
  useKeymapStore.setState({ padChoice: {} });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('what is read', () => {
  it('a worn stick at rest is at rest; outside the dead zone a small push is a small push and the end is the end', () => {
    expect(stick(0.08, -0.08)).toEqual([0, 0]);
    expect(stick(DEAD_ZONE + 0.02, 0)[0]).toBeLessThan(0.05);
    expect(stick(1, 0)).toEqual([1, 0]);
    const [x, y] = stick(1, 1);                       // some controllers report corners outside the circle
    expect(Math.hypot(x, y)).toBeCloseTo(1, 2);
  });

  it('a trigger is pressed from a third on and let go only further back, so a trembling finger fires once', () => {
    const half = readPad(raw({ values: { 7: 0.32 } }));
    expect(half.b).toBe(bit('PadRT'));
    expect(readPad(raw({ values: { 7: 0.25 } }), half).b).toBe(bit('PadRT'));
    expect(readPad(raw({ values: { 7: 0.25 } })).b).toBe(0);
    expect(readPad(raw({ values: { 7: 0.1 } }), half).b).toBe(0);
  });

  it('names what went down and up', () => {
    expect(changes({ ...REST, b: bit('PadA') }, { ...REST, b: bit('PadB', 'PadUp') })).toEqual({ down: ['PadB', 'PadUp'], up: ['PadA'] });
  });

  it.each([['Xbox 360 Controller (XInput STANDARD GAMEPAD)', 'xbox', 'A'], ['DualSense Wireless Controller (Vendor: 054c Product: 0ce6)', 'playstation', '✕'],
    ['Pro Controller (Vendor: 057e)', 'nintendo', 'B'], ['USB Gamepad', 'other', 'A']])('%s is %s and its lower button says %s', (id, brand, cap) => {
    expect(brandOf(id)).toBe(brand);
    expect(padCap('PadA', brand)).toBe(cap);
  });

  it('a controller without the usual number of axes does not break the reading', () => {
    expect(readPad({ ...raw(), axes: [0.5], buttons: [{ pressed: true, value: 1 }] })).toMatchObject({ b: 1, y: 0, rx: 0, lt: 0 });
  });
});

describe('which way it goes', () => {
  it.each([
    ['auto', [], null, 'native'], ['auto', [{ pad: null }], null, 'native'], ['auto', [FIRE], null, 'touch'], ['auto', [{ ...FIRE, enabled: false }], null, 'native'],
    ['native', [FIRE], null, 'native'], ['native', [FIRE], 'ready', 'native'], ['native', [], 'denied', 'touch'], ['auto', [], 'old_android', 'touch'],
    ['touch', [], 'ready', 'touch'], ['off', [FIRE], 'ready', 'off'],
  ])('%s, %j, the phone says %s → %s', (choice, nodes, answer, want) => expect(routeOf(choice, nodes, answer)).toBe(want));
});

describe('on a key layout', () => {
  const play = (s, nodes, state, before) => handlePadInput(state, before, W, nodes, s, 1000, 500);

  it('a button presses its point with a finger of its own and lifts it', () => {
    const s = touch();
    const on = { ...REST, b: bit('PadA') };
    play(s, [FIRE], on, REST);
    play(s, [FIRE], REST, on);
    expect(s.calls).toEqual([['down', 800, 250, FIRST_TAP_POINTER_ID], ['up', 800, 250, FIRST_TAP_POINTER_ID]]);
  });

  it('held with the key and the controller, a point is let go only when both have let go', () => {
    const s = touch();
    const on = { ...REST, b: bit('PadA') };
    const key = (down) => handleKeymapperInput({ key: 'f', target: {}, preventDefault() {} }, down, W, [FIRE], s, 1000, 500);
    play(s, [FIRE], on, REST);
    key(true);
    play(s, [FIRE], REST, on);
    expect(s.calls.filter(([kind]) => kind === 'up')).toHaveLength(0);
    key(false);
    expect(s.calls.map(([kind]) => kind)).toEqual(['down', 'up']);
  });

  it('the stick leans the joystick by its angle and as far as it is pushed', () => {
    const s = touch();
    const half = { ...REST, x: 0.3, y: 0.4 };
    play(s, [MOVE], half, REST);
    expect(s.calls).toEqual([['down', 200, 300, DPAD_POINTER_ID], ['move', 215, 320, DPAD_POINTER_ID]]);     // radius 50, half pushed
    play(s, [MOVE], REST, half);
    expect(s.calls.at(-1)).toEqual(['up', 215, 320, DPAD_POINTER_ID]);
  });

  it('a stick that comes back leaves the direction to the key that is still held', () => {
    const s = touch();
    handleKeymapperInput({ key: 'w', target: {}, preventDefault() {} }, true, W, [MOVE], s, 1000, 500);
    const right = { ...REST, x: 1 };
    play(s, [MOVE], right, REST);
    expect(s.calls.at(-1)).toEqual(['move', 250, 300, DPAD_POINTER_ID]);
    play(s, [MOVE], REST, right);
    expect(s.calls.at(-1)).toEqual(['move', 200, 250, DPAD_POINTER_ID]);
  });

  it('the look stick turns with a speed: the same push moves twice as far in twice the time, half a push much less than half', () => {
    const turned = (push, ms) => {
      const s = touch();
      releaseKeymapperInput(W, null);
      turnByStick({ ...REST, rx: push }, ms, W, [LOOK], s, 1000, 500);
      const move = s.calls.find(([kind]) => kind === 'move');
      expect(s.calls[0]).toEqual(['down', 700, 250, LOOK_POINTER_ID]);
      return (move?.[1] ?? 700) - 700;
    };
    expect(turned(1, 40)).toBeCloseTo(2 * turned(1, 20), -1);
    expect(turned(0.5, 40)).toBeLessThan(0.4 * turned(1, 40));
    expect(turnByStick(REST, 16, W, [LOOK], touch(), 1000, 500)).toBe(false);
    expect(turnByStick({ ...REST, rx: 1 }, 16, W, [FIRE], touch(), 1000, 500)).toBe(false);
  });
});

describe('layouts with a controller', () => {
  it('an old layout opens as it was: nothing for the controller, nothing that would change its way', () => {
    const old = sanitizeLayout([{ type: 'tap', key: 'f', rx: 0.5, ry: 0.5 }, { type: 'dpad', rx: 0.2, ry: 0.7 }]);
    expect(old.map((n) => n.pad)).toEqual([null, null]);
    expect(routeOf('auto', old)).toBe('native');
    expect(sanitizeLayout([{ type: 'tap', key: 'f', pad: 'PadGuide' }, { type: 'dpad', pad: 'PadA' }]).map((n) => n.pad)).toEqual([null, null]);
  });

  it.each(TEMPLATES.map(({ id }) => id))('the template %s has no button twice', (id) => {
    const nodes = sanitizeLayout(buildTemplate(id));
    expect(nodes.filter((n) => n.pad).length).toBeGreaterThan(5);
    expect([...findConflicts(nodes).keys()]).toEqual([]);
  });

  it('filling in keeps what is there, takes the usual places and gives no button twice', () => {
    const filled = fillPad([{ id: '1', type: 'tap', key: 'x', pad: 'PadA' }, { id: '2', type: 'tap', key: 'Space', pad: null }, { id: '3', type: 'tap', key: 'MouseLeft', pad: null }, { id: '4', type: 'dpad', pad: null }, { id: '5', type: 'look', pad: null }]);
    expect(filled.map((n) => n.pad)).toEqual(['PadA', 'PadB', 'PadRT', 'left', 'right']);
    const many = fillPad(Array.from({ length: 20 }, (_, i) => ({ id: String(i), type: 'tap', key: `F${i}`, pad: null }))).map((n) => n.pad);
    expect(new Set(many.filter(Boolean)).size).toBe(16);
    expect(many.slice(16)).toEqual([null, null, null, null]);
  });
});

describe('a window', () => {
  let socket;
  function Window({ nodes = [], live = true }) {
    const canvas = useRef(null);
    usePad({ canvasRef: canvas, targetId: W, pkg: 'com.game', nodes, live, getFrame: () => ({ x: 0, y: 0, w: 1000, h: 500 }), getTouch: () => socket });
    return <canvas ref={canvas} />;
  }
  const A = { ...REST, b: 1 };
  beforeEach(() => {
    socket = touch();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  });

  it('without a layout sends the whole state; one that was never touched makes no controller on the phone', () => {
    const { rerender } = render(<Window />);
    rerender(<Window live={false} />);
    expect(socket.pad).not.toHaveBeenCalled();
    rerender(<Window />);
    act(() => drive(A));
    expect(socket.pad).toHaveBeenLastCalledWith(A);
  });

  it('that loses the focus lets go of everything and keeps the controller', () => {
    const { rerender } = render(<Window />);
    act(() => drive(A));
    rerender(<Window live={false} />);
    expect(socket.pad).toHaveBeenLastCalledWith(REST);
    expect(socket.padOff).not.toHaveBeenCalled();
    act(() => drive({ ...A, b: 3 }));
    expect(socket.pad).toHaveBeenCalledTimes(2);
  });

  it('that is told "denied" says so once and presses the layout from then on', () => {
    const toast = vi.spyOn(useSystemStore.getState(), 'pushToast').mockImplementation(() => {});
    render(<Window nodes={[{ ...FIRE, pad: null }]} />);
    act(() => drive(A));
    act(() => socket.onPadAnswer('denied'));
    expect(toast).toHaveBeenCalledTimes(1);
    expect(socket.padOff).toHaveBeenCalledTimes(1);
    act(() => drive({ ...REST, b: 2 }));
    expect(socket.pad).toHaveBeenCalledTimes(2);          // the press, and the letting go
  });

  it('with a layout presses its points; going away lifts them', () => {
    const { unmount } = render(<Window nodes={[FIRE]} />);
    act(() => drive(A));
    expect(socket.calls.map(([kind]) => kind)).toEqual(['down']);
    unmount();
    expect(socket.calls.map(([kind]) => kind)).toEqual(['down', 'up']);
    expect(socket.pad).not.toHaveBeenCalled();
  });

  it('the look finger is lifted where the stick left it: it never comes and goes without a move, which would be a tap', () => {
    vi.useFakeTimers();
    try {
      render(<Window nodes={[LOOK]} />);
      act(() => drive({ ...REST, rx: 1 }));
      act(() => { vi.advanceTimersByTime(300); });
      act(() => drive(REST));
      act(() => { vi.advanceTimersByTime(600); });
      const kinds = socket.calls.map(([kind]) => kind);
      expect(kinds[0]).toBe('down');
      expect(kinds.at(-1)).toBe('up');
      kinds.forEach((kind, i) => { if (kind === 'down') expect(kinds[i + 1]).toBe('move'); });
    } finally {
      vi.useRealTimers();
    }
  });

  it('that is behind another program hears nothing', () => {
    document.hasFocus.mockReturnValue(false);
    render(<Window />);
    act(() => drive(A));
    expect(socket.pad).not.toHaveBeenCalled();
  });

  it('"off" is off', () => {
    useKeymapStore.setState({ padChoice: { 'com.game': 'off' } });
    render(<Window nodes={[FIRE]} />);
    act(() => drive(A));
    expect(socket.pad).not.toHaveBeenCalled();
    expect(socket.calls).toEqual([]);
  });

  it('says that a controller came and went', () => {
    const toast = vi.spyOn(useSystemStore.getState(), 'pushToast').mockImplementation(() => {});
    render(<Window />);
    act(() => usePadStore.setState({ connected: { id: 'x', brand: 'xbox', name: 'Xbox' } }));
    act(() => usePadStore.setState({ connected: null }));
    expect(toast.mock.calls.map(([text]) => text)).toEqual(['Xbox kolu bağlandı', 'Xbox kolunun bağlantısı kesildi']);
  });
});

describe('the reader', () => {
  it('looks at a real controller every frame while somebody listens, and not at all otherwise', () => {
    let next;
    const ask = vi.fn((f) => { next = f; return 7; });
    vi.stubGlobal('requestAnimationFrame', ask);
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const pads = [raw()];
    vi.stubGlobal('navigator', { getGamepads: () => pads });
    const seen = vi.fn();
    const stop = subscribePad(seen);
    next();
    expect(seen).not.toHaveBeenCalled();
    pads[0] = raw({ pressed: [0] });
    next();
    expect(seen).toHaveBeenCalledWith({ ...REST, b: 1 }, REST);
    expect(usePadStore.getState()).toMatchObject({ hand: 'pad', connected: { name: 'Xbox' } });
    stop();
    expect(cancelAnimationFrame).toHaveBeenCalledWith(7);
  });
});

describe('the drawn controller', () => {
  const open = () => {
    setVirtual(true);
    render(<VirtualPad />);
  };
  const button = (name) => document.querySelector(`[data-pad="${name}"]`);

  it('is there only when it is asked for, and closing it lets go of everything', () => {
    render(<VirtualPad />);
    expect(screen.queryByTestId('virtual-pad')).toBeNull();
    act(() => setVirtual(true));
    fireEvent.pointerDown(button('PadA'), { button: 0 });
    expect(padState().b).toBe(1);
    act(() => setVirtual(false));
    expect(padState()).toEqual(REST);
  });

  it('a press is a press; a right click holds until the next click, so two buttons can be down with one mouse', () => {
    open();
    fireEvent.pointerDown(button('PadLT'), { button: 2 });
    fireEvent.pointerUp(window);
    fireEvent.pointerDown(button('PadA'), { button: 0 });
    expect(padState()).toMatchObject({ b: bit('PadLT', 'PadA'), lt: 1 });
    expect(button('PadA').dataset.lit).toBe('true');
    fireEvent.pointerUp(window);
    expect(padState().b).toBe(bit('PadLT'));
    fireEvent.pointerDown(button('PadLT'), { button: 0 });
    expect(padState()).toEqual(REST);
  });

  it('a stick follows the mouse up to its edge and springs back; with the right button it stays', () => {
    open();
    const knob = document.querySelector('[data-stick="left"]');
    knob.getBoundingClientRect = () => ({ left: 0, top: 0, width: 64, height: 64 });
    fireEvent.pointerDown(knob, { button: 0, clientX: 32, clientY: 32 });
    fireEvent.pointerMove(window, { clientX: 132, clientY: 32 });
    expect(padState()).toMatchObject({ x: 1, y: 0 });
    fireEvent.pointerUp(window);
    expect(padState()).toEqual(REST);
    fireEvent.pointerDown(knob, { button: 2, clientX: 32, clientY: 32 });
    fireEvent.pointerMove(window, { clientX: 32, clientY: 8 });
    fireEvent.pointerUp(window);
    expect(padState()).toMatchObject({ x: 0, y: -1 });
    fireEvent.pointerDown(knob, { button: 0, clientX: 32, clientY: 32 });
    fireEvent.pointerUp(window);
    expect(padState()).toEqual(REST);
  });
});
