// Project settings + desktop layout persistence client.

import { api } from '../lib/api.js';

const listeners = new Set();

export function subscribeSettings(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function getSettings() {
  return api.get('/api/settings');
}

// Yalnız DEĞİŞEN alanlar gider; gerisini arka uç o anki değerleriyle korur (iki pencere ya da tepsi paneli birbirinin ayarını silemez).
// Kayıtlar sıraya girer: art arda iki değişiklik arka uca istendikleri sırayla varır.
let saveChain = Promise.resolve();

export function saveSettings(patch) {
  const run = saveChain.then(async () => {
    const saved = await api.patch('/api/settings', patch);
    listeners.forEach((fn) => fn(saved));
    return saved;
  });
  saveChain = run.catch(() => {});
  return run;
}

export async function getAppLayout() {
  return api.get('/api/layout');
}

export async function saveAppLayout(layout) {
  return api.put('/api/layout', layout);
}
