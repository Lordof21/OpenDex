import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';
import { useLink } from './link';

/** What the user chose; the only place that knows the limits and the beginning. Twelve in all, and no more. */
export type Settings = {
  pointerSpeed: number;
  scrollSpeed: number;
  /** null until the user chooses: then the pad scrolls the way the PC's own touchpad does. */
  scrollNatural: boolean | null;
  haptics: boolean;
  /** Where a single thumb scrolls. `left` also brings the buttons to that side. */
  sideStrip: 'off' | 'right' | 'left';
  linear: boolean;
  tapDrag: boolean;
  threeTap: 'middle' | 'none' | 'search';
  dragLock: boolean;
  gameMode: boolean;
  /** What snaps, can be dropped or has come to its end on the PC is felt here. */
  feelDesktop: boolean;
  /** A finger that rests on the pad shows what is under the pointer, large. */
  lens: boolean;
};

export const RANGE = { pointerSpeed: [0.4, 2.5], scrollSpeed: [0.3, 3] } as const;
export const CHOICES = {
  sideStrip: ['off', 'right', 'left'],
  threeTap: ['middle', 'none', 'search'],
} as const;

export const START: Settings = {
  pointerSpeed: 1,
  scrollSpeed: 1,
  scrollNatural: null,
  haptics: true,
  sideStrip: 'off',
  linear: false,
  tapDrag: true,
  threeTap: 'middle',
  dragLock: false,
  gameMode: false,
  feelDesktop: false,
  lens: false,
};
const KEY = 'settings.v1';

export const useSettings = create<Settings>(() => START);

/** The stored value where it still makes sense, else the beginning. */
function clean(name: keyof Settings, value: unknown): Settings[keyof Settings] {
  const start = START[name];
  if (name in RANGE) {
    const [low, high] = RANGE[name as keyof typeof RANGE];
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : start;
  }
  if (name in CHOICES) {
    const choices: readonly unknown[] = CHOICES[name as keyof typeof CHOICES];
    return choices.includes(value) ? (value as Settings[keyof Settings]) : start;
  }
  return typeof value === 'boolean' ? value : start;
}

/** Before the first frame, so that no screen shows a setting that then changes. A broken record is no record. */
export function hydrateSettings(): void {
  let stored: Record<string, unknown> = {};
  try {
    stored = Object(JSON.parse(Storage.getItemSync(KEY) ?? '{}'));
  } catch {
    // Cut short by a battery that ran out: the settings begin anew.
  }
  const names = Object.keys(START) as (keyof Settings)[];
  useSettings.setState(Object.fromEntries(names.map((name) => [name, clean(name, stored[name])])));
}

export function setSetting<K extends keyof Settings>(name: K, value: Settings[K]): void {
  useSettings.setState({ [name]: value } as Pick<Settings, K>);
  Storage.setItemSync(KEY, JSON.stringify(useSettings.getState()));
}

/** The settings as the native pad takes them. */
export function usePadProps() {
  const { scrollNatural, ...rest } = useSettings();
  const pcs = useLink((link) => link.state?.scroll_natural);
  return { ...rest, scrollNatural: scrollNatural ?? pcs ?? true };
}
