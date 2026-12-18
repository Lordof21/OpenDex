// Telefon konumu yalnız bir şey değişince gönderir. Arayüz konumu GELDİĞİ ANLA birlikte tutmazsa, sonradan açılan kart
// dakikalar önceki konumdan saymaya başlar ("süre yanlış, duraklatınca düzeliyor").
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  api: { get: vi.fn().mockResolvedValue({ active: false, error: 'device_not_connected' }), post: vi.fn().mockResolvedValue({ ok: true }) },
  wsUrl: (p) => `ws://test${p}`,
}));
vi.mock('../src/events/eventStream.js', () => ({ sendEventMessage: vi.fn(() => true) }));

import { useNotificationStore } from '../src/state/notificationStore.js';
import { useMediaDeck } from '../src/state/useMediaDeck.js';
import { assembleMediaSessions } from '../src/state/mediaSessions.js';
import { useSessionClock } from '../src/ui/media/useSessionClock.js';

const YT = 'com.google.android.youtube';
const MUSIC = 'com.music.app';
const S = () => useNotificationStore.getState();
const snapshot = (extra = {}) => {
  const s = { package: YT, track_id: 'yt::1', title: 'Video', artist: 'Kanal', duration: 1_036_000, position: 40_000, is_playing: true, speed: 1, ...extra };
  return { ...s, active: true, sessions: [s] };
};
// What the card shows: the deck's active session read through the one media clock.
const useShown = () => useSessionClock(useMediaDeck().active);
const after = (ms) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-17T21:15:11Z'));
  S().resetMediaSync?.();
  useNotificationStore.setState({ mediaStatus: null, mediaStatusByPkg: {}, liveSessionPkgs: null, lastMediaSeq: null, pendingSeeksByPkg: {}, pendingActionsByPkg: {}, notifications: [] });
});

afterEach(() => {
  cleanup();
  S().resetMediaSync?.();
  vi.useRealTimers();
});

describe('çalan medyanın konumu', () => {
  it('kart, konum geldikten dakikalar sonra açılırsa doğru yerden başlar', () => {
    S().setMediaStatus(snapshot());
    after(150_000);
    const { result } = renderHook(useShown);
    expect(result.current.positionMs).toBeGreaterThanOrEqual(190_000);
    expect(result.current.positionMs).toBeLessThan(191_000);
  });

  it('konumu değiştirmeyen bir depo güncellemesi sayacı geri atmaz', () => {
    S().setMediaStatus(snapshot());
    const { result } = renderHook(useShown);
    after(60_000);
    act(() => { useNotificationStore.setState((s) => ({ mediaStatus: { ...s.mediaStatus } })); });
    expect(result.current.positionMs).toBeGreaterThanOrEqual(99_000);
  });

  it('sayaç, seyrek çalışan zamanlayıcıda da (gizli webview) geri kalmaz', () => {
    S().setMediaStatus(snapshot());
    const { result } = renderHook(useShown);
    vi.setSystemTime(Date.now() + 60_000);   // bir dakika geçti, zamanlayıcı hiç çalışmadı
    after(250);
    expect(result.current.positionMs).toBeGreaterThanOrEqual(100_000);
  });

  it('duraklatılmış konum zamanla ilerlemez', () => {
    S().setMediaStatus(snapshot({ is_playing: false }));
    after(150_000);
    const { result } = renderHook(useShown);
    expect(result.current.positionMs).toBe(40_000);
  });

  it('duraklatınca konum o anki yerde kalır', async () => {
    S().setMediaStatus(snapshot());
    after(30_000);
    await act(async () => { await S().sendMediaAction('pause', YT); });
    expect(S().mediaStatus.is_playing).toBe(false);
    expect(S().mediaStatus.position).toBe(70_000);
    expect(S().mediaStatusByPkg[YT].position).toBe(70_000);
  });

  it('uzun duraklamadan sonra oynatınca konum duraklama süresi kadar sıçramaz', async () => {
    S().setMediaStatus(snapshot({ is_playing: false }));
    after(600_000);
    await act(async () => { await S().sendMediaAction('play', YT); });
    const { result } = renderHook(useShown);
    expect(result.current.positionMs).toBe(40_000);
  });

  it('seek edilen yer, edildiği andan itibaren ilerler', async () => {
    S().setMediaStatus(snapshot());
    after(300_000);
    await act(async () => { await S().seekMedia(500_000, YT); });
    after(20_000);
    const { result } = renderHook(useShown);
    expect(result.current.positionMs).toBeGreaterThanOrEqual(520_000);
    expect(result.current.positionMs).toBeLessThan(521_000);
  });
});

