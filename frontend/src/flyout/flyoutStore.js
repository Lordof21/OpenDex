// The panel's own state: which tab and detail view, the search text. Phone and window data live in the app's stores.
import { create } from 'zustand';

export const TABS = Object.freeze(['phone', 'apps', 'window']);
/** A search typed this recently survives closing and reopening the panel. */
export const SEARCH_MEMORY_MS = 30_000;

/** The tab last used, also after OpenDeX is restarted. */
const TAB_KEY = 'opendex.flyout.tab';
const savedTab = () => {
  try {
    const tab = localStorage.getItem(TAB_KEY);
    return TABS.includes(tab) ? tab : TABS[0];
  } catch {
    return TABS[0];
  }
};
const saveTab = (tab) => {
  try { localStorage.setItem(TAB_KEY, tab); } catch { /* storage unavailable: it is only remembered while running */ }
};

/** A sub-screen opened from another one goes back to it, not to the tabs. */
const PARENT_VIEW = Object.freeze({ footprint: 'settings' });

export const useFlyoutStore = create((set, get) => ({
  tab: savedTab(),
  /** A detail view over the tabs: null | 'wifi' | 'bluetooth' | 'battery' | 'media' | 'mixer' | 'devices' | 'settings' | 'footprint' */
  view: null,
  search: '',
  visible: true,
  hiddenAt: 0,
  section: 'density',          // the Window tab's open section
  desktopVisible: false,
  /** Counts openings: what must not survive a close is keyed by it. */
  opening: 0,

  setTab: (tab) => {
    saveTab(tab);
    set({ tab, view: null });
  },
  setView: (view) => set({ view }),
  setSearch: (search) => set({ search }),
  setDesktopVisible: (desktopVisible) => set({ desktopVisible }),
  hidden: () => set({ visible: false, hiddenAt: Date.now() }),
  /** The panel opens where it was left: tab, screen and open section. Only an old search text is dropped. */
  shown: () => set({ visible: true, opening: get().opening + 1, search: Date.now() - get().hiddenAt < SEARCH_MEMORY_MS ? get().search : '' }),
  /** Escape peels one layer: detail view, then search text. False when nothing was left (the panel closes). */
  back: () => {
    const { view, search, tab } = get();
    if (view) set({ view: PARENT_VIEW[view] ?? null });
    else if (tab === 'apps' && search) set({ search: '' });
    else return false;
    return true;
  },
}));
