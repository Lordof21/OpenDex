// Telefon Yükü, "ölçüm kapalı": the switch is the user's, the small view shows what is already known on this computer
// (commands sent, events) in ONE card, and reads the phone's temperature only while it is open.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const apiMock = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../src/lib/api.js', () => ({ api: apiMock, wsUrl: (p) => `ws://test${p}` }));

import LoadIdle from '../src/telemetry/DeviceLoadPanel/LoadIdle.jsx';
import LoadMonitorSwitch from '../src/telemetry/DeviceLoadPanel/LoadMonitorSwitch.jsx';
import { useDeviceLoadStore } from '../src/telemetry/deviceLoadStore.js';
import { useSystemStore } from '../src/state/systemStore.js';

const MARKERS = [
  { id: 1, t: 1000, kind: 'window_open', label: 'Pencere açıldı', package: 'com.reddit.frontpage', detail: '744×1216 @ 199 DPI' },
  { id: 2, t: 1100, kind: 'dpi_change', label: 'DPI değişti', package: 'com.reddit.frontpage', detail: '180 DPI' },
];
const ADB = [
  { key: 'daemon_rpc', label: 'Daemon RPC (telefondaki yardımcı)', heavy: false, per_min: 84 },
  { key: 'other_shell', label: 'Diğer kabuk komutu', heavy: false, per_min: 2 },
];
const TOP = [
  { command: 'RPC clip_stamp', category: 'daemon_rpc', via: 'daemon', per_min: 59 },
  { command: 'RPC load_sample', category: 'daemon_rpc', via: 'daemon', per_min: 12 },
  { command: 'RPC battery_get', category: 'daemon_rpc', via: 'daemon', per_min: 2 },
  { command: 'RPC proc_scan', category: 'daemon_rpc', via: 'daemon', per_min: 2 },
];

