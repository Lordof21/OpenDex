import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';

/** In the order in which they are shown, one at a time. Each ends when the user does what it says. */
const ORDER = ['move', 'scroll'] as const;
export type Tip = (typeof ORDER)[number];

type Tips = {
  done: readonly Tip[];
  /** A shortcut of the phone took a gesture away: not seen, seen just now, or already dealt with. */
  shortcut: 'unseen' | 'seen' | 'told';
};

const START: Tips = { done: [], shortcut: 'unseen' };
const KEY = 'tips.v1';

export const useTips = create<Tips>(() => START);

export function hydrateTips(): void {
  try {
    const stored = Object(JSON.parse(Storage.getItemSync(KEY) ?? '{}')) as Record<string, unknown>;
    const done = Array.isArray(stored.done) ? stored.done : [];
    useTips.setState({
      done: ORDER.filter((tip) => done.includes(tip)),
      shortcut: stored.shortcut === 'told' ? 'told' : 'unseen',
    });
  } catch {
    // A broken record: the tips begin anew.
  }
}

function change(next: Partial<Tips>): void {
  useTips.setState(next);
  Storage.setItemSync(KEY, JSON.stringify(useTips.getState()));
}

/** Every finished gesture of the pad comes by, so it must cost nothing once there is nothing left to teach. */
export function noteGesture(name: string): void {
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
