// The shell's own few words (tray menu, tooltip) in the interface's language: src-tauri/texts.rs keeps the last ones on disk.
import { invokeShell } from '../lib/tauriShell.js';
import { t } from '../i18n/index.js';

export const shellTexts = () => ({
  panel: t('shell.panel'),
  dex: t('shell.dex'),
  settings: t('common.ayarlar'),
  wait: t('closing.close'),
  quit: t('closing.quit'),
  start: t('shell.start'),
  off: t('standby.title'),
  // For the icon of the remote control process (backend/opendex_remote/tray.py), which fills in the names itself.
  remote_connected: t('shell.remote_connected', { name: '{name}' }),
  remote_cut: t('shell.remote_cut'),
  remote_forbid: t('shell.remote_forbid'),
  remote_open: t('shell.remote_open'),
  remote_file: t('shell.remote_file', { name: '{name}' }),
  remote_files: t('shell.remote_files', { count: '{count}' }),
  remote_text: t('shell.remote_text'),
});

export const sendShellTexts = () => invokeShell('set_shell_texts', { texts: shellTexts() });
