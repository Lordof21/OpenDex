// The wire between the tray panel and the main window (both are separate webviews; Tauri events are the only link).

/** main → panel: { windows, desktopVisible } */
export const STATE_EVENT = 'opendex:desktop-state';
/** panel → main: "send me the state" (on load and whenever the panel is shown). */
export const HELLO_EVENT = 'opendex:panel-hello';
/** panel → main: panel was hidden (main stops pushing live window snapshots until the next HELLO_EVENT). */
export const PANEL_HIDDEN_EVENT = 'opendex:panel-hidden';
/** panel → main: { type, ...arguments } — see desktopHost.js `runCommand`. */
export const COMMAND_EVENT = 'opendex:desktop-command';

/** Window-store actions the panel may run in the main window (DexSettings calls them as if they were local). */
export const MIRRORED_ACTIONS = Object.freeze([
  'setWindowFitMode',
  'setHeaderMode',
  'setWindowDpiPolicy',
  'setWindowPrelanding',
  'setWindowOverride',           // resolution strategy and Flex DP lock of one window
  'applyDynamicResolutionToOpenWindows',
  'closeWindow',
  'handoffWindowToPhone',
  'reclaimWindow',
  'focusWindow',                 // the window tab's picker: focus follows in both places
]);

/** Shell → main window: the desktop was hidden to the tray. */
export const DESKTOP_HIDDEN_EVENT = 'opendex://desktop-hidden';
/** Shell → main window: shown again, with what to open (`'settings'` or null). */
export const DESKTOP_SHOW_EVENT = 'opendex://desktop-show';
/** The shell asks the main window before quitting (tray, panel, X with quit-on-close): desktop.rs. */
export const QUIT_REQUEST_EVENT = 'opendex://quit-requested';
/** Shell → panel: the desktop came on screen (true) or left it (false). */
export const DESKTOP_VISIBLE_EVENT = 'opendex://desktop-visible';
/** Shell → panel: it came on screen (true) or left it (false). */
export const PANEL_VISIBILITY_EVENT = 'opendex://flyout-visibility';
/** Shell → main window: the X was clicked and nobody has said yet what it does (shell/closeAction.js). */
export const CLOSE_REQUEST_EVENT = 'opendex://close-requested';
