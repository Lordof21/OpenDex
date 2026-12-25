import { BIG, ROW, rowsFor, stackOf } from '../src/lib/stack';

const AREA = { left: 16, top: 100, bottom: 500, width: 300 };

test('one below the other, and the chosen one takes more room', () => {
  const stack = stackOf(3, 1, AREA);
  expect(stack).toMatchObject({ first: 0, shown: 3, hasMore: false });
  expect(stack.tops).toEqual([100, 100 + ROW + 6, 100 + ROW + BIG + 12]);
  expect(rowsFor(stack, 1, { x: 16, y: 100 })).toEqual({
    left: 0, right: 300, at: [0, ROW, ROW + 6, ROW + 6 + BIG, ROW + BIG + 12, 2 * ROW + BIG + 12] });
});

test('what finds no room is behind a last row, and the chosen one is always seen', () => {
  for (const chosen of [0, 4, 19]) {
    const { first, shown, hasMore, tops } = stackOf(20, chosen, AREA);
    expect(hasMore).toBe(true);
    expect(tops).toHaveLength(shown + 1);
    expect(chosen).toBeGreaterThanOrEqual(first);
    expect(chosen).toBeLessThan(first + shown);
    expect(tops.at(-1)! + ROW).toBeLessThanOrEqual(AREA.bottom);
  }
});
