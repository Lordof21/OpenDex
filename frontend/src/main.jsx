import React from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeProvider } from './state/ThemeContext.jsx';
import { installLogTransport } from './lib/logTransport.js';
import { initLanguage } from './i18n/index.js';
import './index.css';

if (!new URLSearchParams(window.location.search).has('standby')) installLogTransport();   // no backend to send to while off

if (new URLSearchParams(window.location.search).has('pipghost')) {
  // A PiP's resize ghost (window/pip/pipGhostWindow.js): only a dashed box — no app, no stores, no language file. It has to be up fast.
  import('./window/pip/PipGhostApp.jsx').then(({ default: PipGhostApp }) => {
    createRoot(document.getElementById('root')).render(<PipGhostApp />);
  });
} else if (new URLSearchParams(window.location.search).has('standby')) {
  // OpenDeX is off (src-tauri/standby.rs): a Start button and nothing else — nothing here may call the backend.
  initLanguage()
    .catch(() => {})
    .then(() => import('./standby/StandbyPanel.jsx'))
    .then(({ default: StandbyPanel }) => {
      createRoot(document.getElementById('root')).render(
        <ThemeProvider>
          <StandbyPanel />
        </ThemeProvider>,
      );
    });
} else if (new URLSearchParams(window.location.search).has('app')) {
  // One of OpenDeX's own apps in its own OS window (window mode): without the desktop.
  const params = new URLSearchParams(window.location.search);
  initLanguage()
    .catch(() => {})
    .then(() => import('./window/OwnAppRoot.jsx'))
    .then(({ default: OwnAppRoot }) => {
      createRoot(document.getElementById('root')).render(
        <ThemeProvider>
          <OwnAppRoot kind={params.get('app')} winId={params.get('win')} />
        </ThemeProvider>,
      );
    });
} else if (new URLSearchParams(window.location.search).has('flyout')) {
  // The tray quick panel: its own small page, without the desktop, the video decoders or the keymapper.
  initLanguage()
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
  initLanguage()
    .catch(() => {}) // dil dosyası okunamazsa Türkçe ile açılır
    .then(() => import('./App.jsx'))
    .then(({ default: App }) => {
      createRoot(document.getElementById('root')).render(
        <React.StrictMode>
          <ThemeProvider>
            <App />
          </ThemeProvider>
        </React.StrictMode>,
      );
    });
}
