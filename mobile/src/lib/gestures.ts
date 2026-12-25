import type { Key } from '../i18n';
import type { TouchKind } from './practice';

/** A place in a square of 100 by 100. */
type Point = readonly [x: number, y: number];

export type Demo = {
  /** Where each finger lands and lifts. The same place twice is a tap. */
  fingers: readonly (readonly [from: Point, to: Point])[];
  /** A tap before it, as before a drag. */
  tapFirst?: boolean;
  /** The first finger is the other hand's: it lands before the others and stays. */
  holdsFirst?: boolean;
};

/** What happens meanwhile, see SCENES in components/LessonScene.tsx. */
export type SceneName =
  | 'move' | 'click' | 'drag' | 'scroll' | 'zoom' | 'menu' | 'tab' | 'overview' | 'desktop' | 'switcher' | 'desks' | 'apps'
  | 'back' | 'shrink' | 'volume' | 'video' | 'cancel' | 'sources' | 'closes' | 'glass' | 'slide' | 'peek' | 'stay';

/** Who reads the fingers while the gesture is learned: the pad, the pad with quick adjust open, or lib/practice.ts. */
export type Reader = 'pad' | 'volume' | 'video' | 'sources' | TouchKind;

export type Gesture = {
  name: Key;
  does: Key;
  /** The names under which it is counted (GestureMachine.java, TabBar.tsx): once seen, the user knows this gesture. */
  seen: readonly string[];
  demo: Demo;
  scene: SceneName;
  reader?: Reader;           // the pad, when nothing is said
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
  { name: 'gesture.move', does: 'gesture.move_does', seen: ['move'], demo: slide(26, -12, ONE), scene: 'move' },
  { name: 'gesture.tap', does: 'gesture.tap_does', seen: ['tap', 'double_tap'], demo: tap(ONE), scene: 'click' },
  { name: 'gesture.drag', does: 'gesture.drag_does', seen: ['drag'], demo: { ...slide(24, 0, ONE), tapFirst: true }, scene: 'drag' },
  { name: 'gesture.scroll', does: 'gesture.scroll_does', seen: ['scroll'], demo: slide(0, 26, ...TWO), scene: 'scroll' },
  {
    name: 'gesture.pinch', does: 'gesture.pinch_does', seen: ['pinch'],
    demo: { fingers: [[[42, 58], [28, 74]], [[58, 42], [74, 26]]] },
    scene: 'zoom',
  },
  { name: 'gesture.tap2', does: 'gesture.tap2_does', seen: ['tap2'], demo: tap(...TWO), scene: 'menu' },
  { name: 'gesture.tap3', does: 'gesture.tap3_does', seen: ['tap3'], demo: tap(...THREE), scene: 'tab' },
  { name: 'gesture.up3', does: 'gesture.up3_does', seen: ['swipe3_up'], demo: slide(0, -24, ...THREE), scene: 'overview' },
  { name: 'gesture.down3', does: 'gesture.down3_does', seen: ['swipe3_down'], demo: slide(0, 24, ...THREE), scene: 'desktop' },
  { name: 'gesture.side3', does: 'gesture.side3_does', seen: ['switch'], demo: slide(18, 0, ...THREE), scene: 'switcher' },
  {
    name: 'gesture.side4', does: 'gesture.side4_does', seen: ['swipe4_left', 'swipe4_right'],
    demo: slide(14, 0, ...FOUR),
    scene: 'desks',
  },
  {
    name: 'gesture.vertical4', does: 'gesture.vertical4_does', seen: ['swipe4_up', 'swipe4_down'],
    demo: slide(0, 18, ...FOUR),
    scene: 'desktop',
  },
  { name: 'gesture.tap4', does: 'gesture.tap4_does', seen: ['tap4'], demo: tap(...FOUR), scene: 'apps' },
];

/** Over an OpenDeX window on the PC, large or small: there the fingers are the app's. */
export const WINDOW_GESTURES: readonly Gesture[] = [
  { name: 'gesture.scroll', does: 'gesture.window_scroll', seen: ['scroll'], demo: slide(0, 26, ...TWO), scene: 'scroll' },
  {
    name: 'gesture.pinch', does: 'gesture.window_pinch', seen: ['pinch'],
    demo: { fingers: [[[42, 58], [28, 74]], [[58, 42], [74, 26]]] },
    scene: 'zoom',
  },
  { name: 'gesture.tap2', does: 'live.back', seen: ['tap2'], demo: tap(...TWO), scene: 'back' },
  { name: 'gesture.vertical4', does: 'gesture.window_vertical4', seen: ['swipe4_up', 'swipe4_down'], demo: slide(0, 18, ...FOUR), scene: 'shrink' },
];

