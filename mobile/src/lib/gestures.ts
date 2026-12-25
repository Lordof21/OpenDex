import type { Key } from '../i18n';

/** A place in a square of 100 by 100. */
type Point = readonly [x: number, y: number];

export type Demo = {
  /** Where each finger lands and lifts. The same place twice is a tap. */
  fingers: readonly (readonly [from: Point, to: Point])[];
  /** A tap before it, as before a drag. */
  tapFirst?: boolean;
};

export type Gesture = {
  name: Key;
  does: Key;
  /** The names under which it is counted (GestureMachine.java, TabBar.tsx): once seen, the user knows this gesture. */
  seen: readonly string[];
  demo: Demo;
};

const tap = (...places: Point[]): Demo => ({ fingers: places.map((place) => [place, place] as const) });
const slide = (dx: number, dy: number, ...places: Point[]): Demo => ({
  fingers: places.map(([x, y]) => [[x - dx, y - dy], [x + dx, y + dy]] as const),
});

const ONE: Point = [50, 50];
const TWO: readonly Point[] = [[38, 50], [62, 46]];
const THREE: readonly Point[] = [[28, 54], [50, 46], [72, 52]];
const FOUR: readonly Point[] = [[20, 58], [40, 47], [60, 45], [80, 54]];

export const PAD_GESTURES: readonly Gesture[] = [
  { name: 'gesture.move', does: 'gesture.move_does', seen: ['move'], demo: slide(26, -12, ONE) },
  { name: 'gesture.tap', does: 'gesture.tap_does', seen: ['tap', 'double_tap'], demo: tap(ONE) },
  { name: 'gesture.drag', does: 'gesture.drag_does', seen: ['drag'], demo: { ...slide(24, 0, ONE), tapFirst: true } },
  { name: 'gesture.scroll', does: 'gesture.scroll_does', seen: ['scroll'], demo: slide(0, 26, ...TWO) },
  {
    name: 'gesture.pinch', does: 'gesture.pinch_does', seen: ['pinch'],
    demo: { fingers: [[[42, 58], [22, 78]], [[58, 42], [78, 22]]] },
  },
  { name: 'gesture.tap2', does: 'gesture.tap2_does', seen: ['tap2'], demo: tap(...TWO) },
  { name: 'gesture.tap3', does: 'gesture.tap3_does', seen: ['tap3'], demo: tap(...THREE) },
  { name: 'gesture.up3', does: 'gesture.up3_does', seen: ['swipe3_up'], demo: slide(0, -24, ...THREE) },
  { name: 'gesture.down3', does: 'gesture.down3_does', seen: ['swipe3_down'], demo: slide(0, 24, ...THREE) },
  { name: 'gesture.side3', does: 'gesture.side3_does', seen: ['switch'], demo: slide(18, 0, ...THREE) },
  {
    name: 'gesture.side4', does: 'gesture.side4_does', seen: ['swipe4_left', 'swipe4_right'],
    demo: slide(14, 0, ...FOUR),
  },
  {
    name: 'gesture.vertical4', does: 'gesture.vertical4_does', seen: ['swipe4_up', 'swipe4_down'],
    demo: slide(0, 18, ...FOUR),
  },
  { name: 'gesture.tap4', does: 'gesture.tap4_does', seen: ['tap4'], demo: tap(...FOUR) },
];

/** Over an OpenDeX window on the PC, large or small: there the fingers are the app's. */
export const WINDOW_GESTURES: readonly Gesture[] = [
  { name: 'gesture.scroll', does: 'gesture.window_scroll', seen: ['scroll'], demo: slide(0, 26, ...TWO) },
  {
    name: 'gesture.pinch', does: 'gesture.window_pinch', seen: ['pinch'],
    demo: { fingers: [[[42, 58], [22, 78]], [[58, 42], [78, 22]]] },
  },
  { name: 'gesture.tap2', does: 'live.back', seen: ['tap2'], demo: tap(...TWO) },
  { name: 'gesture.vertical4', does: 'gesture.window_vertical4', seen: ['swipe4_up', 'swipe4_down'], demo: slide(0, 18, ...FOUR) },
];

/** On a live picture. The second one only as a mouse. */
export const VIEW_GESTURES: readonly Gesture[] = [
  {
    name: 'gesture.glass', does: 'gesture.glass_does', seen: ['glass'],
    demo: { fingers: [[[14, 60], [14, 60]], [[52, 56], [38, 74]], [[66, 42], [82, 24]]] },
  },
  {
    name: 'gesture.zoom', does: 'gesture.zoom_does', seen: ['zoom'],
    demo: { fingers: [[[42, 58], [22, 78]], [[58, 42], [78, 22]]] },
  },
];

/** While quick adjust is open. */
export const QUICK_GESTURES: readonly Gesture[] = [
  { name: 'gesture.adjust_volume', does: 'gesture.adjust_volume_does', seen: ['adjust_volume'], demo: slide(0, -24, ...TWO) },
  { name: 'gesture.adjust_video', does: 'gesture.adjust_video_does', seen: ['adjust_video'], demo: slide(24, 0, ...TWO) },
  {
    name: 'gesture.adjust_stage', does: 'gesture.adjust_stage_does', seen: ['adjust_stage'],
    demo: { fingers: [[[14, 78], [58, 34]], [[38, 74], [82, 30]]] },
  },
  {
    name: 'gesture.adjust_edge', does: 'gesture.adjust_edge_does', seen: ['adjust_edge'],
    demo: { fingers: [[[24, 54], [70, 54]], [[48, 50], [94, 50]]] },
  },
  {
    name: 'gesture.adjust_cancel', does: 'gesture.adjust_cancel_does', seen: ['adjust_cancel'],
    demo: { fingers: [[[20, 40], [40, 92]], [[44, 36], [64, 88]]] },
  },
  {
    name: 'gesture.adjust_source', does: 'gesture.adjust_source_does', seen: ['adjust_source'],
    demo: { fingers: [[[70, 14], [70, 44]]] },
  },
  { name: 'gesture.adjust_tap', does: 'gesture.adjust_tap_does', seen: ['adjust_tap', 'adjust_back'], demo: tap(ONE) },
];

export const BAR_GESTURES: readonly Gesture[] = [
  { name: 'gesture.bar_slide', does: 'gesture.bar_slide_does', seen: ['tab_slide'], demo: slide(26, 0, ONE) },
  { name: 'gesture.bar_hold', does: 'gesture.bar_hold_does', seen: ['tab_peek'], demo: slide(0, -22, ONE) },
  { name: 'gesture.bar_up', does: 'gesture.bar_up_does', seen: ['tab_kept'], demo: slide(0, -22, ONE) },
];
