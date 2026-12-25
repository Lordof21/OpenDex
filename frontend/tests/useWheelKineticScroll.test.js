import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useWheelKineticScroll } from '../src/window/useWheelKineticScroll.js';

describe('useWheelKineticScroll — Touch resistance & Momentum cancellation', () => {
  let canvas;
  let canvasRef;
  let touchRef;
  let getDeviceCoords;

  beforeEach(() => {
    canvas = document.createElement('canvas');
    canvasRef = { current: canvas };
    touchRef = {
      current: {
        scroll: vi.fn(),
        down: vi.fn(),
        move: vi.fn(),
        up: vi.fn(),
        releaseAll: vi.fn(),
        pinch: vi.fn(),
        pinchEnd: vi.fn(),
      },
    };
    getDeviceCoords = vi.fn(() => ({ x: 100, y: 200 }));
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      return setTimeout(() => cb(performance.now()), 16);
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      clearTimeout(id);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('pointerdown on canvas immediately cancels active kinetic scroll momentum', () => {
    renderHook(() =>
      useWheelKineticScroll({
        canvasRef,
        touchRef,
        getDeviceCoords,
        backTargetId: 'win-1',
        active: true,
      })
    );

    // Trigger a wheel event to start momentum
    const wheelEvent = new Event('wheel', { bubbles: true, cancelable: true });
    wheelEvent.deltaX = 0;
    wheelEvent.deltaY = 100;
    canvas.dispatchEvent(wheelEvent);

    // User touches or clicks the canvas
    const pointerDownEvent = new Event('pointerdown', { bubbles: true, cancelable: true });
    canvas.dispatchEvent(pointerDownEvent);

    expect(window.cancelAnimationFrame).toHaveBeenCalled();
  });

  it('touchstart and mousedown on canvas also immediately cancel active kinetic momentum', () => {
    renderHook(() =>
      useWheelKineticScroll({
        canvasRef,
        touchRef,
        getDeviceCoords,
        backTargetId: 'win-1',
        active: true,
      })
    );

    const wheelEvent = new Event('wheel', { bubbles: true, cancelable: true });
    wheelEvent.deltaX = 0;
    wheelEvent.deltaY = 100;
    canvas.dispatchEvent(wheelEvent);

    const touchStartEvent = new Event('touchstart', { bubbles: true, cancelable: true });
    canvas.dispatchEvent(touchStartEvent);

    expect(window.cancelAnimationFrame).toHaveBeenCalled();
  });

  it('cancels kinetic scroll momentum on unmount', () => {
    const { unmount } = renderHook(() =>
      useWheelKineticScroll({
        canvasRef,
        touchRef,
        getDeviceCoords,
        backTargetId: 'win-1',
        active: true,
      })
    );

    const wheelEvent = new Event('wheel', { bubbles: true, cancelable: true });
    wheelEvent.deltaX = 0;
    wheelEvent.deltaY = 100;
    canvas.dispatchEvent(wheelEvent);

    unmount();
    expect(window.cancelAnimationFrame).toHaveBeenCalled();
  });

  it('performs native Android two-finger pinch-to-zoom on laptop touchpad pinch (ctrlKey wheel)', () => {
    vi.useFakeTimers();
    renderHook(() =>
      useWheelKineticScroll({
        canvasRef,
        touchRef,
        getDeviceCoords,
        backTargetId: 'win-1',
        active: true,
        deviceH: 1080,
        deviceW: 1920,
      })
    );

    // Initial pinch spread (zoom in: deltaY < 0 with ctrlKey = true)
    const pinchStart = new Event('wheel', { bubbles: true, cancelable: true });
    pinchStart.ctrlKey = true;
    pinchStart.deltaX = 0;
    pinchStart.deltaY = -25;
    canvas.dispatchEvent(pinchStart);

    const pinchMove = new Event('wheel', { bubbles: true, cancelable: true });
    pinchMove.ctrlKey = true;
    pinchMove.deltaX = 0;
    pinchMove.deltaY = -10;
    canvas.dispatchEvent(pinchMove);

    // One pinch with its whole way; the backend holds the fingers. A notch of a real wheel (-25 at most counts) does not leap.
    const [first, second] = touchRef.current.pinch.mock.calls;
    expect([first[0], first[1], first[2]]).toEqual([second[0], 100, 200]);
    expect([first[4], second[4]]).toEqual([0.25, 0.35]);
    expect(touchRef.current.pinchEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(150);
    expect(touchRef.current.pinchEnd).toHaveBeenCalledTimes(1);

    vi.useRealTimers();
  });

  it('scrolls precision touchpad events directly without multiplying synthetic inertia', () => {
    renderHook(() =>
      useWheelKineticScroll({
        canvasRef,
        touchRef,
        getDeviceCoords,
        backTargetId: 'win-1',
        active: true,
        deviceH: 2400,
      })
    );

    const trackpadScroll = new Event('wheel', { bubbles: true, cancelable: true });
    trackpadScroll.deltaMode = 0;
    trackpadScroll.deltaX = 0;
    trackpadScroll.deltaY = 8.5; // continuous non-integer trackpad delta
    canvas.dispatchEvent(trackpadScroll);

    // Immediate direct scroll injection
    expect(touchRef.current.scroll).toHaveBeenCalledWith(100, 200, expect.any(Number), expect.any(Number));

    // The stroke gets fast: a step as large as a wheel's is still the touchpad, and is not cut down.
    const fast = new Event('wheel', { bubbles: true, cancelable: true });
    Object.assign(fast, { deltaMode: 0, deltaX: 0, deltaY: 200 });
    canvas.dispatchEvent(fast);
    expect(touchRef.current.scroll).toHaveBeenCalledTimes(2);
    const [[, , , slow], [, , , quick]] = touchRef.current.scroll.mock.calls;
    expect(quick / slow).toBeCloseTo(200 / 8.5, 3);
  });
});


// ── Ctrl + tekerlek: fare ucunda yakınlaştırma / uzaklaştırma (oyun kipi dışında) ───────────────────────────────────────────────
describe('useWheelKineticScroll — Ctrl + tekerlek', () => {
  let canvas;
  let touchRef;

  beforeEach(() => {
    vi.useFakeTimers();
    canvas = document.createElement('canvas');
    touchRef = { current: { scroll: vi.fn(), down: vi.fn(), move: vi.fn(), up: vi.fn(), releaseAll: vi.fn(), pinch: vi.fn(), pinchEnd: vi.fn() } };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const wheel = (init) => {
    const e = new Event('wheel', { bubbles: true, cancelable: true });
    Object.assign(e, { deltaX: 0, deltaY: -30, ctrlKey: true, ...init });
    canvas.dispatchEvent(e);
    return e;
  };
  const mount = (extra = {}, coords = () => ({ x: 800, y: 500 })) =>
    renderHook(() => useWheelKineticScroll({
      canvasRef: { current: canvas }, touchRef, getDeviceCoords: coords, backTargetId: 'w', active: true, deviceH: 1080, deviceW: 1920, ...extra,
    }));

  it('oyun kipinde Ctrl + tekerlek yakınlaştırmaz: parmak basılmaz, tekerlek normal kaydırma olur', () => {
    mount({ shouldSkipPinch: () => true });
    const e = wheel({ deltaY: 100 });
    expect(touchRef.current.pinch).not.toHaveBeenCalled();
    expect(touchRef.current.scroll).toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(true);                // sayfa/arayüz yakınlaşması da tetiklenmez
  });

  it('oyun kipi kapalıyken (varsayılan) yakınlaştırır', () => {
    mount({ shouldSkipPinch: () => false });
    wheel();
    expect(touchRef.current.pinch).toHaveBeenCalledWith(expect.any(Number), 800, 500, expect.any(Number), 0.25);
  });
});
