// How many notifications each app has sent in the last seven days, so that Settings can put the loud ones first. Counts only, kept on
// this computer: no title, no text, no time.
import { useSyncExternalStore } from 'react';

const KEY = 'opendex.notifications.tally.v1';
const DAYS = 7;
const DAY_MS = 86_400_000;

const listeners = new Set();
let totals = null; // the last answer: the same object until something is counted

const dayOf = (ms) => Math.floor(ms / DAY_MS);

function read() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(KEY));
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  } catch {
    return {};
  }
}

const isRecent = (day, now) => Number(day) > dayOf(now) - DAYS;

export function noteArrival(pkg, now = Date.now()) {
  if (!pkg) return;
  const days = Object.fromEntries(Object.entries(read()).filter(([day]) => isRecent(day, now)));
  const today = days[dayOf(now)] ?? {};
  days[dayOf(now)] = { ...today, [pkg]: (today[pkg] ?? 0) + 1 };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(days));
  } catch {
    // no room: the list is then only in another order
  }
  totals = null;
  listeners.forEach((listener) => listener());
}

/** `{ package: count }` over the last seven days. */
export function tally(now = Date.now()) {
  if (totals) return totals;
  const sum = {};
  for (const [day, apps] of Object.entries(read())) {
    if (!isRecent(day, now)) continue;
    for (const [pkg, count] of Object.entries(apps)) sum[pkg] = (sum[pkg] ?? 0) + count;
  }
  totals = sum;
  return sum;
}

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useTally = () => useSyncExternalStore(subscribe, () => tally());

export function resetTallyForTests() {
  totals = null;
}
