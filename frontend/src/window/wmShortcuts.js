// Pencere yöneticisi kısayollarının TEK tanıma tablosu (saf; store/DOM bağımlılığı yok).
//
// İki tüketici aynı tabloyu okur, birbirinden ayrışamaz:
//   - store/shortcutsSlice.js  → kısayolu uygular (pencereyi kapat/küçült, paneli aç…)
//   - input/keyboardInject.js  → `isWindowManagerShortcut`: tanınan tuşlar telefona ASLA iletilmez
// Eskiden enjeksiyon katmanı yalnız Alt+Tab ve Ctrl+W'yi biliyordu; Ctrl+M / Ctrl+Shift+F / Ctrl+Alt+Ok /
// Win+D hem uygulanıyor hem de telefona "Ctrl+M" olarak gönderiliyordu.

import { pcKeys } from '../input/macKeys.js';
import { t } from '../i18n/index.js';

const ARROWS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

export const WM_ACTIONS = Object.freeze({
  switchWindow: 'switch-window',
  help: 'help',
  closeWindow: 'close-window',
  minimizeWindow: 'minimize-window',
  fullscreen: 'fullscreen',
  leaveFullscreen: 'leave-fullscreen',
  workspaceArrow: 'workspace-arrow',
  dexQuickPanel: 'dex-quick-panel',
  showDesktop: 'show-desktop',
  openFiles: 'open-files',
  toggleKeymap: 'toggle-keymap',
  screenshot: 'screenshot',
  area: 'area',
  record: 'record',
  snapArrow: 'snap-arrow',
});

/**
 * Olay bir WM kısayoluysa eylem kimliğini, değilse null döner. `fullscreen`: odaktaki pencere tam ekranda; Esc
 * ancak o zaman bizimdir (tam ekrandan çıkarır), yoksa telefona gider.
 *
 * `game`: odaktaki pencere OYUN KİPİNDE (aktif tuş düzeni var). Oyuncu Ctrl'ü fareyi serbest bırakmak için basılı tutup W ile ilerler:
 * Ctrl+W oyunu KAPATIR (uygulama da telefonda öldürülür — 2026-10-16 00:23 olayı). Oyun kipinde yalnız bu iki "Ctrl + tek tuş" kısayolu
 * (Ctrl+W kapat, Ctrl+M küçült) kapalıdır ve tuş oyuna gider; Alt / Shift / Win'li kombinasyonlar oyunda rastlantıyla basılmaz, aynen çalışır.
 *
 * `layout`: odaktaki pencerenin/görevin KAYITLI bir tuş düzeni var (açık ya da kapalı). Ctrl+G ancak o zaman düzeni açıp kapatır; düzeni
 * olmayan pencerede Ctrl+G uygulamanındır (Chrome'da "sonrakini bul").
 */
export function matchWmShortcut(event, { game = false, layout = false, fullscreen = false } = {}) {
  const e = pcKeys(event);
  if (!e || typeof e.key !== 'string') return null;
  const key = e.key.toLowerCase();

  // Ctrl+Tab / Ctrl+Shift+Tab → pencereler arası geçiş. Alt+Tab da tanınır, ama Windows onu uygulamaya iletmez.
  if (e.key === 'Tab' && !e.metaKey && (e.altKey || (!game && e.ctrlKey))) return WM_ACTIONS.switchWindow;
  if (fullscreen && key === 'escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) return WM_ACTIONS.leaveFullscreen;
  // F1 → kısayol listesi
  if (!game && e.key === 'F1' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) return WM_ACTIONS.help;
  // Ctrl+W → odaktaki paneli kapat
  if (!game && e.ctrlKey && !e.altKey && !e.shiftKey && key === 'w') return WM_ACTIONS.closeWindow;
  // Ctrl+M → odaktaki paneli küçült
  if (!game && e.ctrlKey && !e.altKey && !e.shiftKey && key === 'm') return WM_ACTIONS.minimizeWindow;
  // Ctrl+G → odaktaki pencerenin tuş düzenini aç / kapat (oyun kipinden çıkıp normal dokunmaya dönmek için; düzen silinmez)
  if (layout && e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && key === 'g') return WM_ACTIONS.toggleKeymap;
  // Ctrl+Shift+F → mutlak tam ekran
  if (e.ctrlKey && e.shiftKey && key === 'f') return WM_ACTIONS.fullscreen;
  // Win+Ok → Windows'un yerleştirme tuşları (sol/sağ yarı, köşe, kapla, geri al, küçült). Windows kabuğu Win+Ok'u çoğu zaman
  // uygulamaya HİÇ iletmez (OpenDeX'in kendi penceresini yerleştirir); aynısı Alt+Shift+Ok ile de yapılır. Oyun kipinde yalnız Win'li.
  if (ARROWS.has(e.key) && !e.ctrlKey) {
    if (e.metaKey && !e.altKey && !e.shiftKey) return WM_ACTIONS.snapArrow;
    if (!game && e.altKey && e.shiftKey && !e.metaKey) return WM_ACTIONS.snapArrow;
  }
  // Ctrl+Alt+Yukarı/Aşağı → Workspace görevini tomurcukla / çalışma alanına geri gönder
  // (Win+Shift+Ok'un OS pencere-taşıma kısayoluyla çakışmaması için özellikle bu kombinasyon)
  if (e.ctrlKey && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return WM_ACTIONS.workspaceArrow;
  // Ctrl+Alt+D → DeX hızlı ayar paneli. `code` ile de eşleşir: Ctrl+Alt bazı düzenlerde AltGr sayıldığı
  // için `key` başka bir karakter olabilir.
  if (e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey && (key === 'd' || e.code === 'KeyD')) {
    return WM_ACTIONS.dexQuickPanel;
  }
  // Ctrl+Shift+E → Dosyalar penceresini aç / öne getir
  if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && key === 'e') return WM_ACTIONS.openFiles;
  // Ctrl+Shift+S → odaktaki pencerenin ekran görüntüsü (Resimler\OpenDeX + pano)
  if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && key === 's') return WM_ACTIONS.screenshot;
  // Ctrl+Shift+A → odaktaki pencerenin bir bölümünü fareyle seç (ekran görüntüsü ya da video)
  if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && key === 'a') return WM_ACTIONS.area;
  // Ctrl+Alt+R → odaktaki pencerenin video kaydını başlat / durdur (Ctrl+Shift+R tarayıcıda "yeniden yükle"dir)
  if (e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey && (key === 'r' || e.code === 'KeyR')) return WM_ACTIONS.record;
  // Win+D veya Ctrl+Shift+D → masaüstünü göster
  if ((e.metaKey || (e.ctrlKey && e.shiftKey)) && key === 'd') return WM_ACTIONS.showDesktop;

  return null;
}

