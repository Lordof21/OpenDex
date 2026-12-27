// The bearer token reaches every backend call: header on fetch, a subprotocol on WebSockets, a signature where neither is possible
// (<img>); never the address itself. One silent refresh after a 401.
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, wsUrl } from '../src/lib/api.js';
import { authedUrl, authHeaders, ensureApiToken, isBackendUntrusted, setApiToken, wsProtocols } from '../src/lib/apiToken.js';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const ok = (body = {}) => ({ ok: true, status: 200, json: async () => body });
const unauthorized = () => ({ ok: false, status: 401, json: async () => ({ detail: 'API anahtarı gerekli.' }) });

beforeEach(() => {
  setApiToken(null);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('api token', () => {
  it('rides as a bearer header on every request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    setApiToken('secret-token');
    await api.post('/api/windows/close', { window_id: 'w1' });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.Authorization).toBe('Bearer secret-token');
    expect(init.headers['Content-Type']).toBe('application/json');
  });

  it('never enters an address: a WebSocket offers it as a subprotocol', () => {
    setApiToken('s&t?ş~~');
    expect(wsUrl('/ws/events')).toBe('ws://127.0.0.1:8710/ws/events');
    const [name, packed] = wsProtocols();
    expect(name).toBe('opendex');
    expect(packed).toBe(`opendex.token.${Buffer.from('s&t?ş~~').toString('base64url')}`);
    setApiToken(null);
    expect(wsProtocols()).toEqual([]);
    expect(authHeaders()).toEqual({});
    expect(authedUrl('/api/a')).toBe('http://127.0.0.1:8710/api/a');
  });

  it.each([['s&t', '/api/apps/icon-v2/com.a?v=3'], ['k'.repeat(43), '/api/a'], ['long'.repeat(40), `/api/fs/content?path=${'ü/ b'.repeat(60)}`]])(
    'signs the address of a picture as the backend checks it (%#)', (secret, path) => {
      setApiToken(secret);
      const url = new URL(authedUrl(path));
      const [, address, expires, signature] = (url.pathname + url.search).match(/^(.*)[?&]sig=(\d+)\.([0-9a-f]{64})$/);
      expect(signature).toBe(createHmac('sha256', secret).update(`opendex-url:${expires}:${address}`).digest('hex'));
      expect(Number(expires) - Date.now() / 1000).toBeGreaterThan(12 * 3600 - 5);
      expect(url.href).not.toContain(secret);
      expect(authedUrl(path)).toBe(url.href);                    // the same address again: the browser's cache keeps working
    },
  );

  it('a 401 triggers exactly one token refresh and retry', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(ok({ fine: true }));
    vi.stubGlobal('fetch', fetchMock);
    setApiToken('stale');
    await expect(api.get('/api/devices')).resolves.toEqual({ fine: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset();
    fetchMock.mockResolvedValue(unauthorized());
    await expect(api.get('/api/devices')).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(2);                 // original + one retry, never a loop
  });

  it('in tests no network bootstrap is attempted', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await ensureApiToken()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('errors keep their status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({ detail: 'x' }) }));
    await expect(api.get('/api/devices')).rejects.toBeInstanceOf(ApiError);
  });
});

describe('request timeout', () => {
  it('a request with timeoutMs gives up on a backend that never answers, with a 408 — and does not retry it', async () => {
    const fetchMock = vi.fn((_url, init) => new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.post('/api/windows/close', { window_id: 'w1' }, { timeoutMs: 20 }))
      .rejects.toMatchObject({ status: 408 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('without timeoutMs no abort signal is attached (long requests such as opening a window stay unbounded)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await api.post('/api/windows/open', { package: 'a' });

    expect(fetchMock.mock.calls[0][1].signal).toBeUndefined();
  });

  it('a request that answers in time is untouched by the timer', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok({ fine: true })));
    await expect(api.post('/api/windows/close', {}, { timeoutMs: 1000 })).resolves.toEqual({ fine: true });
  });
});

describe('desktop shell: the token is only handed to a backend that already knows it', () => {
  const TOKEN = 'desktop-secret-token';
  const proofFor = (url, secret) => createHmac('sha256', secret).update(`opendex-backend:${new URL(url).searchParams.get('nonce')}`).digest('hex');
  const listener = (secret) => vi.fn(async (url) => ok({ proof: proofFor(url, secret) }));
  beforeEach(() => {
    window.__TAURI_INTERNALS__ = {};
    invoke.mockResolvedValue(TOKEN);
  });
  afterEach(() => {
    delete window.__TAURI_INTERNALS__;
  });

  it('keeps it after a correct proof', async () => {
    const fetchMock = listener(TOKEN);
    vi.stubGlobal('fetch', fetchMock);
    expect(await ensureApiToken()).toBe(TOKEN);
    expect(isBackendUntrusted()).toBe(false);
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(TOKEN);   // the question carries no secret
  });

  it('sends nothing to a program that cannot prove it', async () => {
    vi.stubGlobal('fetch', listener('somebody-elses-guess'));
    expect(await ensureApiToken()).toBeNull();
    expect(isBackendUntrusted()).toBe(true);
    expect(authHeaders()).toEqual({});

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) }));
    expect(await ensureApiToken()).toBeNull();
    expect(isBackendUntrusted()).toBe(true);
  });

  it('a backend that is not up yet is not called an impostor', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('failed to fetch')));
    expect(await ensureApiToken()).toBeNull();
    expect(isBackendUntrusted()).toBe(false);
  });
});
