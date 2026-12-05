// One header at a time inside the Workspace. A Workspace window has two hover headers that can want the same spot: its OWN (slides down
// when the cursor hits the top edge fast) and the header of a freeform TASK inside it (the task's top strip). A task sitting at the top
// edge made one sweep of the cursor open both. The rule: the most specific one wins — while any task header is open the Workspace's own
// header stays shut (and one already open closes); it comes back as soon as the cursor has left the task header.
import { useSyncExternalStore } from 'react';

const open = new Set();
const listeners = new Set();

export function setTaskHeaderOpen(taskId, isOpen) {
  if (isOpen === open.has(taskId)) return;
  if (isOpen) open.add(taskId);
  else open.delete(taskId);
  listeners.forEach((listener) => listener());
}

export function anyTaskHeaderOpen() {
  return open.size > 0;
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAnyTaskHeaderOpen() {
  return useSyncExternalStore(subscribe, anyTaskHeaderOpen, () => false);
}

// A task covering the Workspace's top edge (maximized in it) would keep the Workspace header out of reach for good. The way in: the cursor
// RESTS on the top edge for a moment (EDGE_DWELL_MS) — that deliberate wait makes the Workspace's own header win: task headers stay shut
// while it is open.
export const EDGE_DWELL_MS = 2000;
export const EDGE_DWELL_PX = 6;
let containerWins = false;

export function setContainerHeaderWins(wins) {
  if (wins === containerWins) return;
  containerWins = wins;
  listeners.forEach((listener) => listener());
}

export function useContainerHeaderWins() {
  return useSyncExternalStore(subscribe, () => containerWins, () => false);
}
