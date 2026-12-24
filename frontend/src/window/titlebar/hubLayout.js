// How the window Hub fits the window it opens in. The Hub lives inside the window, so the window's size is all the room it has;
// pure, so every size can be tested.
//
// A window tall enough gets the `list`: every action with its full name, the picture settings together on one line, each with
// what it is now. A wide window too short for that gets `wide`: the same groups, two on a line, with short names. Shorter or narrower still, the
// Hub is `compact`: two rows without group names, one-click actions and settings. Such a row
// never wraps and never scrolls: what does not fit is behind its last slot, in the same place (pagesOf). Shorter still, it gives up, in this
// order, the name band, the names under the actions, and at last the second row (both side by side, when the window is wide enough).

export const HUB_WIDTH = 372;
export const HUB_LIST_WIDTH = 408;
export const HUB_WIDE_WIDTH = 640;
const ACTION_SLOT = 49;            // a 36 px disc and a short name under it
const SETTING_SLOT = 62;           // a name over its value
/** Room the grouped forms need (measured in a browser; a narrow list wraps its buttons onto more lines). */
export const LIST_FROM = 482;
export const NARROW_LIST_FROM = 558;
export const WIDE_FROM = 316;
const LIST_ACROSS = 244;
export const BAND_FROM = 172;      // room (window height minus the header and the margins) the full Hub needs
export const NAMES_FROM = 138;
export const TWO_ROWS_FROM = 108;

const INSET = 20;

/** `box`: the window's inner size, or null before it is measured (the ordinary Hub); `headerHeight`: what the header takes. */
export function hubLayout(box, headerHeight = 32) {
  const measured = Boolean(box && box.width && box.height);
  const room = measured ? box.height - headerHeight - 12 : Infinity;
  const across = measured ? box.width - 16 : HUB_LIST_WIDTH;
  const side = room < TWO_ROWS_FROM && across >= HUB_WIDE_WIDTH;
  const list = across >= LIST_ACROSS && room >= (across >= HUB_WIDTH ? LIST_FROM : NARROW_LIST_FROM);
  const width = Math.max(120, Math.min(side ? HUB_WIDE_WIDTH : list ? HUB_LIST_WIDTH : HUB_WIDTH, across));
  const inner = (side ? (width - 8) / 2 : width) - INSET;
  const mode = list ? 'list' : across >= HUB_WIDTH - 16 && room >= WIDE_FROM ? 'wide' : 'compact';
  return {
    mode,
    width,
    side,
    tight: room < TWO_ROWS_FROM,
    band: room >= BAND_FROM,
    names: room >= NAMES_FROM,
    actionSlots: Math.max(2, Math.floor(inner / ACTION_SLOT)),
    settingSlots: Math.max(2, Math.floor(inner / SETTING_SLOT)),
    // Six choices next to the "back" disc need about 40 px each to be read.
    choiceSlots: Math.max(2, Math.floor((inner - 34) / 41)),
  };
}

/** Splits `items` over pages of one row. With more than fits, every page keeps its last slot free for the "more" button. */
export function pagesOf(items, slots) {
  if (items.length <= slots) return [items];
  const pages = [];
  for (let i = 0; i < items.length; i += slots - 1) pages.push(items.slice(i, i + slots - 1));
  return pages;
}
