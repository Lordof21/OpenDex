// The life of a per-window WebSocket (video, touch): open it, and when it drops open it again — at once after an ordinary drop,
// with a growing pause (1 s → 8 s) while the backend answers 4404 "no such window session" or the socket cannot even be made.
// The owner object keeps its own `ws`, `reconnectTimer`, `destroyed` and `connect()` (tests read and replace `owner.ws`).

import { wsProtocols } from './apiToken.js';

const MAX_RETRY_MS = 8000;
const growRetry = (prevMs) => (prevMs ? Math.min(MAX_RETRY_MS, prevMs * 2) : 1000);

/**
 * Opens `url` for `owner` unless it already has an open / opening socket. `quickRetryMs`: the pause after an ordinary drop.
 * `onOpen()` (every time), `onMessage(event)`, `onClosed()` (before the retry is planned).
 */
export function openSocket(owner, url, { binary = false, quickRetryMs, onOpen = null, onMessage = null, onClosed = null }) {
  if (owner.destroyed) return;
  clearTimeout(owner.reconnectTimer);
  owner.reconnectTimer = null;
  if (owner.ws && (owner.ws.readyState === WebSocket.OPEN || owner.ws.readyState === WebSocket.CONNECTING)) return;

  const retry = (ms) => {
    if (owner.destroyed) return;
    owner._retryMs = ms;
    owner.reconnectTimer = setTimeout(() => owner.connect(), ms);
  };
  try {
    const ws = new WebSocket(url, wsProtocols());
    if (binary) ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      owner._retryMs = 0;
      onOpen?.();
    };
    if (onMessage) ws.onmessage = onMessage;
    ws.onclose = (ev) => {
      owner.ws = null;
      onClosed?.();
      retry(ev?.code === 4404 ? growRetry(owner._retryMs) : quickRetryMs);
    };
    owner.ws = ws;
  } catch {
    retry(growRetry(owner._retryMs));
  }
}

/** Stops the retries and closes the socket without any of its handlers firing (a socket still opening closes once it opens). */
export function closeSocket(owner) {
  clearTimeout(owner.reconnectTimer);
  owner.reconnectTimer = null;
  const ws = owner.ws;
  owner.ws = null;
  if (!ws) return;
  ws.onopen = null;
  ws.onmessage = null;
  ws.onerror = null;
  ws.onclose = null;
  if (ws.readyState === WebSocket.OPEN) ws.close();
  else if (ws.readyState === WebSocket.CONNECTING) ws.onopen = () => { try { ws.close(); } catch { /* already gone */ } };
}
