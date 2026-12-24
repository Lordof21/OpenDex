// Window-manager shortcut layer — Ctrl+Tab, F1, Ctrl+W, Ctrl+M, Ctrl+Shift+F, Ctrl+Alt+Ok,
// Ctrl+Alt+D (DeX hızlı ayarları), Win+D. Tanıma tablosu wmShortcuts.js'dedir (enjeksiyon katmanıyla ORTAK);
// tanınan tuşlar burada uygulanır ve telefona hiçbir zaman iletilmez.

import { useSystemStore } from '../../state/systemStore.js';
import { takeScreenshot } from '../screenshot.js';
import { toggleRecording } from '../recording.js';
import { openArea } from '../captureStore.js';
import { WM_ACTIONS, matchWmShortcut } from '../wmShortcuts.js';
import { hasLayout, isGameMode, toggleLayoutFor } from '../../keymapper/keymapStore.js';
import { t } from '../../i18n/index.js';

/** Everything the switcher can go to, the one in use first: windows by when they were last in front, minimised ones after them. */
function switchable(windows) {
  const byUse = [...windows].sort((a, b) => Number(a.minimized) - Number(b.minimized) || b.zIndex - a.zIndex);
  const items = byUse.map((w) => ({ id: w.id, window: w }));
  const { settingsOpen, settingsMinimized, settingsFocused } = useSystemStore.getState();
  if (!settingsOpen) return items;
  const settings = { id: 'opendex', settings: true };
  if (settingsFocused && !settingsMinimized) return [settings, ...items];
  return [...items.slice(0, 1), settings, ...items.slice(1)];
}

