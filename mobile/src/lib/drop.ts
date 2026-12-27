/** The shape of the dock's upper end while its button becomes a panel, in dp: a drop that leaves the body and flows back into it. */

/** As wide as the round button that the tabs fold into, and one cell of the body. */
export const WIDE = 60;
export const CELL = 56;
/** Between the body and a panel that stands by itself. */
export const GAP = 8;
const OPEN_RADIUS = 28;

/** How far the drop stands above its place, `on`: 0 while it is the end of the body, 1 as a panel. Down is positive. */
export const dropShift = (on: number): number => {
  'worklet';
  return (WIDE - CELL) * (1 - on) - GAP * on;
};

/**
 * `width`, `height`: of the panel. Its corners are round at every moment, not only at both ends: a box that is stretched presses them
 * flat. The neck holds the drop to the body and gets thinner until it parts, as water does; `low` is where it begins, from the drop's lower edge.
 */
export const dropShape = (on: number, width: number, height: number) => {
  'worklet';
  const w = WIDE + (width - WIDE) * on;
  const h = WIDE + (height - WIDE) * on;
  const radius = Math.max(0, Math.min(WIDE / 2 + (OPEN_RADIUS - WIDE / 2) * on, w / 2, h / 2));
  const held = Math.min(1, Math.max(0, on));
  const low = CELL * (1 - on) - WIDE / 2 + dropShift(on);   // the middle of the body's round end
  return { width: w, height: h, radius, neck: { width: WIDE * (1 - held ** 4), low, height: Math.max(0, radius - low) } };
};
