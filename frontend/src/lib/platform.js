// Which system the desktop app runs on (src-tauri/src/platform.rs). Asked once, before the first render, and then read without waiting.
import { inTauri } from './isTauri.js';

/** What a page that has no shell behaves like (a browser during development), and what an older shell without the command was. */
const WINDOWS = Object.freeze({ os: 'windows', engine: 'WebView2', trayClick: true, windowPlacement: true, desktop: '' });

let current = WINDOWS;

export async function loadPlatform() {
  if (!inTauri()) return current;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    current = Object.freeze({ ...WINDOWS, ...(await invoke('platform_info')) });
  } catch {
    // an older shell: it only ran on Windows
  }
  return current;
}

export const platform = () => current;
export const isWindows = () => current.os === 'windows';
/** The system's own name, as its users write it. */
export const systemName = () => ({ windows: 'Windows', macos: 'macOS', linux: 'Linux' })[current.os];
export const isMac = () => current.os === 'macos';

/** Tests only. */
export const setPlatformForTest = (next) => {
  current = next ? { ...WINDOWS, ...next } : WINDOWS;
};
