// The panel under report talks to NOTHING real: fetch and WebSocket are replaced before the app is loaded, so a running backend
// (and the phone behind it) can never be reached or changed by the report.
import { FIXTURES } from './fixtures.js';

const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

export const unknownRequests = new Set();

window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url, window.location.href);
  const method = (init.method || 'GET').toUpperCase();
  const key = `${method} ${url.pathname}`;
  if (key in FIXTURES) return json(FIXTURES[key]);
  if (url.pathname.startsWith('/api/')) {
    unknownRequests.add(key);
    return json({});
  }
  return new Response('', { status: 404 });
};

window.WebSocket = class {
  static CONNECTING = 0;

  static OPEN = 1;

  static CLOSED = 3;

  readyState = 0;

  addEventListener() {}

  removeEventListener() {}

  send() {}

  close() {}
};
