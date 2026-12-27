import { useEffect, useRef } from 'react';
import { computeScrollFromWheelDelta, computeAdaptiveUnitsPerTick } from '../input/touchInject.js';
import { scaleOf } from './usePadAim.js';
import { useWindowStore } from './windowStore.js';

const PINCH_REST_MS = 150;      // a pinch that says nothing for this long is over
const PAD_REST_MS = 80;         // and a stroke on a touchpad
const LOG_PER_DELTA = 0.01;     // Chromium: a pinch by the factor f comes as deltaY = -100 * ln(f)
const MOST_PER_EVENT = 0.25;    // one notch of a real wheel with Ctrl says 100 at once
let pinches = 0;

// Mobile kinetic-inertia wheel scroll, laptop touchpad pinch-to-zoom
// (ctrlKey wheel; the backend lays the two fingers on the app), and 2-finger-tap/right-click -> Android Back, wired as a
// single non-passive (preventDefault) 'wheel' listener.
// Height-adaptive scroll calibration ensures stable, jump-free scrolling across phone, tablet, and DeX dimensions.
export function useWheelKineticScroll({
  canvasRef,
  touchRef,
  getDeviceCoords,
  backTargetId,
  deviceH,
  deviceW,
  active = true,
  shouldSkip,
  inGame,   // () → true while a key layout is on: Ctrl frees the mouse there (no zoom), and the right button belongs to the game
  deps = [],
}) {
  const kineticRef = useRef({ vx: 0, vy: 0, x: 0, y: 0, raf: null });
  const pinchRef = useRef({ active: false, timer: null, id: 0, log: 0 });
  const padUntilRef = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !active) return undefined;

    const stopKinetic = () => {
      const k = kineticRef.current;
      if (k.raf) {
        cancelAnimationFrame(k.raf);
        k.raf = null;
      }
      k.vx = 0;
      k.vy = 0;
    };

    const stopPinch = () => {
      const pr = pinchRef.current;
      if (pr.timer) {
        clearTimeout(pr.timer);
        pr.timer = null;
      }
      if (pr.active) {
        pr.active = false;
        touchRef.current?.pinchEnd();
      }
    };

    const handlePointerDown = () => {
      stopKinetic();
      stopPinch();
    };

    const handleWheel = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (shouldSkip?.()) return;

      const rect = canvas.getBoundingClientRect();
      const p = getDeviceCoords(e, canvas, rect);

      // Laptop Touchpad Pinch-to-Zoom (browser emits wheel event with ctrlKey=true on pinch or Ctrl+wheel).
      // In game mode Ctrl is the key that frees the mouse: scrolling with it held is a scroll (a game menu), never a zoom.
      if (e.ctrlKey && !inGame?.()) {
        stopKinetic();

        const pr = pinchRef.current;
        if (pr.timer) {
          clearTimeout(pr.timer);
          pr.timer = null;
        }

        if (!pr.active) {
          pr.active = true;
          pr.id = ++pinches;
          pr.log = 0;
        }
        pr.log += Math.max(-MOST_PER_EVENT, Math.min(MOST_PER_EVENT, -e.deltaY * LOG_PER_DELTA));
        touchRef.current?.pinch(pr.id, p.x, p.y, scaleOf(canvas, getDeviceCoords), pr.log);

        // Debounce timer to release fingers once pinch gesture stops
        pr.timer = setTimeout(() => {
          stopPinch();
        }, PINCH_REST_MS);
        return;
      }

      // Normal scroll event arrived: terminate any active pinch cleanly
      stopPinch();

      const k = kineticRef.current;
      k.x = p.x;
      k.y = p.y;

      const effectiveDeviceH = deviceH || canvas.height || 1080;
      const unitsPerTick = computeAdaptiveUnitsPerTick(effectiveDeviceH, rect.height);

      // Detect precision trackpad scrolling (small continuous pixel deltas)
      // vs physical mouse wheel (discrete detent clicks like +/-100, +/-120)
      // A fast stroke has steps as large as a wheel's: what has begun as a touchpad stays one until it rests.
      const isSmall = Math.abs(e.deltaY) < 60 && (!Number.isInteger(e.deltaY) || Math.abs(e.deltaY) < 35);
      const now = performance.now();
      const isTrackpad = e.deltaMode === 0 && (isSmall || now < padUntilRef.current);

      if (isTrackpad) {
        // Trackpad already has physical momentum and emits 60-120 continuous events/sec.
        // Send directly without compounding synthetic RAF inertia!
        stopKinetic();
        padUntilRef.current = now + PAD_REST_MS;
        const { hscroll, vscroll } = computeScrollFromWheelDelta(e.deltaX, e.deltaY, unitsPerTick * 1.15);
        touchRef.current?.scroll(p.x, p.y, hscroll, vscroll);
        return;
      }

      // Physical mouse wheel: clamp single-tick delta to avoid huge sudden spikes
      const deltaX = Math.max(-120, Math.min(120, e.deltaX));
      const deltaY = Math.max(-120, Math.min(120, e.deltaY));

      const { hscroll, vscroll } = computeScrollFromWheelDelta(deltaX, deltaY, unitsPerTick);

      // Smooth multi-frame glide physics:
      // 1) Instant tactile nudge (20%) ensures 0ms latency perception without jarring step jumps
      const initialStep = 0.20;
      touchRef.current?.scroll(p.x, p.y, hscroll * initialStep, vscroll * initialStep);

      // 2) Remaining momentum (80%) seamlessly glides across ~180ms with natural exponential easing
      const momentumShare = 0.80;
      k.vx = Math.max(-0.35, Math.min(0.35, k.vx * 0.45 + hscroll * momentumShare));
      k.vy = Math.max(-0.35, Math.min(0.35, k.vy * 0.45 + vscroll * momentumShare));

      if (!k.raf) {
        let lastTime = performance.now();
        const step = (now) => {
          const dt = Math.min(32, Math.max(8, now - lastTime)) / 16.67;
          lastTime = now;

          if (Math.abs(k.vx) > 0.003 || Math.abs(k.vy) > 0.003) {
            const stepFactor = 0.20 * dt;
            touchRef.current?.scroll(k.x, k.y, k.vx * stepFactor, k.vy * stepFactor);
            // Silky exponential decay curve: friction = 0.80 per 60Hz frame
            const decay = Math.pow(0.80, dt);
            k.vx *= decay;
            k.vy *= decay;
            k.raf = requestAnimationFrame(step);
          } else {
            stopKinetic();
          }
        };
        k.raf = requestAnimationFrame(step);
      }
    };

    const handleContextMenu = (e) => {
      e.preventDefault();
      stopKinetic();
      stopPinch();
      // In a game the right button aims or shoots; a Back on top of it would ask "leave the game?". With Ctrl held the mouse is free.
      if (canvas.ownerDocument.pointerLockElement === canvas || (inGame?.() && !e.ctrlKey)) return;
      // Laptop Touchpad 2-finger tap or right click triggers Android Back / Context action
      useWindowStore.getState().handleAndroidBack(backTargetId);
    };

    const onBlur = () => {
      stopKinetic();
      stopPinch();
    };

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    canvas.addEventListener('pointerdown', handlePointerDown, { passive: true });
    canvas.addEventListener('touchstart', handlePointerDown, { passive: true });
    canvas.addEventListener('mousedown', handlePointerDown, { passive: true });
    canvas.addEventListener('contextmenu', handleContextMenu);
    window.addEventListener('blur', onBlur);
    return () => {
      canvas.removeEventListener('wheel', handleWheel);
      canvas.removeEventListener('pointerdown', handlePointerDown);
      canvas.removeEventListener('touchstart', handlePointerDown);
      canvas.removeEventListener('mousedown', handlePointerDown);
      canvas.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('blur', onBlur);
      stopKinetic();
      stopPinch();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
