import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';
import { useLink } from './link';

/** What the user chose; the only place that knows the limits and the beginning. */
export type Settings = {
  pointerSpeed: number;
  scrollSpeed: number;
  /** null until the user chooses: then the pad scrolls the way the PC's own touchpad does. */
  scrollNatural: boolean | null;
};

export const RANGE = { pointerSpeed: [0.4, 2.5], scrollSpeed: [0.3, 3] } as const;

const START: Settings = { pointerSpeed: 1, scrollSpeed: 1, scrollNatural: null };
const KEY = 'settings.v1';

export const useSettings = create<Settings>(() => START);

const within = (value: unknown, [low, high]: readonly [number, number], start: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : start;

/** Before the first frame, so that no screen shows a setting that then changes. A broken record is no record. */
export function hydrateSettings(): void {
  let stored: Record<string, unknown> = {};
  try {
    stored = Object(JSON.parse(Storage.getItemSync(KEY) ?? '{}'));
  } catch {
    // Cut short by a battery that ran out: the settings begin anew.
  }
  useSettings.setState({
    pointerSpeed: within(stored.pointerSpeed, RANGE.pointerSpeed, START.pointerSpeed),
    scrollSpeed: within(stored.scrollSpeed, RANGE.scrollSpeed, START.scrollSpeed),
    scrollNatural: typeof stored.scrollNatural === 'boolean' ? stored.scrollNatural : START.scrollNatural,
  });
}

export function setSetting<K extends keyof Settings>(name: K, value: Settings[K]): void {
  useSettings.setState({ [name]: value } as Pick<Settings, K>);
  Storage.setItemSync(KEY, JSON.stringify(useSettings.getState()));
}

/** The settings as the native pad takes them. */
export function usePadProps() {
  const { scrollNatural, ...speeds } = useSettings();
  const pcs = useLink((link) => link.state?.scroll_natural);
  return { ...speeds, scrollNatural: scrollNatural ?? pcs ?? true };
}