beforeEach(() => {
  vi.useFakeTimers();
  apiMock.get.mockReset().mockResolvedValue({ samples: [], markers: [], enabled: false, bound: true });
  apiMock.put.mockReset().mockResolvedValue({ enabled: true, active: true });
  useSystemStore.setState({
    batteryHealth: { thermal: { battery_c: 36.4, battery_state: 'ok', soc_c: 44.2, soc_state: 'warm', android_level: 'light' } },
    fetchBatteryHealth: vi.fn(),
  });
  useDeviceLoadStore.setState({ enabled: false, bound: true, switching: false });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const view = (props = {}) => render(<LoadIdle markers={MARKERS} adb={ADB} adbTop={TOP} bound busy={false} onToggle={() => {}} {...props} />);

describe('Telefon Yükü — ölçüm kapalı', () => {
  it('says that the phone is not queried and offers the switch (off)', () => {
    view();
    expect(screen.getByText(/Ölçüm kapalı/)).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Ölçümü aç' }).getAttribute('aria-checked')).toBe('false');
  });

  it('shows the battery and processor temperatures and Android\'s thermal state', () => {
    view();
    expect(screen.getByText('Pil')).toBeTruthy();
    expect(screen.getByText('36,4', { exact: false })).toBeTruthy();
    expect(screen.getByText('44,2', { exact: false })).toBeTruthy();
    expect(screen.getByText(/Android termal/i)).toBeTruthy();
  });

  it('shows "—" and no number when the phone is not connected', () => {
    view({ bound: false });
    expect(screen.getByText('Telefon bağlı değil')).toBeTruthy();
    expect(screen.queryByText('36,4', { exact: false })).toBeNull();
  });

  it('two tiles: how much OpenDeX sends (rate, bar, the busiest three) and what happened, newest first', () => {
    view();
    const commands = screen.getByRole('region', { name: 'Telefonda neler oluyor' });
    expect(commands).toHaveTextContent('86 komut / dk');
    expect(within(commands).getByRole('img', { name: /Komut hızları|komut/i })).toBeTruthy();
    expect(within(commands).getByText('RPC clip_stamp')).toBeTruthy();
    const events = within(screen.getByRole('region', { name: 'Olaylar' })).getAllByRole('listitem');
    expect(events[0].textContent).toContain('DPI değişti');          // newest first
  });

  it('shows the three busiest commands; the rest opens in place', () => {
    view();
    expect(screen.queryByText('RPC proc_scan')).toBeNull();
    const more = screen.getByRole('button', { name: 'Tümünü göster (4)' });
    fireEvent.click(more);
    expect(screen.getByText('RPC proc_scan')).toBeVisible();
    expect(screen.getByText('RPC clip_stamp')).toBeVisible();
    expect(more).toHaveAttribute('aria-expanded', 'true');
  });

  it('the one button starts measuring', () => {
    const onToggle = vi.fn();
    view({ onToggle });
    fireEvent.click(screen.getByRole('switch', { name: 'Ölçümü aç' }));
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it('says so when nothing was sent or happened', () => {
    view({ markers: [], adb: [], adbTop: [] });
    expect(screen.getByText('Son 1 dakikada komut yok.')).toBeTruthy();
    expect(screen.getByText('Henüz olay yok.')).toBeTruthy();
  });

  it('reads the temperature when it opens and when Android\'s thermal status changes — never on a timer — and the lists every 4 s while open', () => {
    const load = vi.fn();
    useDeviceLoadStore.setState({ load });
    const read = useSystemStore.getState().fetchBatteryHealth;
    const { unmount } = view();
    expect(read).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(read).toHaveBeenCalledTimes(1);                         // a minute later: still only the one read
    expect(load).toHaveBeenCalledTimes(15);
    act(() => { useSystemStore.setState({ thermalLevel: 'moderate' }); });
    expect(read).toHaveBeenCalledTimes(2);                         // the platform said something changed
    unmount();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(load).toHaveBeenCalledTimes(15);                        // closed: nothing keeps running
  });

  it('says how old the processor reading is once it is more than two minutes old', () => {
    useSystemStore.setState({ batteryHealth: { thermal: { battery_c: 36.4, battery_state: 'ok', soc_c: 44.2, soc_state: 'warm', soc_age_s: 600, android_level: 'none' } } });
    view();
    expect(screen.getByText(/10 dk önce okundu/)).toBeTruthy();
  });

  it('prefers the battery\'s own pushed temperature to the report\'s', () => {
    useSystemStore.setState({ batteryInfo: { temperature_c: 38.9 } });
    view();
    expect(screen.getByText('38,9', { exact: false })).toBeTruthy();
    expect(screen.queryByText('36,4', { exact: false })).toBeNull();
  });

  it('never reads the temperature with no phone', () => {
    const read = useSystemStore.getState().fetchBatteryHealth;
    view({ bound: false });
    expect(read).not.toHaveBeenCalled();
  });
});

describe('the switch', () => {
  it('turns measuring back on (asks for the opposite of what it shows)', () => {
    const onToggle = vi.fn();
    render(<LoadMonitorSwitch on={false} onToggle={onToggle} />);
    fireEvent.click(screen.getByRole('switch'));
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it('store: saves it on the backend, keeps the answer, and puts the old state back when the request fails', async () => {
    vi.useRealTimers();
    useDeviceLoadStore.setState({ enabled: true });
    await useDeviceLoadStore.getState().setMonitoring(false);
    expect(apiMock.put).toHaveBeenCalledWith('/api/telemetry/load/monitor', { enabled: false });
    expect(useDeviceLoadStore.getState().enabled).toBe(true);        // the (mocked) answer said enabled
    apiMock.put.mockRejectedValueOnce(new Error('down'));
    useDeviceLoadStore.setState({ enabled: true });
    await useDeviceLoadStore.getState().setMonitoring(false);
    expect(useDeviceLoadStore.getState().enabled).toBe(true);        // failed: back to what it was
    expect(useDeviceLoadStore.getState().switching).toBe(false);
  });
});
