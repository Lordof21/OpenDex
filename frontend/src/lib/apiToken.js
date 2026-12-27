// The backend's bearer token (backend/app/api/auth.py): every /api call and every WebSocket presents it.
//
// Where it comes from, in order — never over plain HTTP in the desktop build:
//   1. the build/dev define `__OPENDEX_DEV_TOKEN__` (vite.config.js reads ~/.opendex/api-token for `npm run dev`),
//   2. the Tauri shell's `api_token` command (reads the same file the backend wrote, 0600) — kept only after whoever
//      listens on the port has proved it knows it too (another program holding 8710 gets nothing),
//   3. GET /api/auth/bootstrap — only where the backend enables it (nginx/Docker UI), answered to our origins only.
// This module is deliberately separate from api.js so components can build authenticated <img> and WebSocket URLs
// while tests keep mocking api.js alone.

import { hmacSha256Hex } from './hmac.js';
import { inTauri } from './isTauri.js';

export const BASE = 'http://127.0.0.1:8710';
export const WS_BASE = 'ws://127.0.0.1:8710';

let token = null;
let pending = null;
let untrusted = false;

/** True once something answered on the backend's port and could not prove it is our backend. */
export const isBackendUntrusted = () => untrusted;

export function getApiToken() {
  return token;
}

/** Tests and the boot sequence set it directly; null forgets it. */
export function setApiToken(value) {
  token = value || null;
  untrusted = false;
}

function fromBuild() {
  // eslint-disable-next-line no-undef
  const built = typeof __OPENDEX_DEV_TOKEN__ !== 'undefined' ? __OPENDEX_DEV_TOKEN__ : null;
  return built || import.meta.env?.VITE_OPENDEX_API_TOKEN || null;
}

const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

/** Challenge–response (backend/app/api/auth.py). A backend that is not up yet throws: not a verdict, asked again later. */
async function backendKnows(secret) {
  const nonce = hex(crypto.getRandomValues(new Uint8Array(32)));
  const res = await fetch(`${BASE}/api/auth/challenge?nonce=${nonce}`);
  const body = res.ok ? await res.json().catch(() => null) : null;
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', text.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = hex(await crypto.subtle.sign('HMAC', key, text.encode(`opendex-backend:${nonce}`)));
  untrusted = body?.proof !== expected;
  return !untrusted;
}

async function fromTauri() {
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const value = await invoke('api_token');
    return typeof value === 'string' && value && (await backendKnows(value)) ? value : null;
  } catch {
    return null;
  }
}

async function fromBootstrap() {
  try {
    const res = await fetch(`${BASE}/api/auth/bootstrap`);
    if (!res.ok) return null;
    const body = await res.json();
    return typeof body?.token === 'string' && body.token ? body.token : null;
  } catch {
    return null;
  }
}

/** Resolves the token once (cached); `force` re-reads every source after a 401. */
export async function ensureApiToken({ force = false } = {}) {
  if (token && !force) return token;
  if (pending) return pending;
  pending = (async () => {
    let found = fromBuild();
    // Never both: the desktop shell takes no key over HTTP, least of all from a listener that just failed the proof.
    if (!found && inTauri()) found = await fromTauri();
    else if (!found && import.meta.env?.MODE !== 'test') found = await fromBootstrap();
    if (found) token = found;
    return token;
  })().finally(() => {
    pending = null;
  });
  return pending;
}

export function authHeaders() {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

const SIGNED_FOR_S = 12 * 3600;
let signed = { token: null, expires: 0, urls: new Map() };

/**
 * The full address of a GET for <img> and <video>, which cannot send a header: it carries a signature that opens this one address for
 * 12 to 24 hours, never the token. The same path gives the same address for half a day, so the browser's cache keeps working.
 */
export function authedUrl(path) {
  const url = new URL(path, BASE);                         // as the browser will send it
  if (!token) return url.href;
  const expires = (Math.floor(Date.now() / 1000 / SIGNED_FOR_S) + 2) * SIGNED_FOR_S;
  if (signed.token !== token || signed.expires !== expires || signed.urls.size > 2000) signed = { token, expires, urls: new Map() };
  let full = signed.urls.get(url.href);
  if (!full) {
    const address = url.pathname + url.search;
    full = `${url.href}${url.search ? '&' : '?'}sig=${expires}.${hmacSha256Hex(token, `opendex-url:${expires}:${address}`)}`;
    signed.urls.set(url.href, full);
  }
  return full;
}

export function wsUrl(path) {
  // Always the backend's own origin, never window.location's (https://tauri.localhost in the packaged app); the
  // backend has no TLS, and Chromium exempts loopback from mixed-content blocking.
  return `${WS_BASE}${path}`;
}

/** The second argument of `new WebSocket(wsUrl(…), wsProtocols())`: a handshake cannot send a header, but it can offer subprotocols. */
export function wsProtocols() {
  if (!token) return [];
  const bytes = String.fromCharCode(...new TextEncoder().encode(token));
  return ['opendex', `opendex.token.${btoa(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}`];
}
