// Cihaz Geçiş Planı §5.1: the QR tab should proactively suggest the
// mDNS-independent 6-digit code after 45s instead of leaving the user
// staring at a QR code that silently never scans (the backend only logs a
// warning after 120s, which never reaches the UI).
//
// Verified via a setTimeout spy rather than actually advancing a fake clock
// through QrPairing's async fetchQr() chain — real timers let that promise
// chain settle deterministically, and the spy proves the 45s hint timer is
// armed (and with what delay) without needing the DOM to sit through it.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));

vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,stub') },
}));

import { api } from '../src/lib/api.js';
import PairingMethods from '../src/wireless/QrPairing.jsx';

describe('PairingMethods QR-tab proactive code hint', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.post.mockImplementation((path) => {
      if (path === '/api/pairing/qr') {
        return Promise.resolve({ service_name: 'opendex-test', password: 'pw', text: 'WIFI:T:ADB;S:opendex-test;P:pw;;' });
      }
      return Promise.resolve({});
    });
    api.get.mockResolvedValue({ ip: null });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('arms a 45s hint timer once the QR is displayed, and shows the hint when it fires', async () => {
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');

    render(<PairingMethods />);
    // Kararlılık: yük altında (tam paket paralel koşarken) QR zinciri varsayılan 1 sn'yi aşabiliyordu ve zamanlayıcı
    // pasif etkide (görüntüden SONRA) kurulur — bu yüzden hem görüntü hem zamanlayıcı ayrı ve cömert zaman aşımıyla beklenir.
    await waitFor(() => expect(screen.getByAltText('OpenDeX Wireless Pairing QR')).toBeTruthy(), { timeout: 10_000 });
    await waitFor(
      () => expect(setTimeoutSpy.mock.calls.some(([, delay]) => delay === 45000)).toBe(true),
      { timeout: 10_000 },
    );

    const hintCall = setTimeoutSpy.mock.calls.find(([, delay]) => delay === 45000);
    expect(hintCall).toBeTruthy();
    expect(screen.queryAllByText(/mDNS gerektirmez/).length).toBe(0); // not shown yet

    const hintCallback = hintCall[0];
    await act(async () => {
      hintCallback(); // fire the same callback the real timer would call
    });

    expect(screen.queryAllByText(/mDNS gerektirmez/).length).toBeGreaterThan(0);
  }, 30_000);

  it('a method tile carries the ink when pressed and its content replaces the previous one', async () => {
    render(<PairingMethods />);
    const qr = screen.getByRole('button', { name: /QR Kod/ });
    const code = screen.getByRole('button', { name: /6 Haneli Kod/ });
    expect(qr).toHaveAttribute('aria-pressed', 'true');
    expect(qr.querySelector('.bg-primary')).toBeTruthy();                  // the ink sits on the chosen tile
    await act(async () => { code.click(); });
    expect(code).toHaveAttribute('aria-pressed', 'true');
    expect(qr).toHaveAttribute('aria-pressed', 'false');
    expect(code.querySelector('.bg-primary')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('textbox', { name: /1\. hane/ })).toBeTruthy());
  });
});
