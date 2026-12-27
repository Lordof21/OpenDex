// Where the mouse pointer is, for the phone app's touchpad.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { WindowTouchSocket } from '../src/input/touchInject.js';
import { usePadAim } from '../src/window/usePadAim.js';

const canvas = document.createElement('canvas');
canvas.getBoundingClientRect = () => ({ left: 100, top: 50, width: 800, height: 400 });
const touch = { aim: vi.fn(), aimOff: vi.fn() };
const toPhone = ({ clientX, clientY }) => ({ x: (clientX - 100) * 2, y: (clientY - 50) * 2 });
const point = (type, clientX = 0, clientY = 0) => canvas.dispatchEvent(Object.assign(new Event(type), { clientX, clientY, pointerType: 'mouse' }));
const mount = (props = {}) => renderHook((now) => usePadAim({
  canvasRef: { current: canvas }, touchRef: { current: touch }, getDeviceCoords: toPhone, enabled: true, ...now,
}), { initialProps: props });

beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); });
afterEach(() => vi.useRealTimers());

it('tells the first place at once, the last one soon after, and that the pointer has left', () => {
  mount();
  point('pointermove', 200, 100);
  expect(touch.aim).toHaveBeenLastCalledWith(200, 100, 2);
  for (let x = 201; x <= 300; x += 1) point('pointermove', x, 100);
  expect(touch.aim).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(40);
  expect(touch.aim).toHaveBeenCalledTimes(2);
  expect(touch.aim).toHaveBeenLastCalledWith(400, 100, 2);
  point('pointermove', 310, 100);
  point('pointerleave');
  vi.advanceTimersByTime(100);
  expect(touch.aim).toHaveBeenCalledTimes(2);
  expect(touch.aimOff).toHaveBeenCalledTimes(1);
});

it('a game takes the pointer: nothing is aimed at any more', () => {
  const { rerender } = mount();
  point('pointermove', 200, 100);
  rerender({ enabled: false });
  expect(touch.aimOff).toHaveBeenCalledTimes(1);
  point('pointermove', 220, 100);
  expect(touch.aim).toHaveBeenCalledTimes(1);
});

it('comes back by itself where the pointer still rests, and not where it has left', () => {
  const { rerender } = mount();
  const hovered = vi.spyOn(canvas, 'matches').mockReturnValue(true);
  point('pointermove', 200, 100);
  rerender({ enabled: false });
  rerender({ enabled: true });
  expect(touch.aim).toHaveBeenCalledTimes(2);
  expect(touch.aim).toHaveBeenLastCalledWith(200, 100, 2);
  rerender({ enabled: false });
  hovered.mockReturnValue(false);
  rerender({ enabled: true });
  expect(touch.aim).toHaveBeenCalledTimes(2);
  hovered.mockRestore();
});

it('a connection that comes back is told where the pointer rests', () => {
  const made = [];
  vi.stubGlobal('WebSocket', Object.assign(function Fake() { this.readyState = 1; this.send = vi.fn(); this.close = vi.fn(); made.push(this); }, { OPEN: 1, CONNECTING: 0, CLOSED: 3 }));
  const socket = new WindowTouchSocket('w1').connect();
  made[0].onopen();
  expect(made[0].send).not.toHaveBeenCalled();
  socket.aim(10, 20, 2);
  made[0].onclose({});
  vi.advanceTimersByTime(300);
  made[1].onopen();
  expect(JSON.parse(made[1].send.mock.calls[0][0])).toEqual({ type: 'aim', x: 10, y: 20, s: 2 });
  socket.aimOff();
  made[1].onclose({});
  vi.advanceTimersByTime(300);
  made[2].onopen();
  expect(made[2].send).not.toHaveBeenCalled();
  socket.destroy();
  vi.unstubAllGlobals();
});
