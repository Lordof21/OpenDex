import { describe, expect, it } from 'vitest';
import { formatTime, percentOf, playbackStatus, positionOf, shortcutFor, skipPercent, stageSession, titleScale } from './mediaModel.js';

describe('medya kuralları', () => {
  const s = { playing: true, positionMs: 10_000, updatedAt: 1_000, durationMs: 60_000 };

  it('konum çalarken akar, durunca sabit, süreyi aşmaz', () => {
    expect(positionOf(s, 6_000)).toBe(15_000);
    expect(positionOf({ ...s, playing: false }, 6_000)).toBe(10_000);
    expect(positionOf(s, 999_999)).toBe(60_000);
    expect(percentOf(s, 6_000)).toBeCloseTo(25);
  });
  it('∓10 sn sınırlarda kalır; süre yoksa null', () => {
    expect(skipPercent(5_000, 60_000, -10_000)).toBe(0);
    expect(skipPercent(55_000, 60_000, 10_000)).toBe(100);
    expect(skipPercent(0, 0, 10_000)).toBeNull();
  });
  it('zaman biçimi', () => {
    expect(formatTime(42_000)).toBe('0:42');
    expect(formatTime(198_000)).toBe('3:18');
    expect(formatTime(3_725_000)).toBe('1:02:05');
  });
  it('afiş boyu ada göre', () => {
    expect(titleScale('Gece Treni')).toBe('lg');
    expect(titleScale('Haftanın teknoloji özeti')).toBe('md');
    expect(titleScale('Sabah Kahvesi #112 — Uzaktan çalışmanın görünmeyen maliyeti')).toBe('sm');
  });
  it('sahne: seçilen > çalan > ilk', () => {
    const list = [{ id: 'a' }, { id: 'b', playing: true }];
    expect(stageSession(list, 'a').id).toBe('a');
    expect(stageSession(list, 'yok').id).toBe('b');
    expect(stageSession([], 'a')).toBeNull();
    expect(playbackStatus({ playing: true, buffering: true })).toBe('buffering');
  });
  it('kısayollar: K/J/L/N/P; yazı alanında ve değiştiriciyle yok sayılır; Boşluk düğmede yok sayılır', () => {
    const ev = (key, extra = {}) => ({ key, target: { tagName: 'DIV', getAttribute: () => null }, ...extra });
    expect(shortcutFor(ev('k'))).toBe('toggle');
    expect(shortcutFor(ev('L'))).toBe('forward');
    expect(shortcutFor(ev('n', { ctrlKey: true }))).toBeNull();
    expect(shortcutFor(ev('k', { target: { tagName: 'INPUT' } }))).toBeNull();
    expect(shortcutFor(ev(' ', { target: { tagName: 'BUTTON', getAttribute: () => null } }))).toBeNull();
  });
});
