import { opensAt, restOf, stopsFor } from '../src/lib/stops';

const WINDOW = 1_000;

test('a long sheet has three places, a short one fewer', () => {
  expect(stopsFor(900, WINDOW)).toEqual([0, 280, 600]);
  expect(stopsFor(600, WINDOW)).toEqual([0, 300]);
  expect(stopsFor(320, WINDOW)).toEqual([0]);
  expect([900, 600, 320].map((height) => opensAt(height, WINDOW))).toEqual([1, 0, 0]);
});

test('it goes to the nearest place, a throw carries it further, and past the last one it leaves', () => {
  const stops = stopsFor(900, WINDOW);
  const rest = (down: number, speed = 0) => restOf(down, speed, stops, 900);
  expect([rest(40), rest(250), rest(420), rest(620), rest(800)]).toEqual([0, 1, 1, 2, -1]);
  expect(rest(280, -1_500)).toBe(0);
  expect(rest(300, 1_500)).toBe(2);
  expect(rest(600, 1_500)).toBe(-1);
  expect(rest(280, 4_000)).toBe(-1);
});
