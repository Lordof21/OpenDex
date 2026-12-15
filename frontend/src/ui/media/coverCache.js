// Covers already loaded in this page, with their size. A cover that travels from the small card to the big poster (and
// back) must be there on the first frame: no skeleton, no fade, no box that changes shape on the way.
const MAX = 40;
const known = new Map();   // src → { w, h }

export const knownCover = (src) => (src ? known.get(src) ?? null : null);

export function rememberCover(src, size) {
  if (!src || !size?.w || !size?.h) return;
  known.delete(src);
  known.set(src, { w: size.w, h: size.h });
  if (known.size > MAX) known.delete(known.keys().next().value);
}