/** On a live picture. The second one only as a mouse. */
export const VIEW_GESTURES: readonly Gesture[] = [
  {
    name: 'gesture.glass', does: 'gesture.glass_does', seen: ['glass'],
    demo: { fingers: [[[14, 50], [14, 50]], [[50, 60], [41, 72]], [[61, 45], [74, 29]]], holdsFirst: true },
    scene: 'glass', reader: 'glass',
  },
  {
    name: 'gesture.zoom', does: 'gesture.zoom_does', seen: ['zoom'],
    demo: { fingers: [[[42, 58], [28, 74]], [[58, 42], [74, 26]]] },
    scene: 'glass', reader: 'zoom',
  },
];

/** While quick adjust is open. */
export const QUICK_GESTURES: readonly Gesture[] = [
  { name: 'gesture.adjust_volume', does: 'gesture.adjust_volume_does', seen: ['adjust_volume'], demo: slide(0, -24, ...TWO), scene: 'volume', reader: 'volume' },
  { name: 'gesture.adjust_video', does: 'gesture.adjust_video_does', seen: ['adjust_video'], demo: slide(24, 0, ...TWO), scene: 'video', reader: 'video' },
  {
    name: 'gesture.adjust_stage', does: 'gesture.adjust_stage_does', seen: ['adjust_stage'],
    demo: { fingers: [[[14, 78], [58, 34]], [[38, 74], [82, 30]]] },
    scene: 'video', reader: 'video',
  },
  {
    name: 'gesture.adjust_edge', does: 'gesture.adjust_edge_does', seen: ['adjust_edge'],
    demo: { fingers: [[[24, 54], [70, 54]], [[48, 50], [94, 50]]] },
    scene: 'video', reader: 'video',
  },
  {
    name: 'gesture.adjust_cancel', does: 'gesture.adjust_cancel_does', seen: ['adjust_cancel'],
    demo: { fingers: [[[20, 40], [40, 92]], [[44, 36], [64, 88]]] },
    scene: 'cancel', reader: 'video',
  },
  {
    name: 'gesture.adjust_source', does: 'gesture.adjust_source_does', seen: ['adjust_source'],
    demo: { fingers: [[[70, 14], [70, 44]]] },
    scene: 'sources', reader: 'sources',
  },
  { name: 'gesture.adjust_tap', does: 'gesture.adjust_tap_does', seen: ['adjust_tap', 'adjust_back'], demo: tap(ONE), scene: 'closes', reader: 'volume' },
];

export const BAR_GESTURES: readonly Gesture[] = [
  { name: 'gesture.bar_slide', does: 'gesture.bar_slide_does', seen: ['tab_slide'], demo: slide(26, 0, ONE), scene: 'slide', reader: 'bar' },
  { name: 'gesture.bar_hold', does: 'gesture.bar_hold_does', seen: ['tab_peek'], demo: slide(0, -22, ONE), scene: 'peek', reader: 'bar' },
  { name: 'gesture.bar_up', does: 'gesture.bar_up_does', seen: ['tab_kept'], demo: { fingers: [[[24, 60], [72, 28]]] }, scene: 'stay', reader: 'bar' },
];

/** Every lesson, in the order of the list. */
export const LESSONS: readonly Gesture[] = [
  ...PAD_GESTURES, ...WINDOW_GESTURES, ...QUICK_GESTURES, ...VIEW_GESTURES, ...BAR_GESTURES,
];

/** The gesture that the fingers have made instead. What is only on the way to another one is none. */
export const madeInstead = (name: string): Gesture | undefined =>
  (/^(move|adjust_stage|adjust_edge)$/.test(name) ? undefined : LESSONS.find((lesson) => lesson.seen.includes(name)));

/** The next one that is not known, from `after` on and then from the start. */
export function nextLesson(isKnown: (gesture: Gesture) => boolean, after?: Gesture): Gesture | null {
  const from = after ? LESSONS.indexOf(after) + 1 : 0;
  return [...LESSONS.slice(from), ...LESSONS.slice(0, from)].find((lesson) => lesson !== after && !isKnown(lesson)) ?? null;
}
