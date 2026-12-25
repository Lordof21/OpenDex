import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

/** In the order in which they are shown, one at a time. Each ends when the user does what it says. */
const ORDER = ['move', 'scroll', 'keyboard'] as const;
export type Tip = (typeof ORDER)[number];

type Tips = {
  done: readonly Tip[];
  /** A shortcut of the phone took a gesture away: not seen, seen just now, or already dealt with. */
  shortcut: 'unseen' | 'seen' | 'told';
};

const START: Tips = { done: [], shortcut: 'unseen' };
const KEY = 'tips.v1';
const COUNTS = 'counts.v1';

export const useTips = create<Tips>(() => START);

/** How often what was done, for the marks in the list of gestures and the summary. Never leaves the phone by itself. */
const counts = new Map<string, number>();
const began = Date.now();
let hasMoved = false;

function stored(key: string): Record<string, unknown> {
  try {
    return Object(JSON.parse(Storage.getItemSync(key) ?? '{}'));
  } catch {
    return {};   // a broken record: it begins anew
  }
}

export function hydrateTips(): void {
  const { done, shortcut } = stored(KEY);
  useTips.setState({
    done: ORDER.filter((tip) => Array.isArray(done) && done.includes(tip)),
    shortcut: shortcut === 'told' ? 'told' : 'unseen',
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

/** Every finished gesture of the pad comes by, so it costs next to nothing: the counts are written when the app rests. */
export function noteGesture(name: string): void {
  count(name);
  if (name === 'move' && !hasMoved) {
    hasMoved = true;
    count('first_move_ms', Date.now() - began);   // the sum; `opened` tells of how many
  }
  const { done, shortcut } = useTips.getState();
  const tip = ORDER.find((one) => one === name);
  if (tip && !done.includes(tip)) change({ done: [...done, tip] });
  // Three fingers arrive after all: the user has dealt with it.
  if (shortcut === 'seen' && /^(swipe3|tap3|switch)/.test(name)) change({ shortcut: 'told' });
}

export const currentTip = ({ done }: Tips): Tip | null => ORDER.find((tip) => !done.includes(tip)) ?? null;

export function skipTips(): void {
  change({ done: ORDER });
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
