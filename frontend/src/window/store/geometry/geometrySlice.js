// Window geometry & resolution negotiation: drag/resize, maximize/fullscreen/snap,
// per-window property toggles (pin/lock/fit-mode/header/DPI policy), and the dynamic
// resolution re-negotiation that runs on settings changes.
//
// Mode transitions (normal / snapped / maximized / fullscreen) are PLANNED by the pure
// functions in ../windowModel.js (table-tested); this slice only applies a plan and negotiates
// the stream resolution for the plan's target box. Two rules that used to be violated here:
//   * The NORMAL box (`_prevX/Y/W/H`) is written ONCE, when leaving 'normal' — never while
//     snapped/maximized/fullscreen (13).
//   * `commitResize(w, h)` carries the STREAM resolution; it must never be written into the
//     window's CSS box nor persisted as window geometry.
//
// Split by concern (each file below is one of them); this file only puts them together:
//   transitions.js         applying a mode plan, with per-window "newest wins"
//   modeSlice.js           snap / maximize / fullscreen / pin / drag
//   windowSettingsSlice.js per-window overrides: DPI policy, header, lock, pre-landing, fit mode
//   pendingResizeSlice.js  waiting for the first frame of a new size
//   resolutionSlice.js     re-negotiation after a settings change
//   commitResizeSlice.js   the backend resize request

import { createCommitResizeSlice } from './commitResizeSlice.js';
import { createModeSlice } from './modeSlice.js';
import { createPendingResizeSlice } from './pendingResizeSlice.js';
import { createResolutionSlice } from './resolutionSlice.js';
import { createTransitions } from './transitions.js';
import { createWindowSettingsSlice } from './windowSettingsSlice.js';

export function createGeometrySlice(set, get) {
  const transitions = createTransitions(set, get);
  return {
    ...createModeSlice(set, get, transitions),
    ...createWindowSettingsSlice(set, get, transitions),
    ...createPendingResizeSlice(set, get),
    ...createResolutionSlice(set, get),
    ...createCommitResizeSlice(set, get),
  };
}