export function createShortcutsSlice(set, get) {
  return {
    /** The window switcher while its key is held (AltTabSwitcher.jsx draws it): { items, index, heldKey } or null. */
    switcher: null,

    stepSwitcher(step, heldKey) {
      set((s) => {
        const items = s.switcher?.items ?? switchable(s.windows);
        if (items.length < 2 && !s.switcher) return {};
        const index = ((s.switcher?.index ?? 0) + step + items.length) % items.length;
        return { switcher: { items, index, heldKey: s.switcher?.heldKey ?? heldKey } };
      });
    },

    /** `go`: to the picked one. False: the switcher closes and nothing moves. */
    endSwitcher(go) {
      const picked = get().switcher;
      set({ switcher: null });
      const item = go && picked?.items[picked.index];
      if (!item) return;
      if (item.settings) {
        useSystemStore.getState().restoreSettings();
        return;
      }
      const win = get().windows.find((w) => w.id === item.id);   // closed meanwhile: nothing to go to
      if (!win) return;
      if (win.minimized) get().restoreWindow(win.id);
      get().focusWindow(win.id);
    },

    /**
     * Returns true when the event was consumed — callers MUST stop
     * propagation so the key never reaches keyboardInject.
     */
    handleWindowManagerShortcut(domEvent) {
      const { windows } = get();
      const focusedWindow = () => windows.find((w) => w.focused && !w.minimized);

      // Oyun kipi: odaktaki pencerenin (Workspace'te odaktaki görevin) aktif tuş düzeni var → Ctrl+W / Ctrl+M oyuna gider.
      const focusedNow = focusedWindow();
      const gameTarget = focusedNow?.isEcoWorkspace
        ? (focusedNow.tasks || []).find((task) => task.windowId === focusedNow.focusedTaskId && !task.handoffToPhone)
        : focusedNow && { windowId: focusedNow.id, package: focusedNow.package };
      const game = Boolean(gameTarget) && isGameMode(gameTarget.windowId, gameTarget.package);

      const layout = Boolean(gameTarget) && hasLayout(gameTarget.windowId, gameTarget.package);

      switch (matchWmShortcut(domEvent, { game, layout })) {
        case WM_ACTIONS.switchWindow:
          domEvent.preventDefault();
          get().stepSwitcher(domEvent.shiftKey ? -1 : 1, domEvent.altKey ? 'Alt' : domEvent.metaKey ? 'Meta' : 'Control');
          return true;

        case WM_ACTIONS.help:
          domEvent.preventDefault();
          useSystemStore.setState((s) => ({ shortcutsOpen: !s.shortcutsOpen }));
          return true;

        case WM_ACTIONS.toggleKeymap: {
          // Ctrl+G → tuş düzeni aç ↔ kapat (kapalıyken normal dokunma/tıklama; açınca fare yeniden yakalanır).
          domEvent.preventDefault();
          const enabled = gameTarget ? toggleLayoutFor(gameTarget.windowId, gameTarget.package) : null;
          if (enabled !== null) {
            useSystemStore.getState().pushToast?.(t(enabled ? 'window.tus_duzeni_acildi' : 'window.tus_duzeni_kapatildi'));
          }
          return true;
        }

        case WM_ACTIONS.screenshot: {
          domEvent.preventDefault();
          const focused = focusedWindow();
          if (focused) takeScreenshot(focused.id, focused.title);
          return true;
        }

        case WM_ACTIONS.record: {
          domEvent.preventDefault();
          const focused = focusedWindow();
          if (focused) toggleRecording(focused.id, focused.title);
          return true;
        }

        case WM_ACTIONS.area: {
          domEvent.preventDefault();
          const focused = focusedWindow();
          if (focused) openArea(focused.id, focused.title);
          return true;
        }

        case WM_ACTIONS.openFiles: {
          domEvent.preventDefault();
          get().openFilesWindow();
          return true;
        }

        case WM_ACTIONS.closeWindow: {
          domEvent.preventDefault();
          const focused = focusedWindow();
          if (focused) get().closeWindow(focused.id, 'shortcut:ctrl+w');
          return true;
        }

        case WM_ACTIONS.minimizeWindow: {
          domEvent.preventDefault();
          const focused = focusedWindow();
          if (focused) get().minimizeWindow(focused.id);
          return true;
        }

        case WM_ACTIONS.fullscreen: {
          domEvent.preventDefault();
          const focused = focusedWindow();
          if (focused) get().toggleFullscreen(focused.id);
          return true;
        }

        case WM_ACTIONS.snapArrow: {
          domEvent.preventDefault();
          const focused = focusedWindow();
          if (focused) get().moveWindowByArrow(focused.id, domEvent.key);
          return true;
        }

        case WM_ACTIONS.workspaceArrow: {
          // Ctrl+Alt+Yukarı/Aşağı Ok → odaktaki Eco Workspace görevini tomurcukla / bağımsız pencereyi
          // çalışma alanına geri gönder (Karar: Hibrit Pencereleme Faz 2 §5.1).
          domEvent.preventDefault();
          const focused = focusedWindow();
          if (focused?.isEcoWorkspace) {
            const lastTask = focused.tasks?.[focused.tasks.length - 1];
            if (domEvent.key === 'ArrowUp' && lastTask) get().popOutToDesktop(lastTask.windowId);
          } else if (focused && !focused.isEcoWorkspace) {
            if (domEvent.key === 'ArrowDown') get().dockToWorkspace(focused.id);
          }
          return true;
        }

        case WM_ACTIONS.dexQuickPanel: {
          // Tam ekran pencere görev çubuğunu gizlediği için panele başka yolla ulaşılamıyordu.
          domEvent.preventDefault();
          useSystemStore.getState().toggleDexQuickPanel();
          return true;
        }

        case WM_ACTIONS.showDesktop: {
          // Win+D or Ctrl+Shift+D → Show Desktop (minimize all / restore all toggle).
          domEvent.preventDefault();
          const hasVisible = windows.some((w) => !w.minimized);
          if (hasVisible) {
            windows.forEach((w) => {
              if (!w.minimized) get().minimizeWindow(w.id);
            });
          } else {
            windows.forEach((w) => get().restoreWindow(w.id));
          }
          return true;
        }

        default:
          break;
      }

      // Escape → exit absolute fullscreen for the active fullscreen window (durum gerektirdiği için tabloda değil).
      if (domEvent.key?.toLowerCase() === 'escape') {
        const fsWin = windows.find((w) => w.fullscreen && !w.minimized);
        if (fsWin) {
          domEvent.preventDefault();
          get().toggleFullscreen(fsWin.id);
          return true;
        }
      }

      return false;
    },
  };
}
