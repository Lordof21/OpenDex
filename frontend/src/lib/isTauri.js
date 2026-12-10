/** Are we inside the desktop shell (and not a plain browser)? */
export const inTauri = () =>
  typeof window !== 'undefined' && Boolean(window.__TAURI__ || window.__TAURI_INTERNALS__ || window.__TAURI_IPC__);
