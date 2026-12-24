// The shell's own few words (tray menu, tooltip) in the interface's language: src-tauri/texts.rs keeps the last ones on disk.
import { invokeShell } from '../lib/tauriShell.js';
import { t } from '../i18n/index.js';

export const shellTexts = () => ({
  panel: t('shell.panel'),
  dex: t('shell.dex'),
  settings: t('common.ayarlar'),
  wait: t('shell.wait'),
  quit: t('shell.quit'),
  start: t('shell.start'),
  off: t('shell.off'),
});

export const sendShellTexts = () => invokeShell('set_shell_texts', { texts: shellTexts() });
