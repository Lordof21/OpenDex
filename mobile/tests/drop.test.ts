import { CELL, dropShape, dropShift, GAP, WIDE } from '../src/lib/drop';

const [WIDTH, HEIGHT] = [148, 56];
/** The way back, in the steps of a picture that is drawn 120 times a second. */
const WAY = Array.from({ length: 101 }, (_, step) => 1 - step / 100);

/** Heights above the place of the panels: the top of the body below, and the lower edge of the drop. */
const bodyTop = (on: number) => CELL * (1 - on);
const dropFoot = (on: number) => -dropShift(on);

test('at rest it is exactly the round end of the body, so nothing changes when it goes', () => {
  const { width, height, radius } = dropShape(0, WIDTH, HEIGHT);
  expect([width, height, radius]).toEqual([WIDE, WIDE, WIDE / 2]);
  expect(dropFoot(0) + height).toBe(bodyTop(0));
});

test('open it stands by itself: a pill, and no neck', () => {
  const { width, height, radius, neck } = dropShape(1, WIDTH, HEIGHT);
  expect([width, height, radius, neck.width]).toEqual([WIDTH, HEIGHT, HEIGHT / 2, 0]);
  expect(dropFoot(1) - bodyTop(1)).toBe(GAP);
});

test('its corners stay round all the way, and nothing of it jumps', () => {
  let before = dropShape(1, WIDTH, HEIGHT);
  for (const on of WAY) {
    const now = dropShape(on, WIDTH, HEIGHT);
    // One radius for both directions. A stretched box had 11 by 30 here, which looked like a shoulder.
    expect(now.radius).toBeGreaterThanOrEqual(28);
    expect(2 * now.radius).toBeLessThanOrEqual(Math.min(now.width, now.height) + 1e-9);
    expect(Math.abs(now.width - before.width)).toBeLessThan(1);
    expect(Math.abs(now.neck.width - before.neck.width)).toBeLessThan(3);
    before = now;
  }
});

test('the neck reaches from one round end into the other, and only gets thicker on the way back', () => {
  let before = 0;
  for (const on of WAY) {
    const { neck, radius } = dropShape(on, WIDTH, HEIGHT);
    expect(neck.width).toBeGreaterThanOrEqual(before);
    expect(dropFoot(on) + neck.low).toBeCloseTo(bodyTop(on) - WIDE / 2);
    expect(neck.low + neck.height).toBeCloseTo(radius);
    before = neck.width;
  }
});

test('a spring that goes past the end breaks nothing', () => {
  const { neck, radius } = dropShape(1.05, WIDTH, HEIGHT);
  expect(neck.width).toBe(0);
  expect(radius).toBeGreaterThan(0);
});
