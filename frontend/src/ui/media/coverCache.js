// Covers already loaded in this page, with their size. A cover that travels from the small card to the big poster (and
// back) must be there on the first frame: no skeleton, no fade, no box that changes shape on the way.
const MAX = 40;
const known = new Map();   // compact key → { w, h }

/** Compact cache key so 100–400 KB base64 `data:` album covers are never pinned in Map keys. */
export function artCacheKey(src) {
  if (!src || typeof src !== 'string') return '';
  if (src.length <= 160) return src;
  let h = 2166136261;
  const step = Math.max(1, Math.floor(src.length / 64));
  for (let i = 0; i < src.length; i += step) {
    h ^= src.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const mid = src.length >> 1;
  return `d:${src.length}:${(h >>> 0).toString(36)}:${src.slice(0, 24)}:${src.slice(mid, mid + 16)}:${src.slice(-16)}`;
}

export const knownCover = (src) => {
  const key = artCacheKey(src);
  return key ? known.get(key) ?? null : null;
};

export function rememberCover(src, size) {
  const key = artCacheKey(src);
  if (!key || !size?.w || !size?.h) return;
  known.delete(key);
  known.set(key, { w: size.w, h: size.h });
  if (known.size > MAX) known.delete(known.keys().next().value);
}
