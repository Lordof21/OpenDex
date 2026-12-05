import { describe, expect, it } from 'vitest';
import { acronymRanges, categorize, DAY, frecency, letterOf, letterTarget, suggestions } from './appsModel.js';

const NOW = 1_000_000_000_000;
const app = (pkg, name, category, extra = {}) => ({ pkg, name, category, ...extra });

describe('frecency', () => {
  it('sıklık × yakınlık', () => {
    expect(frecency({ count: 5, last: NOW - 1000 }, NOW)).toBe(20);
    expect(frecency({ count: 5, last: NOW - 2 * DAY }, NOW)).toBe(5);
    expect(frecency({ count: 5, last: NOW - 30 * DAY }, NOW)).toBe(2.5);
    expect(frecency(undefined, NOW)).toBe(0);
  });
});

describe('suggestions', () => {
  const apps = [app('a', 'A'), app('b', 'B'), app('c', 'C'), app('d', 'D')];
  const usage = { a: { count: 10, last: NOW }, b: { count: 3, last: NOW }, c: { count: 50, last: NOW - 60 * DAY }, d: { count: 1, last: NOW } };
  it('frecency sırası; açık / sabit / gizli tekrar etmez', () => {
    expect(suggestions(apps, usage, { now: NOW }).map((x) => x.pkg)).toEqual(['a', 'c', 'b', 'd']);
    expect(suggestions(apps, usage, { now: NOW, exclude: ['a'], hidden: ['c'], n: 2 }).map((x) => x.pkg)).toEqual(['b', 'd']);
  });
});

describe('categorize (Windows kuralı)', () => {
  const apps = [
    app('w', 'WhatsApp', 'social'),
    app('t', 'Telegram', 'social'),
    app('i', 'Instagram', 'social'),
    app('n', 'Netflix', 'video'),
    app('y', 'YouTube', 'video'),
    app('s', 'Spotify', 'audio'),
    app('p', 'Play Store'),
  ];
  it('3\'ten az uygulamalı kategori Diğer\'e düşer; Diğer hep sonda; grupta en çok kullanılan başta', () => {
    const groups = categorize(apps, { usage: { t: { count: 9, last: NOW } }, now: NOW });
    expect(groups.map((g) => g.id)).toEqual(['social', 'other']);
    expect(groups[0].apps[0].pkg).toBe('t');
    expect(groups[1].apps.map((a) => a.pkg).sort()).toEqual(['n', 'p', 's', 'y']);
  });
  it('kullanıcı düzeltmesi Android kategorisinin önüne geçer', () => {
    const groups = categorize(apps, { overrides: { s: 'video' }, now: NOW });
    expect(groups.find((g) => g.id === 'video').apps.map((a) => a.pkg).sort()).toEqual(['n', 's', 'y']);
  });
});

describe('A–Z', () => {
  it('Türkçe harf ve hedef', () => {
    expect(letterOf('İnstagram')).toBe('İ');
    expect(letterOf('e-Devlet')).toBe('E');
    expect(letterOf('5 Takvim')).toBe('#');
    const present = new Set(['A', 'C', 'Z']);
    expect(letterTarget('B', present)).toBe('C');
    expect(letterTarget('Ç', present)).toBe('Z');
    expect(letterTarget('A', present)).toBe('A');
  });
});

describe('acronymRanges (baş harf araması)', () => {
  it('ardışık kelime başları', () => {
    expect(acronymRanges('hesap makinesi', 'hm')).toEqual([[0, 1], [6, 1]]);
    expect(acronymRanges('yt music', 'ytm')).toEqual([[0, 2], [3, 1]]);
    expect(acronymRanges('whatsapp business', 'wb')).toEqual([[0, 1], [9, 1]]);
    expect(acronymRanges('whatsapp', 'wh')).toBeNull();
    expect(acronymRanges('hesap makinesi', 'mh')).toBeNull();
  });
});
