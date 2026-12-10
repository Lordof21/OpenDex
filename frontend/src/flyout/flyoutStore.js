// The panel's own state: which tab and detail view, the search text. Phone and window data live in the app's stores.
import { create } from 'zustand';

export const TABS = Object.freeze(['phone', 'apps', 'window']);
/** A search typed this recently survives closing and reopening the panel. */
export const SEARCH_MEMORY_MS = 30_000;

export const useFlyoutStore = create((set, get) => ({
  tab: 'phone',
  /** A detail view over the tabs: null | 'wifi' | 'bluetooth' | 'battery' | 'media' | 'mixer' | 'devices' */
  view: null,
  search: '',
  hiddenAt: 0,
  desktopVisible: false,
  /** Counts openings: what must not survive a close is keyed by it. */
  opening: 0,

  setTab: (tab) => set({ tab, view: null }),
  setView: (view) => set({ view }),
  setSearch: (search) => set({ search }),
  setDesktopVisible: (desktopVisible) => set({ desktopVisible }),
  hidden: () => set({ hiddenAt: Date.now() }),
  /** Every opening starts on the phone tab (design decision F3). */
  shown: () => set({ opening: get().opening + 1, tab: 'phone', view: null, search: Date.now() - get().hiddenAt < SEARCH_MEMORY_MS ? get().search : '' }),
  /** Escape peels one layer: detail view, then search text. False when nothing was left (the panel closes). */
  back: () => {
    const { view, search, tab } = get();
    if (view) set({ view: null });
    else if (tab === 'apps' && search) set({ search: '' });
    else return false;
    return true;
  },
}));
