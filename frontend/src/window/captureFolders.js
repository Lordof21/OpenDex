// Where screenshots and videos are saved: the shell keeps the two folders (src-tauri/src/capture.rs). The page never names a path to
// write to — it asks the shell to open its own folder picker, and to forget the choice again. Outside the desktop app (a plain
// browser: downloads) there is nothing to choose, so every call answers "not available".
import { inTauri } from '../lib/isTauri.js';
import { logger } from '../lib/logger.js';

export const KINDS = ['screenshots', 'videos'];

export const foldersAvailable = () => inTauri();

async function call(command, args) {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke(command, args);
}

/** `{ screenshots: { path, custom, fallback }, videos: { … } }`, or null (no desktop app / the shell did not answer). */
export async function readFolders() {
  if (!inTauri()) return null;
  try {
    return await call('capture_folders');
  } catch (err) {
    logger.warn('capture', 'kayıt klasörleri okunamadı', err);
    return null;
  }
}

/** The shell's folder picker for one kind. Returns the folders after the choice; null when cancelled; throws when the folder cannot be written to. */
export async function pickFolder(kind) {
  if (!inTauri()) return null;
  return call('capture_pick_folder', { kind });
}

/** Back to Pictures\OpenDeX / Videos\OpenDeX. */
export async function resetFolder(kind) {
  if (!inTauri()) return null;
  return call('capture_reset_folder', { kind });
}

/** Shows a capture in its folder (the shell only does it for files it wrote). */
export async function revealCapture(path) {
  if (!inTauri()) return false;
  try {
    await call('capture_reveal', { path });
    return true;
  } catch (err) {
    logger.warn('capture', 'klasörde gösterilemedi', err);
    return false;
  }
}

/** The last part of a path, whichever slash it uses. */
export const baseName = (path) => String(path || '').split(/[\\/]/).filter(Boolean).pop() || '';
