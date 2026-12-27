// Touch injection client — mirrors backend touch_control.py.
//
// Transport: one persistent /ws/input/{window_id} WebSocket per window
// (WindowTouchSocket below), not a REST call per gesture. The previous REST
// design buffered an entire drag path locally and POSTed it only on
// pointer-up, so the phone showed nothing until AFTER the user released the
// mouse, then replayed the whole thing with artificial delays — every drag
// looked like one delayed jump instead of live motion ("endpoint gibi
// gidiyor"). Streaming down/move/up over an open socket the instant each one
// happens reproduces genuine touchscreen timing, so Android's own gesture
// detector distinguishes tap/long-press/drag itself — no client-side
// heldMs/long_press_first bookkeeping needed.

import { closeSocket, openSocket } from '../lib/socketLife.js';
import { wsUrl } from '../lib/api.js';

/**
 * Canvas click → device pixel coordinates.
 *
 * The canvas is displayed with object-contain, so the video is letterboxed
 * inside the element when aspects differ — mapping against the raw element
 * rect would skew every tap. We compute the actual contain-fit video box and
 * map within it (clicks in the letterbox bars clamp to the nearest edge).
 */
export function mapClickToDeviceCoords(clickX, clickY, canvasRect, deviceW, deviceH, fitMode = 'object-fill') {
  if (fitMode === 'object-fill') {
    const rx = (clickX - canvasRect.left) / canvasRect.width;
    const ry = (clickY - canvasRect.top) / canvasRect.height;
    return {
      x: Math.max(0, Math.min(deviceW, Math.round(rx * deviceW))),
      y: Math.max(0, Math.min(deviceH, Math.round(ry * deviceH))),
    };
  }

  const rectAspect = canvasRect.width / canvasRect.height;
  const videoAspect = deviceW / deviceH;
  let videoW, videoH, offsetX, offsetY;

  if (fitMode === 'object-cover') {
    if (rectAspect > videoAspect) {
      videoW = canvasRect.width;
      videoH = videoW / videoAspect;
      offsetX = 0;
      offsetY = (canvasRect.height - videoH) / 2;
    } else {
      videoH = canvasRect.height;
      videoW = videoH * videoAspect;
      offsetX = (canvasRect.width - videoW) / 2;
      offsetY = 0;
    }
  } else {
    // object-contain (letterbox)
    if (rectAspect > videoAspect) {
      videoH = canvasRect.height;
      videoW = videoH * videoAspect;
      offsetX = (canvasRect.width - videoW) / 2;
      offsetY = 0;
    } else {
      videoW = canvasRect.width;
      videoH = videoW / videoAspect;
      offsetX = 0;
      offsetY = (canvasRect.height - videoH) / 2;
    }
  }

  const rx = (clickX - canvasRect.left - offsetX) / videoW;
  const ry = (clickY - canvasRect.top - offsetY) / videoH;
  return {
    x: Math.max(0, Math.min(deviceW, Math.round(rx * deviceW))),
    y: Math.max(0, Math.min(deviceH, Math.round(ry * deviceH))),
  };
}

/**
 * Converts accumulated wheel deltas into a scroll pulse in [-1, 1].
 *
 * Android's AXIS_VSCROLL/HSCROLL treat 1.0 as one full wheel "detent," which
 * most views scroll a large amount for — often close to a full screen.
 * Dividing by a small unit size (matching a browser's one-notch deltaY of
 * ~100-120) sent an almost-maximum pulse for every gentle notch, and
 * continuous trackpad motion saturated to the clamp just as easily — every
 * send was effectively "one full detent," repeated many times a second,
 * which is what made scrolling overshoot far past the intended amount.
 * `unitsPerTick` is deliberately much larger than one notch so a single click
 * of the wheel becomes a gentle nudge instead of a maximum-strength pulse.
 */
export function computeScrollFromWheelDelta(accumulatedDeltaX, accumulatedDeltaY, unitsPerTick) {
  // `0 - x` (not unary `-x`) so a zero delta yields +0, never -0.
  const vscroll = Math.max(-1, Math.min(1, (0 - accumulatedDeltaY) / unitsPerTick));
  const hscroll = Math.max(-1, Math.min(1, (0 - accumulatedDeltaX) / unitsPerTick));
  return { hscroll, vscroll };
}

/**
 * Height-adaptive scroll divisor.
 *
 * Scales unitsPerTick dynamically based on display pixel height and viewport
 * height across phone, tablet, and DeX dimensions.
 *
 * Taller phone screens / smaller viewports get appropriately damped, controlled
 * scroll steps that prevent sudden page jumps ("fazla atlayışlar"), while
 * widescreen DeX / tablet displays remain snappy and responsive.
 */
