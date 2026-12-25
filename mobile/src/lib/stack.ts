import { size } from '../theme';

export const ROW = size.row;
export const BIG = 104;
const GAP = 6;
const WIDEST = 320;

export type Stack = {
  left: number;
  width: number;
  /** The first of the sources that is shown, and how many are. */
  first: number;
  shown: number;
  /** A last row stands for those that found no room. */
  hasMore: boolean;
  /** The upper edge of each row, that last one included. The chosen one is `BIG`, the others are `ROW`. */
  tops: readonly number[];
};

/** Sources one below the other, the chosen one large. Lengths in dp; `chosen` is its place among `count`, or -1. */
export function stackOf(count: number, chosen: number, area: { left: number; top: number; bottom: number; width: number }): Stack {
  const room = Math.max(1, 1 + Math.floor((area.bottom - area.top - BIG) / (ROW + GAP)));
  const hasMore = count > room;
  const shown = hasMore ? Math.max(1, room - 1) : count;
  const first = Math.min(count - shown, Math.max(0, chosen - shown + 1));
  const tops: number[] = count === 0 ? [area.top] : [];
  let top = area.top;
  for (let row = 0; row < shown + Number(hasMore); row++) {
    tops.push(top);
    top += (first + row === chosen ? BIG : ROW) + GAP;
  }
  return { left: area.left, width: Math.min(WIDEST, area.width), first, shown, hasMore, tops };
}

/** For QuickAdjust.java, which feels the finger on it. `origin`: where the view that feels it begins. */
export function rowsFor({ left, width, first, tops }: Stack, chosen: number, origin: { x: number; y: number }) {
  const at = tops.flatMap((top, row) => [top - origin.y, top - origin.y + (first + row === chosen ? BIG : ROW)]);
  return { left: left - origin.x, right: left - origin.x + width, at };
}
