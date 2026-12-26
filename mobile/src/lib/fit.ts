export type Size = { width: number; height: number };
export type Place = Size & { x: number; y: number };

/** All of a picture inside a box, in its middle. `ratio`: width by height. */
export function inside(ratio: number, { x, y, width, height }: Place): Place {
  const wide = Math.min(width, height * ratio);
  const high = wide / ratio;
  return { x: x + (width - wide) / 2, y: y + (height - high) / 2, width: wide, height: high };
}

/** Below this two columns are too narrow, also in a window that is wider than high. */
const TWO_COLUMNS = 560;
/** On a tablet and on a desktop rows do not run from one end to the other. */
export const COLUMN = 640;
const WIDEST = 1120;

/** How the list of windows stands in a window of this size, whatever kind of display that is on. `side`: the room left and right of it. */
export function columns({ width, height }: Size, side: number, gap: number): { isWide: boolean; side: number; hero: number } {
  const isWide = width > height && width >= TWO_COLUMNS;
  const room = Math.min(width - 2 * side, isWide ? WIDEST : COLUMN);
  return { isWide, side: (width - room) / 2, hero: isWide ? Math.round((room - gap) * 0.46) : room };
}

/** The whole of a picture of which a box shows the middle. */
export function around(ratio: number, { x, y, width, height }: Place): Place {
  const wide = Math.max(width, height * ratio);
  const high = wide / ratio;
  return { x: x + (width - wide) / 2, y: y + (height - high) / 2, width: wide, height: high };
}

/** All of it on the glass, as PicturePlace.java does it: at the top of a phone that stands, above the hand. */
export function onGlass(ratio: number, area: Place): Place {
  const place = inside(ratio, area);
  return area.height > area.width ? { ...place, y: area.y } : place;
}
