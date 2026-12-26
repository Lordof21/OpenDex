import { COLUMN, columns } from '../src/lib/fit';

const of = (width: number, height: number) => columns({ width, height }, 16, 12);

test.each([
  ['a phone that stands', 400, 889, false], ['a phone that lies', 889, 400, true], ['a tablet that stands', 800, 1280, false],
  ['a desktop', 1680, 945, true], ['a small window that is wider than high', 420, 360, false],
])('%s', (_name, width, height, isWide) => {
  const { side, hero, isWide: wide } = of(width, height);
  expect(wide).toBe(isWide);
  expect(side).toBeGreaterThanOrEqual(16);
  expect(hero).toBeLessThanOrEqual(isWide ? 520 : COLUMN);
  expect(hero + 2 * side).toBeLessThanOrEqual(width);
});

test('a phone is as it was', () => expect(of(400, 889)).toEqual({ isWide: false, side: 16, hero: 368 }));