/**
 * The list F1 shows (ShortcutsDialog) and the tooltips quote. One row per thing a person would look up; every row's keys are
 * recognised above (wmShortcuts.test.js presses each of them).
 */
export const SHORTCUTS = [
  { group: 'windows', action: WM_ACTIONS.switchWindow, keys: ['Ctrl', 'Tab'], label: () => t('keys.switch') },
  { group: 'windows', action: WM_ACTIONS.closeWindow, keys: ['Ctrl', 'W'], label: () => t('keys.close') },
  { group: 'windows', action: WM_ACTIONS.minimizeWindow, keys: ['Ctrl', 'M'], label: () => t('keys.minimize') },
  { group: 'windows', action: WM_ACTIONS.fullscreen, keys: ['Ctrl', 'Shift', 'F'], label: () => t('keys.fullscreen') },
  { group: 'windows', action: WM_ACTIONS.snapArrow, keys: ['Alt', 'Shift', '←'], label: () => t('keys.snap') },
  { group: 'windows', action: WM_ACTIONS.workspaceArrow, keys: ['Ctrl', 'Alt', '↓'], label: () => t('keys.to_workspace') },
  { group: 'windows', action: WM_ACTIONS.workspaceArrow, keys: ['Ctrl', 'Alt', '↑'], label: () => t('keys.from_workspace') },
  { group: 'windows', action: WM_ACTIONS.showDesktop, keys: ['Ctrl', 'Shift', 'D'], label: () => t('keys.desktop') },
  { group: 'go', action: null, keys: ['Ctrl', 'K'], label: () => t('keys.apps') },   // App.jsx: the settings window has a search of its own on it
  { group: 'go', action: WM_ACTIONS.dexQuickPanel, keys: ['Ctrl', 'Alt', 'D'], label: () => t('keys.quick') },
  { group: 'go', action: WM_ACTIONS.openFiles, keys: ['Ctrl', 'Shift', 'E'], label: () => t('keys.files') },
  { group: 'go', action: WM_ACTIONS.toggleKeymap, keys: ['Ctrl', 'G'], label: () => t('keys.keymap') },
  { group: 'go', action: WM_ACTIONS.help, keys: ['F1'], label: () => t('keys.help') },
  { group: 'capture', action: WM_ACTIONS.screenshot, keys: ['Ctrl', 'Shift', 'S'], label: () => t('keys.screenshot') },
  { group: 'capture', action: WM_ACTIONS.area, keys: ['Ctrl', 'Shift', 'A'], label: () => t('keys.area') },
  { group: 'capture', action: WM_ACTIONS.record, keys: ['Ctrl', 'Alt', 'R'], label: () => t('keys.record') },
];

/** "Kapat · Ctrl+W": a button's tooltip with the key that does the same. */
export const withShortcut = (label, action) => {
  const row = SHORTCUTS.find((s) => s.action === action);
  return row ? `${label} · ${row.keys.join('+')}` : label;
};