export function computeAdaptiveUnitsPerTick(deviceH, viewportH) {
  const h = Number(deviceH) || (viewportH ? Number(viewportH) * (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1) : 1080);
  const vh = Number(viewportH) || 720;

  const baseUnits = 700;
  // Damped scaling based on display pixel height (phone 2400+, tablet 1600+, DeX 1080)
  const heightRatio = Math.max(0.6, Math.min(2.5, h / 1080));
  const viewportRatio = Math.max(0.65, Math.min(1.6, vh / 720));

  return Math.round(baseUnits * Math.sqrt(heightRatio) * (1 / Math.sqrt(viewportRatio)));
}

// A hover is dropped while this much is still waiting to be sent on the socket (about sixty positions).
const HOVER_MAX_BUFFERED_BYTES = 4096;

/** One persistent input channel per open window (mirrors WindowVideoDecoder's
 * per-window WebSocket lifecycle). Messages are dropped silently while the
 * socket isn't open (window frozen/closing) — matching the old REST path's
 * "409 on a control-less session" being a harmless no-op from the UI's
 * perspective. */
export class WindowTouchSocket {
  constructor(windowId) {
    this.windowId = windowId;
    this.ws = null;
    this.destroyed = false;
    this.reconnectTimer = null;
    this._aim = null;
  }

  connect() {
    openSocket(this, wsUrl(`/ws/input/${this.windowId}`), {
      quickRetryMs: 300,
      // The backend forgot it with the old socket, and a pointer that rests would not tell it again.
      onOpen: () => { if (this._aim) this._tell(this._aim); },
      onMessage: (event) => {
        try {
          const { pad } = JSON.parse(event.data);
          if (pad) this.onPadAnswer?.(pad);
        } catch { /* not for us */ }
      },
    });
    return this;
  }

  _send(message) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    } else {
      if (!this.destroyed && (!this.ws || this.ws.readyState === WebSocket.CLOSED)) {
        this.connect();
      }
      console.warn(`[OpenDeX:TOUCH-SOCKET ⚠️] Dropped ${message.type} event (socket readyState=${this.ws?.readyState ?? 'null'}) for window ${this.windowId}`); // never the message: it may carry pasted text
    }
  }

  down(x, y, pointerId = 0) {
    const payload = { type: 'down', x, y };
    if (pointerId) payload.pointer_id = pointerId;
    this._send(payload);
  }

  move(x, y, pointerId = 0) {
    const payload = { type: 'move', x, y };
    if (pointerId) payload.pointer_id = pointerId;
    this._send(payload);
  }

  up(x, y, pointerId = 0) {
    const payload = { type: 'up', x, y };
    if (pointerId) payload.pointer_id = pointerId;
    this._send(payload);
  }

  /**
   * The mouse pointer resting over (x, y) — see hoverInject.js. Best effort and silent: a hover that cannot go now is worth
   * nothing a moment later, so it is not logged when the socket is closed, never reconnects the socket by itself and is
   * dropped (not queued) while the socket is backed up behind touches or the network.
   */
  hover(x, y) {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > HOVER_MAX_BUFFERED_BYTES) return;
    ws.send(JSON.stringify({ type: 'hover', x, y }));
  }

  /** Quietly, like a hover: news that cannot go now is worth nothing a moment later. */
  _tell(message) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  /** The mouse pointer is over this window's picture, at (x, y); `scale`: phone pixels in one CSS pixel. The touchpad of the phone app
   *  puts its fingers there (backend app/input/pad_hand.py). */
  aim(x, y, scale) {
    this._aim = { type: 'aim', x, y, s: scale };
    this._tell(this._aim);
  }

  aimOff() {
    this._aim = null;
    this._tell({ type: 'aim_off' });
  }

  /** A pinch around (x, y). `log`: the logarithm of how much larger, since pinch number `gesture` began. The backend holds the fingers. */
  pinch(gesture, x, y, scale, log) {
    this._send({ type: 'pinch', g: gesture, x, y, s: scale, log });
  }

  pinchEnd() {
    this._tell({ type: 'pinch_end' });
  }

  /** The whole state of the game controller (gamepad/padModel.js). The phone's answer to the first one comes to `onPadAnswer`. */
  pad(state) {
    this._tell({ type: 'pad', ...state });
  }

  padOff() {
    this._tell({ type: 'pad_off' });
  }

  scroll(x, y, hscroll, vscroll) {
    this._send({ type: 'scroll', x, y, hscroll, vscroll });
  }

  sendClipboard(text, paste = true) {
    this._send({ type: 'clipboard', text, paste });
  }

  /**
   * Whatever finger this window still holds down on the phone is lifted. Called when input can no longer reach the
   * page (window blur, hidden tab, focus moved to another window, frozen, closing): the matching `up` would never
   * arrive and Android keeps a pressed pointer for ever — a game character that keeps walking, a list that keeps
   * being dragged. Silent when the socket is not open: a closed connection lifts the finger on the backend by itself.
   */
  releaseAll() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'release_all' }));
    }
  }

  destroy() {
    this.destroyed = true;
    closeSocket(this);
  }
}
