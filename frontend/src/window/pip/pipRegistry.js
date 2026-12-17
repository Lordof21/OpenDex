// Hangi pencerelerin görüntüsü şu an bir PiP penceresinde? Ana pencere bunu kendi store'unda bilmez (PiP ayrı bir webview); ama bazı işler
// o pencere için ANA pencerede yapılmamalıdır: örn. telefondan geri dönünce "pencereyi kendi kutusuna göre uzlaştır" — akışı gösteren PiP'tir,
// DeX penceresinin kutusuna göre boyut istemek PiP'in görüntüsünü bozar.

const open = new Set();
const listeners = new Set();

function notify() {
  listeners.forEach((fn) => {
    try { fn(); } catch { /* listener error */ }
  });
}

export const markPipOpen = (windowId) => {
  if (open.has(windowId)) return;
  open.add(windowId);
  notify();
};
export const markPipClosed = (windowId) => {
  if (!open.delete(windowId)) return;
  notify();
};
export const isInPip = (windowId) => open.has(windowId);
export const onPipRegistryChange = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
