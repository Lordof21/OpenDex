import Storage from 'expo-sqlite/kv-store';
import { useEffect } from 'react';
import { BackHandler } from 'react-native';
import { create } from 'zustand';

export type Tab = 'pad' | 'pc' | 'devret';

const KEY = 'tab.v1';

export const useTab = create<{ tab: Tab }>(() => ({ tab: 'pad' }));

/** The one that was in front last time, if this version still has it. */
export function hydrateTab(tabs: readonly Tab[]): void {
  const stored = Storage.getItemSync(KEY);
  useTab.setState({ tab: tabs.find((tab) => tab === stored) ?? 'pad' });
}

export function setTab(tab: Tab): void {
  useTab.setState({ tab });
  Storage.setItemSync(KEY, tab);
}

/**
 * Android's back leads to the pad, and there it does nothing: a finger that comes in from the side of a touchpad must
 * not close it. What lies on top (a sheet, a picture) has asked later, so it is asked first.
 */
export function useBack(): void {
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (useTab.getState().tab !== 'pad') setTab('pad');
      return true;
    });
    return () => subscription.remove();
  }, []);
}
