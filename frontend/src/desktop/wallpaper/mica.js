// "Mica" for the taskbar: a SMALL, soft copy of the wallpaper (96×54, ~5 KB) that the bar paints as its background, fixed to the screen
// (index.css `.mica`). The wallpaper under the bar then shows through blurred without a live `backdrop-filter` (which GPU-blurs the area
// again whenever anything behind it changes). Made once per wallpaper; the page scales it up smoothly, which is the blur. Costs a few
// KB — decoded it is 96 × 54 × 4 bytes.
//
//   source   a picture of the user's (its blob URL) or a built-in art whose CSS image is a `url("…")` (an SVG); a colour-only or
//            gradient-only wallpaper has no picture to copy: its colour alone is the copy.
//   look     filled with the wallpaper's colour, the picture drawn over it (cover), softened once more, and the dim applied (the layer
//            above the wallpaper darkens it by `dim` %, so the copy is darkened the same).

export const MICA_W = 96;
export const MICA_H = 54;

/** The picture to copy from a resolved wallpaper, or null. `url` is the staged blob URL of a user picture. */
export function micaSource(wp, url) {
  if (wp?.kind === 'image') return url || null;
  const image = typeof wp?.image === 'string' ? wp.image : '';
  const match = /url\(\s*"([^"]+)"\s*\)/.exec(image) || /url\(\s*'([^']+)'\s*\)/.exec(image);
  return match ? match[1] : null;
}

/** cover: the source drawn so it fills the target, centred. Returns the draw rectangle. */
export function coverRect(srcW, srcH, w = MICA_W, h = MICA_H) {
  if (!(srcW > 0 && srcH > 0)) return { x: 0, y: 0, w, h };
  const scale = Math.max(w / srcW, h / srcH);
  const dw = srcW * scale;
  const dh = srcH * scale;
  return { x: (w - dw) / 2, y: (h - dh) / 2, w: dw, h: dh };
}

async function loadImage(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

/** @returns {Promise<Blob|null>} null where there is no OffscreenCanvas (tests) or drawing failed */
export async function buildMicaBlob({ color, src, dim = 0 }) {
  if (typeof OffscreenCanvas !== 'function') return null;
  try {
    const canvas = new OffscreenCanvas(MICA_W, MICA_H);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = color || '#808080';
    ctx.fillRect(0, 0, MICA_W, MICA_H);
    if (src) {
      try {
        const img = await loadImage(src);
        const r = coverRect(img.naturalWidth, img.naturalHeight);
        ctx.drawImage(img, r.x, r.y, r.w, r.h);
      } catch { /* the colour alone */ }
    }
    ctx.filter = 'blur(1.5px)';
    ctx.drawImage(canvas, 0, 0);
    ctx.filter = 'none';
    if (dim > 0) {
      ctx.fillStyle = `rgba(0,0,0,${Math.min(0.6, dim / 100)})`;
      ctx.fillRect(0, 0, MICA_W, MICA_H);
    }
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  } catch {
    return null;
  }
}

let current = null;

/** Puts the copy where `.mica` reads it (`--mica-image` on the root); the previous copy's URL is released. null removes it. */
export function applyMica(blob) {
  const root = typeof document !== 'undefined' ? document.documentElement : null;
  if (!root) return;
  const previous = current;
  current = blob ? URL.createObjectURL(blob) : null;
  if (current) root.style.setProperty('--mica-image', `url("${current}")`);
  else root.style.removeProperty('--mica-image');
  if (previous) setTimeout(() => URL.revokeObjectURL(previous), 1000);
}
