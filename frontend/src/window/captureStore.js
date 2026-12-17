// What the capture layer shows, per page: the selection mode on one window, and the shelf (what was just captured).
//
//   area   null, or { winId, title, mode: 'image' | 'video', phase: 'pick' | 'recording', fraction }
//          `pick`: the window is dimmed and a rectangle is being chosen. `recording`: a region video runs; the layer only
//          draws its frame (`fraction`: where it is, as fractions of the picture, so it follows a resize).
//   shelf  null, or what was captured last: { id, winId, kind, title, path, copied, silent, seconds, thumb }
import { create } from 'zustand';

export const useCaptureStore = create(() => ({ area: null, shelf: null }));

// The mode used last is where the next selection starts: someone who shot twice in a row wants to shoot a third time.
let lastMode = 'image';

export function openArea(winId, title, mode = lastMode) {
  lastMode = mode;
  useCaptureStore.setState({ area: { winId, title, mode, phase: 'pick', fraction: null } });
}

export function setAreaMode(mode) {
  const { area } = useCaptureStore.getState();
  if (!area || area.phase !== 'pick') return;
  lastMode = mode;
  useCaptureStore.setState({ area: { ...area, mode } });
}

/** The selection became a running recording. */
export function areaRecording(fraction) {
  const { area } = useCaptureStore.getState();
  if (area) useCaptureStore.setState({ area: { ...area, phase: 'recording', fraction } });
}

export function closeArea() {
  if (useCaptureStore.getState().area) useCaptureStore.setState({ area: null });
}

let shelfCount = 0;

function release(item) {
  if (item?.thumb) URL.revokeObjectURL(item.thumb);
}

export function showShelf(item) {
  release(useCaptureStore.getState().shelf);
  shelfCount += 1;
  useCaptureStore.setState({ shelf: { id: shelfCount, copied: false, silent: false, seconds: 0, thumb: null, ...item } });
}

export function hideShelf(id) {
  const { shelf } = useCaptureStore.getState();
  if (!shelf || (id !== undefined && shelf.id !== id)) return;
  release(shelf);
  useCaptureStore.setState({ shelf: null });
}
