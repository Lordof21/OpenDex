// Which icons were fetched anew from the phone, and when. The page keeps an icon under its address for a day, so everything that shows
// one (desktop, title bar, taskbar, launcher, notifications) has to ask under the same new address. Kept over a reload, and the
// other windows of OpenDeX (picture in picture, tray panel) hear of it.
import { create } from 'zustand';

const KEY = 'opendex.iconVersions';

function read() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(KEY) || '{}');
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  } catch {
    return {};
  }
}

export const useIconVersions = create(() => read());

export function iconRenewed(pkg) {
  useIconVersions.setState({ [pkg]: Date.now() });
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...read(), [pkg]: useIconVersions.getState()[pkg] }));
  } catch {
    /* without storage it holds until the next reload */
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === KEY) useIconVersions.setState(read());
  });
}
