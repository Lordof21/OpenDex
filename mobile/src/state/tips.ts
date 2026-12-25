import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

/** On the pad, in the order in which they are shown, one at a time. Each ends when the user does what it says. */
const ORDER = ['move', 'scroll', 'keyboard', 'adjust'] as const;
export type PadTip = (typeof ORDER)[number];

/** And one for a screen that comes later. */
const TIPS = [...ORDER, 'tab_slide'] as const;
export type Tip = (typeof TIPS)[number];

type Tips = {
  done: readonly Tip[];
  /** A shortcut of the phone took a gesture away: not seen, seen just now, or already dealt with. */
  shortcut: 'unseen' | 'seen' | 'told';
  /** Whether Android has put its question about the tile, and the one about notices. */
  hasAskedTile: boolean;
  hasAskedNotices: boolean;
};

const START: Tips = { done: [], shortcut: 'unseen', hasAskedTile: false, hasAskedNotices: false };
const KEY = 'tips.v1';
const COUNTS = 'counts.v1';

export const useTips = create<Tips>(() => START);

/** How often what was done, for the marks in the list of gestures and the summary. Never leaves the phone by itself. */
const counts = new Map<string, number>();
let began = 0;
let hasMoved = false;

function stored(key: string): Record<string, unknown> {
  try {
    return Object(JSON.parse(Storage.getItemSync(key) ?? '{}'));
  } catch {
    return {};   // a broken record: it begins anew
  }
}

export function hydrateTips(): void {
  const { done, shortcut, hasAskedTile, hasAskedNotices } = stored(KEY);
  useTips.setState({
    done: TIPS.filter((tip) => Array.isArray(done) && done.includes(tip)),
    shortcut: shortcut === 'told' ? 'told' : 'unseen',
    hasAskedTile: hasAskedTile === true,
    hasAskedNotices: hasAskedNotices === true,
  });
  counts.clear();
  for (const [name, times] of Object.entries(stored(COUNTS))) {
    if (typeof times === 'number' && Number.isFinite(times)) counts.set(name, times);
  }
}

function change(next: Partial<Tips>): void {
  useTips.setState(next);
  Storage.setItemSync(KEY, JSON.stringify(useTips.getState()));
}

/** The app has come to the front. From here on the time to the first movement runs. */
export function noteOpened(): void {
  count('opened');
  began = Date.now();
  hasMoved = false;
}

/** Once, when a PC is there for the first time: the notice about the session is of use from then on. */
export function askNoticesOnce(ask: () => void): void {
  if (useTips.getState().hasAskedNotices) return;
  change({ hasAskedNotices: true });
  ask();
}

/** Once, and not before the second opening: who comes back may like a shorter way. */
export function askTileOnce(ask: () => void): void {
  if (useTips.getState().hasAskedTile || timesOf('opened') < 2) return;
  change({ hasAskedTile: true });
  ask();
}

/** Every finished gesture comes by, so it costs next to nothing: the counts are written when the app rests. */
export function noteGesture(name: string): void {
  count(name);
  if (name === 'move' && !hasMoved) {
    hasMoved = true;
    count('first_move_ms', Date.now() - began);   // the sum; `opened` tells of how many
  }
  const { shortcut } = useTips.getState();
  endTips(TIPS.filter((tip) => tip === name));
  // Three fingers arrive after all: the user has dealt with it.
  if (shortcut === 'seen' && /^(swipe3|tap3|switch)/.test(name)) change({ shortcut: 'told' });
}

export const currentTip = ({ done }: Tips): PadTip | null => ORDER.find((tip) => !done.includes(tip)) ?? null;

/** Whether this one is over: the user has done what it says, or did not want it. */
export const hasEnded = (tip: Tip) => ({ done }: Tips): boolean => done.includes(tip);

export function endTips(tips: readonly Tip[] = ORDER): void {
  const { done } = useTips.getState();
  if (tips.some((tip) => !done.includes(tip))) change({ done: [...new Set([...done, ...tips])] });
}

/** Said until the user has looked into it, and then never again. */
export function noteShortcut(): void {
  if (useTips.getState().shortcut === 'unseen') useTips.setState({ shortcut: 'seen' });
}

export function shortcutTold(): void {
  if (useTips.getState().shortcut === 'seen') change({ shortcut: 'told' });
}

// --- counting ---

export function count(name: string, by = 1): void {
  counts.set(name, timesOf(name) + by);
}

export const timesOf = (name: string): number => counts.get(name) ?? 0;

export function saveCounts(): void {
  Storage.setItemSync(COUNTS, JSON.stringify(Object.fromEntries(counts)));
}

/** What the user may copy and send to us: numbers and what kind of phone it is. No name of a PC, a window or a network. */
export function summaryText(about: { version: string; model: string; sdk: number }): string {
  const lines = [...counts].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([name, times]) => `${name}: ${times}`);
  return [`OpenDeX ${about.version}`, `${about.model}, Android API ${about.sdk}`, ...lines].join('\n');
}
