// How the window Hub lays itself out in the window it opens in. The Hub lives inside the window, so the window's size is all
// the room it has; pure, so every size can be tested.

export const HUB_WIDTH = 320;
export const HUB_WIDE_WIDTH = 600;
/** Under this panel width a name no longer fits beside its choices, nor six choices on one line. */
export const NARROW_UNDER = 304;
/** Under this window height the one-column Hub (about 570 px of content) scrolls; a wide window then gets two columns. */
export const SHORT_UNDER = 610;
/** Under this window height even the name band is room the settings need: it scrolls away with them. */
export const TINY_UNDER = 340;

/** `box`: the window's inner size, or null before it is measured (the ordinary Hub). */
export function hubLayout(box, { canSplit = true } = {}) {
  if (!box || !box.width || !box.height) return { width: null, columns: 1, narrow: false, tiny: false };
  const room = box.width - 16;
  const tiny = box.height < TINY_UNDER;
  if (canSplit && box.height < SHORT_UNDER && room >= HUB_WIDE_WIDTH) return { width: HUB_WIDE_WIDTH, columns: 2, narrow: false, tiny };
  const width = Math.min(HUB_WIDTH, room);
  return { width: null, columns: 1, narrow: width < NARROW_UNDER, tiny };
}

/** How many choices share a line when the Hub is narrow. */
export function narrowColumns(count) {
  if (count <= 3) return count;
  return count === 4 ? 2 : 3;
}
