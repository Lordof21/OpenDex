import React from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeProvider } from './state/ThemeContext.jsx';
import { installLogTransport } from './lib/logTransport.js';
import { initLanguage } from './i18n/index.js';
import { loadPlatform } from './lib/platform.js';
import { installPointerFocus } from './lib/pointerFocus.js';
import FlyoutTooltips from './ui/FlyoutTooltips.jsx';
import './index.css';

const params = new URLSearchParams(window.location.search);
if (!params.has('standby')) installLogTransport();   // no backend to send to while off
installPointerFocus();

/** The system first (texts and the video decoder depend on it), then the language. */
const start = () => loadPlatform().then(initLanguage);

if (params.has('pipghost')) {
  // Legacy fallback only (Windows uses native Win32 pip_ghost.rs with zero WebView2).
  import('./window/pip/PipGhostApp.jsx').then(({ default: PipGhostApp }) => {
    createRoot(document.getElementById('root')).render(<PipGhostApp />);
  });
} else if (params.has('pip')) {
  // Popped-out OS stream window: load PipApp directly without pulling Desktop/Wallpaper/Settings/Taskbar from App.jsx.
  const winId = params.get('pip');
  start()
    .catch(() => {})
    .then(() => import('./window/PipApp.jsx'))
    .then(({ default: PipApp }) => {
      createRoot(document.getElementById('root')).render(
        <ThemeProvider>
          <PipApp winId={winId} />
          <FlyoutTooltips titlesOnly />
        </ThemeProvider>,
      );
    });
} else if (params.has('wspip')) {
  // Popped-out Workspace task window: load WorkspacePipApp directly without App.jsx.
  const taskWindowId = params.get('wspip');
  start()
    .catch(() => {})
    .then(() => import('./window/workspacePip/WorkspacePipApp.jsx'))
    .then(({ default: WorkspacePipApp }) => {
      createRoot(document.getElementById('root')).render(
        <ThemeProvider>
          <WorkspacePipApp taskWindowId={taskWindowId} />
          <FlyoutTooltips titlesOnly />
        </ThemeProvider>,
      );
    });
} else if (params.has('standby')) {
  // OpenDeX is off (src-tauri/standby.rs): a Start button and nothing else — nothing here may call the backend.
  start()
    .catch(() => {})
    .then(() => import('./standby/StandbyPanel.jsx'))
    .then(({ default: StandbyPanel }) => {
      createRoot(document.getElementById('root')).render(
        <ThemeProvider>
          <StandbyPanel />
        </ThemeProvider>,
      );
    });
} else if (params.has('app')) {
  // One of OpenDeX's own apps in its own OS window (window mode): without the desktop.
  start()
    .catch(() => {})
    .then(() => import('./window/OwnAppRoot.jsx'))
    .then(({ default: OwnAppRoot }) => {
      createRoot(document.getElementById('root')).render(
        <ThemeProvider>
          <OwnAppRoot kind={params.get('app')} winId={params.get('win')} />
          <FlyoutTooltips titlesOnly />
        </ThemeProvider>,
      );
    });
} else if (params.has('pick')) {
  // The button beside Windows' "Open" window: a few words and a menu, in a window of their own.
  start()
    .catch(() => {})
    .then(() => import('./pick/PickApp.jsx'))
    .then(({ default: PickApp }) => {
      createRoot(document.getElementById('root')).render(
        <ThemeProvider>
          <PickApp />
        </ThemeProvider>,
      );
    });
} else if (params.has('flyout')) {
  // The tray quick panel: its own small page, without the desktop, the video decoders or the keymapper.
  start()
    .catch(() => {})
    .then(() => import('./flyout/FlyoutApp.jsx'))
    .then(({ default: FlyoutApp }) => {
      createRoot(document.getElementById('root')).render(
        <ThemeProvider>
          <FlyoutApp />
        </ThemeProvider>,
      );
    });
} else {
  // Uygulama, dil yüklendikten SONRA içe aktarılır: modül düzeyindeki `t()` çağrıları da doğru dili görür (i18n/index.js).
  start()
    .catch(() => {}) // dil dosyası okunamazsa Türkçe ile açılır
    .then(() => import('./App.jsx'))
    .then(({ default: App }) => {
      createRoot(document.getElementById('root')).render(
        <React.StrictMode>
          <ThemeProvider>
            <App />
            {/* A plain `title` anywhere on the page (the app drawer's tiles, title bars, Settings) is drawn in the app's own style. */}
            <FlyoutTooltips titlesOnly />
          </ThemeProvider>
        </React.StrictMode>,
      );
    });
}