describe('birincil olmayan oturumun konumu', () => {
  it('kart sonradan açılırsa konumun geldiği andan sayar', () => {
    const music = { package: MUSIC, track_id: 'm::1', title: 'Şarkı', artist: 'X', duration: 600_000, position: 5_000, is_playing: true, speed: 1 };
    const full = snapshot();
    S().setMediaStatus({ ...full, sessions: [...full.sessions, music] });
    after(90_000);
    const { mediaStatus, mediaStatusByPkg, liveSessionPkgs } = S();
    const { sessions } = assembleMediaSessions({ mediaStatus, mediaStatusByPkg, liveSessionPkgs, notifications: [] });
    const other = sessions.find((s) => s.package === MUSIC);
    const { result } = renderHook(() => useSessionClock(other));
    expect(result.current.positionMs).toBeGreaterThanOrEqual(95_000);
    expect(result.current.positionMs).toBeLessThan(96_000);
  });
});

describe('ileri sarma', () => {
  const VIDEO = 'com.video.app';
  const seedTwo = () => {
    const music = { package: MUSIC, track_id: 'm::1', title: 'Kısa', artist: 'X', duration: 127_000, position: 9_000, is_playing: true, speed: 1 };
    const video = { package: VIDEO, track_id: 'v::1', title: 'Uzun', artist: 'Y', duration: 539_000, position: 127_000, is_playing: false, speed: 1 };
    S().setMediaStatus({ ...music, active: true, sessions: [music, video] });
  };

  it('birincil olmayan oturum KENDİ süresine göre sınırlanır, birincilinkine göre değil', async () => {
    seedTwo();
    await act(async () => { await S().seekMedia(485_100, VIDEO); });
    expect(S().mediaStatusByPkg[VIDEO].position).toBe(485_100);
  });

  it('birincil oturum kendi süresini aşamaz', async () => {
    seedTwo();
    await act(async () => { await S().seekMedia(500_000, MUSIC); });
    expect(S().mediaStatusByPkg[MUSIC].position).toBe(127_000);
  });

  it('bir oturumu sarmak diğerinin konumunu değiştirmez', async () => {
    seedTwo();
    await act(async () => { await S().seekMedia(300_000, VIDEO); });
    expect(S().mediaStatusByPkg[MUSIC].position).toBe(9_000);
  });
});

describe('sonraki / önceki parça', () => {
  it('sayaç hemen 0\'a döner, çalma durumu DEĞİŞMEZ (duraklat simgesi yanıp sönmez)', async () => {
    S().setMediaStatus(snapshot());
    after(30_000);
    await act(async () => { await S().sendMediaAction('next', YT); });
    expect(S().mediaStatus.position).toBe(0);
    expect(S().mediaStatus.is_playing).toBe(true);
  });

  it('telefonun eski parçadan gelen geç yankısı sayacı geri atmaz', async () => {
    S().setMediaStatus(snapshot());
    after(30_000);
    await act(async () => { await S().sendMediaAction('next', YT); });
    act(() => { S().setMediaStatus(snapshot({ position: 70_000 })); });
    expect(S().mediaStatus.position).toBe(0);
  });
});
