import Storage from 'expo-sqlite/kv-store';
import { useEffect } from 'react';
import { BackHandler } from 'react-native';
import { create } from 'zustand';

export type Tab = 'pad' | 'pc' | 'devret';

const KEY = 'tab.v1';

type Tabs = {
  tab: Tab;
  /** The app lies over the phone's lock screen. */
  isLocked: boolean;
  /** The small bar has been opened and covers what is beside it. */
  isBarOpen: boolean;
  /** Counts up when the fingers are at work beside the open bar: it goes back into its corner. */
  folds: number;
  /** A gesture is being learned: its pad covers everything. */
  isLearning: boolean;
};

export const useTab = create<Tabs>(() => ({ tab: 'pad', isLocked: false, isBarOpen: false, folds: 0, isLearning: false }));

/** Whoever holds a locked phone gets the pad and nothing else. */
export const shownTab = ({ tab, isLocked }: Tabs): Tab => (isLocked ? 'pad' : tab);

export function applyLock(isLocked: boolean): void {
  useTab.setState({ isLocked });
}

/** The one that was in front last time, if this version still has it. */
export function hydrateTab(tabs: readonly Tab[]): void {
  const stored = Storage.getItemSync(KEY);
  useTab.setState({ tab: tabs.find((tab) => tab === stored) ?? 'pad' });
}

export function setTab(tab: Tab): void {
  useTab.setState({ tab });
  Storage.setItemSync(KEY, tab);
}

/** Whoever moves the pointer does not want another screen. */
export function foldBar(): void {
  const { isBarOpen, folds } = useTab.getState();
  if (isBarOpen) useTab.setState({ folds: folds + 1 });
}

/** The tile in Android's quick settings opens the app with this link. */
export function onPadUrl(url: string | null | undefined): void {
  if (url === 'opendex://pad') setTab('pad');
}

/**
 * Android's back leads to the pad, and there it does nothing: a finger that comes in from the side of a touchpad must
 * not close it. What lies on top (a sheet, a picture) has asked later, so it is asked first.
 */
export function useBack(): void {
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (shownTab(useTab.getState()) !== 'pad') setTab('pad');
      return true;
    });
    return () => subscription.remove();
  }, []);
}
