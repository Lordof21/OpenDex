// Boyutlandırılan Workspace görevi: telefon animasyonunu bitirene kadar son düzgün kare kalır (telefon uygulamayı 1/0,7 kat büyük çizer).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { holdRegion, ResizeHold, sizeChanged, useResizeHolds } from '../src/window/workspaceResizeHold.jsx';

const VIEW = { vdW: 1920, vdH: 1080, scale: 0.5, offsetX: 10, offsetY: 20 };
const FROM = [100, 60, 1220, 788];
const TO = [100, 60, 1080, 648];
let api;
let draws;

function Harness() {
  const canvas = { current: Object.assign(document.createElement('canvas'), { width: 1920, height: 1080 }) };
  api = useResizeHolds(canvas);
  return api.holds.map((h) => <ResizeHold key={h.taskId} hold={h} viewport={VIEW} above={[[300, 100, 500, 300]]} />);
}
const layer = () => document.querySelector('[data-resize-hold]');

beforeEach(() => {
  vi.useFakeTimers();
  draws = 0;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ drawImage: () => { draws += 1; }, fillRect() {} }));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('sınırlar', () => {
  it('yalnız boyut değişince tutulur; taşımada telefon doğru çizer', () => {
    expect(sizeChanged(FROM, [0, 0, 1120, 728])).toBe(false);
    expect(sizeChanged(FROM, TO)).toBe(true);
    expect(sizeChanged(undefined, TO)).toBe(false);
  });

  it('bölge, ölçülen taşmayı (1,54 kat) kapsar ve Workspace dışına çıkmaz', () => {
    const [l, t, r, b] = holdRegion(FROM, TO, 4000, 4000);
    expect([l, t]).toEqual([100, 60]);
    expect(r).toBeGreaterThanOrEqual(100 + 1120 * 1.54);
    expect(b).toBeGreaterThanOrEqual(60 + 728 * 1.54);
    expect(holdRegion(FROM, TO, 1920, 1080)).toEqual([100, 60, 1892, 1080]);
  });
});

describe('örtü', () => {
  it('telefon yanıtlayana kadar kalır, sonra solup kalkar; öndeki pencere canlı kalır', async () => {
    render(<Harness />);
    let answer;
    act(() => api.hold('t1', FROM, TO, new Promise((r) => { answer = r; })));
    expect(layer()).not.toBeNull();
    expect(layer().style.clipPath).toContain('path(evenodd');
    expect(draws).toBeGreaterThanOrEqual(3);                       // kopya + zemin + yeni kutudaki resim
    await act(async () => { vi.advanceTimersByTime(900); });
    expect(layer().className).toContain('opacity-100');
    await act(async () => { answer(); });
    await act(async () => { vi.advanceTimersByTime(121); });
    expect(layer().className).toContain('opacity-0');
    await act(async () => { vi.advanceTimersByTime(121); });
    expect(layer()).toBeNull();
  });

  it('yanıt hiç gelmezse de canlı görüntü döner; başarısız istek tutmaz', async () => {
    render(<Harness />);
    act(() => api.hold('t1', FROM, TO, new Promise(() => {})));
    await act(async () => { vi.advanceTimersByTime(2001); });
    await act(async () => { vi.advanceTimersByTime(121); });
    expect(layer()).toBeNull();
    await act(async () => { api.hold('t1', FROM, TO, Promise.reject(new Error('x'))); });
    await act(async () => { vi.advanceTimersByTime(121); });
    await act(async () => { vi.advanceTimersByTime(121); });
    expect(layer()).toBeNull();
  });

  it('tutulurken yeniden boyutlandırma: eski isteğin yanıtı örtüyü kaldırmaz', async () => {
    render(<Harness />);
    let first;
    act(() => api.hold('t1', FROM, TO, new Promise((r) => { first = r; })));
    act(() => api.hold('t1', TO, [100, 60, 700, 500], new Promise(() => {})));
    expect(api.holds).toHaveLength(1);
    expect(api.holds[0].from).toEqual(FROM);                       // elimizdeki kare hâlâ ilk kutuda çizilmiş olan
    await act(async () => { first(); });
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(layer().className).toContain('opacity-100');
  });
});
