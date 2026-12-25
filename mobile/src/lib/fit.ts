export type Size = { width: number; height: number };
export type Place = Size & { x: number; y: number };

/** All of a picture inside a box, in its middle. `ratio`: width by height. */
export function inside(ratio: number, { x, y, width, height }: Place): Place {
  const wide = Math.min(width, height * ratio);
  const high = wide / ratio;
  return { x: x + (width - wide) / 2, y: y + (height - high) / 2, width: wide, height: high };
}

/** The same on the glass, as PicturePlace.java does it: at the top of a phone that stands, above the hand. */
export function onGlass(ratio: number, area: Place): Place {
  const place = inside(ratio, area);
  return area.height > area.width ? { ...place, y: area.y } : place;
}
