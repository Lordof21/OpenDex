/** Geometry of the tasks inside a Workspace: stacking, hit testing, occlusion clipping, subpixel rounding. */

/**
 * VD uzayındaki bir noktada (vx, vy) duran EN ÜSTTEKİ canlı Workspace görevi. `tasks` z sırasındadır (sonuncu en üstte —
 * `focusWorkspaceTask` odaklananı sona alır); telefondaki (park) görev VD'de değildir.
 */
/**
 * Workspace görev çerçeveleri video üstünde SAYDAM katmandır: arkada kalan pencerenin çerçeve çizgisi/gölgesi, öndekinin pikselleri
 * üstüne çizilmeye devam eder. Bu kırpma, çerçevenin üstündeki pencerelerin kapladığı bölgeleri (çerçeveye göre px, `holes` =
 * [[x1, y1, x2, y2], …]) çerçeveden keser. Örtüşen delikler birleştirilir (koordinat sıkıştırma + ayrık hücreler: evenodd'da
 * çakışan iki delik yeniden dolardı). Çerçeveyi kesen delik yoksa undefined: halka/gölge olduğu gibi kalır.
 */
export function occlusionClipPath(frameW, frameH, holes) {
  const margin = 2000;
  const near = (holes || []).filter(([x1, y1, x2, y2]) => x2 > x1 && y2 > y1
    && x2 > -40 && y2 > -40 && x1 < frameW + 40 && y1 < frameH + 40);
  if (near.length === 0) return undefined;
  const xs = [...new Set(near.flatMap(([x1, , x2]) => [x1, x2].map(Math.round)))].sort((a, b) => a - b);
  const ys = [...new Set(near.flatMap(([, y1, , y2]) => [y1, y2].map(Math.round)))].sort((a, b) => a - b);
  const covered = (cx, cy) => near.some(([x1, y1, x2, y2]) => cx > x1 && cx < x2 && cy > y1 && cy < y2);
  let d = `M${-margin} ${-margin}H${frameW + margin}V${frameH + margin}H${-margin}Z`;
  for (let j = 0; j < ys.length - 1; j += 1) {
    const cy = (ys[j] + ys[j + 1]) / 2;
    let start = null;
    for (let i = 0; i <= xs.length - 1; i += 1) {
      const isCovered = i < xs.length - 1 && covered((xs[i] + xs[i + 1]) / 2, cy);
      if (isCovered && start === null) start = xs[i];
      if (!isCovered && start !== null) {
        d += `M${start} ${ys[j]}H${xs[i]}V${ys[j + 1]}H${start}Z`;
        start = null;
      }
    }
  }
  return `path(evenodd, '${d}')`;
}

export function workspaceTasksAbove(tasks, focusedTaskId, taskId) {
  const list = tasks || [];
  const focusedId = focusedTaskId || list[list.length - 1]?.windowId;
  // Çizim sırası (WorkspaceTaskFrame z-10 / z-30): odaktaki en üstte, geri kalanı dizi sırasıyla.
  const order = [...list.filter((t) => t.windowId !== focusedId), ...list.filter((t) => t.windowId === focusedId)];
  const at = order.findIndex((t) => t.windowId === taskId);
  return at < 0 ? [] : order.slice(at + 1);
}

export function workspaceTaskAt(tasks, vx, vy) {
  const list = tasks || [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const t = list[i];
    if (!t || t.handoffToPhone || !Array.isArray(t.bounds)) continue;
    const [l, top, r, b] = t.bounds;
    if (vx >= l && vx <= r && vy >= top && vy <= b) return t;
  }
  return null;
}

/**
 * Subpixel Yuvarlama Kuralı (Plan §1.2):
 * Titreme (jitter) ve subpixel kaymalarını önlemek için:
 * - Başlangıç ofsetlerinde (x, y): Math.floor()
 * - Genişlik ve yükseklikte (w, h): Math.round()
 */
export function applySubpixelRule(x, y, w, h) {
  return {
    x: Math.floor(x),
    y: Math.floor(y),
    w: Math.round(w),
    h: Math.round(h),
  };
}
