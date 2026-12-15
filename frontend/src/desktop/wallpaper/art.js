// Hazır kapak resimlerinin ÜRETECİ: dosya yok, her şey kodla çizilir (CSS gradyan + satır içi SVG).
//
// Neden dosya değil kod: (1) pakete 14 × 2 görsel eklemez (bundle şişmez, ağ/diske ihtiyaç yok), (2) çözünürlükten
// bağımsızdır — 4K/ultra-geniş ekranda da keskin, (3) açık/koyu çifti aynı paletten türer, (4) her şey belirleyici
// (aynı tohum → aynı çıktı) ve testlidir. Çıktılar yalnızca `background-image` değeridir; hepsi `100% 100%` boyutlanır
// ve SVG'ler `xMidYMax slice` ile alta hizalıdır: ekran 16:9'dan farklıysa dağ/kumul alt kenarda kalır, gökyüzü kırpılır.
//
// Güvenlik: üretilen SVG'de script / foreignObject / dış başvuru yoktur (testte doğrulanır); veri URI'si <img>/arka plan
// bağlamında zaten betik çalıştırmaz.

export const ART_W = 1600;
export const ART_H = 900;

const r1 = (n) => Math.round(n * 10) / 10;

/** Küçük, belirleyici rastgele sayı üreteci (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** '#rrggbb' + alfa → 'rgba(r,g,b,a)'. */
export function rgba(hex, alpha = 1) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/** Noktalardan geçen yumuşak eğrinin "C…" parçaları (Catmull-Rom → kübik Bézier); başlangıç noktası dahil değildir. */
function curveSegments(points) {
  let d = '';
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${r1(c1[0])},${r1(c1[1])},${r1(c2[0])},${r1(c2[1])},${r1(p2[0])},${r1(p2[1])}`;
  }
  return d;
}

/** Noktalardan geçen yumuşak yol. */
export function smoothCurve(points) {
  return `M${r1(points[0][0])},${r1(points[0][1])}${curveSegments(points)}`;
}

const closeBelow = (d) => `${d}L${ART_W + 80},${ART_H + 40}L-80,${ART_H + 40}Z`;

/** SVG gövdesini CSS `url("data:…")` değerine çevirir. */
export function svgUrl(body, aspect = 'xMidYMax slice') {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ART_W} ${ART_H}" preserveAspectRatio="${aspect}">${body}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

const linear = (id, stops, { x1 = 0, y1 = 0, x2 = 0, y2 = 1, units = 'objectBoundingBox' } = {}) =>
  `<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" gradientUnits="${units}">${stops
    .map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`)
    .join('')}</linearGradient>`;

const radial = (id, stops) =>
  `<radialGradient id="${id}">${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</radialGradient>`;

const skyRect = (id, [top, bottom]) => `<defs>${linear(id, [[0, top], [1, bottom]])}</defs><rect width="${ART_W}" height="${ART_H}" fill="url(#${id})"/>`;

function glow(id, { x, y, r, color, alpha = 1 }) {
  return `<defs>${radial(id, [[0, color, alpha], [0.35, color, alpha * 0.4], [1, color, 0]])}</defs><circle cx="${x}" cy="${y}" r="${r}" fill="url(#${id})"/>`;
}

// ── Üreteçler: her biri bir `background-image` değeri döndürür ─────────────────────────────────────────────

/** CSS örgü (mesh) gradyanı: renkli lekeler + zemin. Apple/One UI "akışkan" duvar kâğıtlarının temel yöntemi. */
export function mesh({ base, angle = 135, blobs }) {
  const layers = blobs.map(({ x, y, w = 60, h = 60, c, a = 1 }) => `radial-gradient(${w}% ${h}% at ${x}% ${y}%, ${rgba(c, a)} 0%, ${rgba(c, 0)} 100%)`);
  return [...layers, `linear-gradient(${angle}deg, ${base[0]}, ${base[1]})`].join(',');
}

/** Yumuşak, bulanık akan şeritler (üst katman). */
export function ribbons({ colors, alpha = 0.4, blur = 16, seed = 7 }) {
  const rand = rng(seed);
  const defs = colors.map((c, i) => linear(`rb${i}`, [[0, c, 0], [0.35, c, alpha], [0.7, c, alpha], [1, c, 0]], { x2: 1, y2: 0 })).join('');
  const bands = colors
    .map((_, i) => {
      const y = 330 + i * 150 + rand() * 40;
      const top = [[-100, y + 120], [380, y - 70], [820, y + 110], [1250, y - 60], [1700, y + 70]];
      const bottom = [[1700, y + 190], [1250, y + 90], [820, y + 250], [380, y + 70], [-100, y + 230]];
      return `<path d="${smoothCurve(top)}L${bottom[0][0]},${bottom[0][1]}${curveSegments(bottom)}Z" fill="url(#rb${i})"/>`;
    })
    .join('');
  return svgUrl(`<defs>${defs}<filter id="rbf" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="${blur}"/></filter></defs><g filter="url(#rbf)">${bands}</g>`);
}

/** Katmanlı silüet (dağ / kumul): gökyüzü + güneş/ay ışıması + uzaktan yakına katmanlar. */
export function landscape({ sky, sun, layers, seed = 3, steps = 7, jag = 0.5, stars = 0, starColor = '#ffffff' }) {
  const rand = rng(seed);
  let body = skyRect('sky', sky);
  if (sun) body += glow('sun', sun);
  if (stars) body += starField({ count: stars, color: starColor, seed: seed + 11, maxY: 520 });
  const defs = [];
  const paths = layers.map((layer, index) => {
    const phase = rand() * 6;
    const pts = [];
    for (let i = 0; i <= steps; i += 1) {
      const x = -80 + ((ART_W + 160) * i) / steps;
      const low = 0.5 + 0.5 * Math.sin(phase + i * (0.85 + 0.25 * index));
      pts.push([x, layer.base - layer.amp * (0.62 * low + 0.38 * jag * rand())]);
    }
    defs.push(linear(`ly${index}`, [[0, layer.top], [1, layer.bottom]], { y1: layer.base - layer.amp, y2: layer.base + layer.amp * 2.2, units: 'userSpaceOnUse' }));
    return `<path d="${closeBelow(smoothCurve(pts))}" fill="url(#ly${index})"/>`;
  });
  return svgUrl(`${body}<defs>${defs.join('')}</defs>${paths.join('')}`);
}

/** Dalgalı okyanus: gökyüzü + üst üste binen dalga katmanları + köpük çizgisi. */
export function waves({ sky, sun, layers, crest = '#ffffff', crestAlpha = 0.35, seed = 5 }) {
  const rand = rng(seed);
  let body = skyRect('sky', sky);
  if (sun) body += glow('sun', sun);
  const defs = [];
  const paths = layers.map((layer, index) => {
    const phase = rand() * 6;
    const pts = [];
    for (let i = 0; i <= 8; i += 1) {
      const x = -80 + ((ART_W + 160) * i) / 8;
      pts.push([x, layer.base + layer.amp * Math.sin(phase + (i / 8) * Math.PI * 2 * (1.1 + index * 0.18))]);
    }
    const d = smoothCurve(pts);
    defs.push(linear(`wv${index}`, [[0, layer.top], [1, layer.bottom]], { y1: layer.base - layer.amp, y2: ART_H, units: 'userSpaceOnUse' }));
    return `<path d="${closeBelow(d)}" fill="url(#wv${index})"/><path d="${d}" fill="none" stroke="${crest}" stroke-opacity="${crestAlpha}" stroke-width="2"/>`;
  });
  return svgUrl(`${body}<defs>${defs.join('')}</defs>${paths.join('')}`);
}

function starField({ count, color, seed, maxY }) {
  const rand = rng(seed);
  let out = '';
  for (let i = 0; i < count; i += 1) {
    const big = rand() > 0.93;
    out += `<circle cx="${r1(rand() * ART_W)}" cy="${r1(rand() * maxY)}" r="${r1(big ? 1.7 + rand() : 0.6 + rand() * 0.9)}" fill="${color}" fill-opacity="${r1(0.35 + rand() * 0.65)}"/>`;
  }
  return out;
}

/** Yıldızlı gökyüzü + alçak silüet. */
export function night({ sky, moon, ridge, stars = 150, starColor = '#ffffff', seed = 9 }) {
  const rand = rng(seed);
  const pts = [];
  for (let i = 0; i <= 8; i += 1) pts.push([-80 + ((ART_W + 160) * i) / 8, 800 - 50 * (0.5 + 0.5 * Math.sin(1 + i * 0.8)) - 26 * rand()]);
  return svgUrl(
    `${skyRect('sky', sky)}${glow('moon', moon)}${starField({ count: stars, color: starColor, seed, maxY: 640 })}<path d="${closeBelow(smoothCurve(pts))}" fill="${ridge}"/>`,
  );
}

/** Odak dışı ışık daireleri. */
export function bokeh({ colors, count = 15, alpha = 0.5, seed = 4 }) {
  const rand = rng(seed);
  const defs = colors.map((c, i) => radial(`bk${i}`, [[0, c, alpha], [0.72, c, alpha * 0.55], [1, c, 0]])).join('');
  let dots = '';
  for (let i = 0; i < count; i += 1) {
    dots += `<circle cx="${r1(rand() * ART_W)}" cy="${r1(rand() * ART_H)}" r="${r1(46 + rand() * 130)}" fill="url(#bk${i % colors.length})"/>`;
  }
  return svgUrl(`<defs>${defs}</defs>${dots}`, 'xMidYMid slice');
}

/** Kapalı, yumuşak eğri (halka): noktalar dönerek birbirine bağlanır (Catmull-Rom, kapalı). */
function closedCurve(points) {
  const n = points.length;
  let d = `M${r1(points[0][0])},${r1(points[0][1])}`;
  for (let i = 0; i < n; i += 1) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${r1(c1[0])},${r1(c1[1])},${r1(c2[0])},${r1(c2[1])},${r1(p2[0])},${r1(p2[1])}`;
  }
  return `${d}Z`;
}

/**
 * İpek: çapraz akan, katlanırken kalınlığı değişen tabakalar. Her tabakanın üstten alta ışık-gölge geçişi, kumaşın döndüğü (inceldiği)
 * yerlerde koyulaşıp düz yattığı yerlerde parlayan bir ışığı, üst kenarında ince bir parlaması ve altında yumuşak bir gölgesi vardır;
 * arkadaki tabaka öndekinin gölgesinde kalır (derinlik buradan gelir).
 */
export function silk({ base, sheets, edge = '#ffffff', edgeAlpha = 0.55, sheen = '#ffffff', sheenAlpha = 0.35, shade = '#000000', shadeAlpha = 0.18, shadow = '#000000', shadowAlpha = 0.18, seed = 21 }) {
  const rand = rng(seed);
  const X0 = -260;
  const SPAN = 2120;
  const defs = [linear('sbg', [[0, base[0]], [1, base[1]]], { x2: 1, y2: 1 })];
  defs.push('<filter id="ssh" x="-10%" y="-40%" width="120%" height="180%"><feGaussianBlur stdDeviation="22"/></filter>');
  let body = '';
  sheets.forEach((sheet, i) => {
    const y0 = sheet.y + rand() * 30;
    const tilt = sheet.tilt ?? -260;
    const ph = rand() * 6.28;
    const ph2 = rand() * 6.28;
    const fold = (u) => 0.5 + 0.5 * Math.sin(ph2 + u * 5.1);       // 1 lies flat, 0 is where it turns
    const top = [];
    const bottom = [];
    for (let k = 0; k <= 12; k += 1) {
      const x = X0 + (SPAN * k) / 12;
      const u = x / ART_W;
      const y = y0 + tilt * u + sheet.amp * Math.sin(ph + u * 4.2);
      top.push([x, y]);
      bottom.push([x, y + sheet.thick * (0.5 + 0.5 * fold(u))]);
    }
    const d = `${smoothCurve(top)}L${r1(bottom[12][0])},${r1(bottom[12][1])}${curveSegments([...bottom].reverse())}Z`;
    defs.push(linear(`sk${i}`, [[0, sheet.colors[0]], [0.55, sheet.colors[1]], [1, sheet.colors[2] ?? sheet.colors[1]]]));
    // Light along the sheet: bright where it lies flat, shaded where it turns.
    const stops = [];
    for (let k = 0; k <= 24; k += 1) {
      const x = X0 + (SPAN * k) / 24;
      const f = fold(x / ART_W);
      stops.push(f > 0.5
        ? `<stop offset="${(k / 24).toFixed(3)}" stop-color="${sheen}" stop-opacity="${r1((f - 0.5) * 2 * sheenAlpha * 100) / 100}"/>`
        : `<stop offset="${(k / 24).toFixed(3)}" stop-color="${shade}" stop-opacity="${r1((0.5 - f) * 2 * shadeAlpha * 100) / 100}"/>`);
    }
    defs.push(`<linearGradient id="sl${i}" x1="${X0}" y1="0" x2="${X0 + SPAN}" y2="0" gradientUnits="userSpaceOnUse">${stops.join('')}</linearGradient>`);
    body += `<path d="${d}" fill="${shadow}" fill-opacity="${shadowAlpha}" filter="url(#ssh)" transform="translate(0 26)"/>`;
    body += `<path d="${d}" fill="url(#sk${i})"/><path d="${d}" fill="url(#sl${i})"/>`;
    body += `<path d="${smoothCurve(top)}" fill="none" stroke="${edge}" stroke-opacity="${edgeAlpha}" stroke-width="1.6"/>`;
  });
  return svgUrl(`<defs>${defs.join('')}</defs><rect width="${ART_W}" height="${ART_H}" fill="url(#sbg)"/>${body}`, 'xMidYMid slice');
}

/**
 * Göl: ufukta iki katlı bir dağ silsilesi ve durgun suya düşen yansıması (suya kırpılır, derine indikçe solar). Güneş ya da ay ufkun
 * üstünde bir disk ve ışıma; altında suyun üstünde kısa ışıltı çizgileri.
 */
export function lake({ sky, water, sun, ranges, shimmer = '#ffffff', shimmerAlpha = 0.5, stars = 0, starColor = '#ffffff', seed = 31 }) {
  const rand = rng(seed);
  const H = 560;                                    // the horizon
  const defs = [
    linear('lsky', [[0, sky[0]], [1, sky[1]]], { y2: H, units: 'userSpaceOnUse' }),
    linear('lwat', [[0, water[0]], [1, water[1]]], { y1: H, y2: ART_H, units: 'userSpaceOnUse' }),
    linear('lfade', [[0, water[0], 0.1], [0.5, water[1], 0.7], [1, water[1], 1]], { y1: H, y2: ART_H, units: 'userSpaceOnUse' }),
    radial('lsun', [[0, sun.color, sun.alpha ?? 1], [0.3, sun.color, (sun.alpha ?? 1) * 0.42], [1, sun.color, 0]]),
    `<clipPath id="lsea"><rect y="${H}" width="${ART_W}" height="${ART_H - H}"/></clipPath>`,
    `<clipPath id="lair"><rect width="${ART_W}" height="${H}"/></clipPath>`,
    '<filter id="lsoft" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="2.2"/></filter>',
  ];
  let mountains = '';
  ranges.forEach((range, i) => {
    const ph = rand() * 6;
    const steps = range.steps ?? 16;
    const pts = [];
    for (let k = 0; k <= steps; k += 1) {
      const x = -80 + ((ART_W + 160) * k) / steps;
      // Two waves of different length make ridges and saddles; the alternating nudge sharpens the peaks.
      const ridge = 0.55 * (0.5 + 0.5 * Math.sin(ph + k * 0.55)) + 0.3 * (0.5 + 0.5 * Math.sin(ph * 1.7 + k * 1.37 + i));
      const peak = (k % 2 ? 0.12 : -0.05) * (range.jag ?? 1);
      pts.push([x, H - range.height * (0.18 + ridge + peak + 0.12 * rand())]);
    }
    defs.push(linear(`lm${i}`, [[0, range.top], [1, range.bottom]], { y1: H - range.height, y2: H, units: 'userSpaceOnUse' }));
    mountains += `<path d="${smoothCurve(pts)}L${ART_W + 80},${H + 2}L-80,${H + 2}Z" fill="url(#lm${i})"/>`;
  });
  let sparkle = '';
  for (let k = 0; k < 52; k += 1) {
    const depth = rand();
    const y = H + 6 + depth * depth * (ART_H - H - 16);
    const spread = 30 + depth * 280;
    const x = sun.x + (rand() - 0.5) * spread * 2;
    const len = 12 + rand() * (28 + depth * 80);
    sparkle += `<rect x="${r1(x - len / 2)}" y="${r1(y)}" width="${r1(len)}" height="${r1(1 + depth * 1.6)}" rx="1" fill="${shimmer}" fill-opacity="${r1((0.25 + rand() * 0.75) * shimmerAlpha * (1 - depth * 0.55) * 100) / 100}"/>`;
  }
  const disc = sun.disc ? `<circle cx="${sun.x}" cy="${sun.y}" r="${sun.disc}" fill="${sun.discColor ?? sun.color}"/>` : '';
  const body = [
    `<rect width="${ART_W}" height="${H}" fill="url(#lsky)"/>`,
    stars ? starField({ count: stars, color: starColor, seed: seed + 7, maxY: 430 }) : '',
    `<g clip-path="url(#lair)"><circle cx="${sun.x}" cy="${sun.y}" r="${sun.r}" fill="url(#lsun)"/>${disc}</g>`,
    mountains,
    `<rect y="${H}" width="${ART_W}" height="${ART_H - H}" fill="url(#lwat)"/>`,
    // The mirror image, in the water only and a little softened: the sky's glow and the ranges, flipped about the horizon (the
    // disc itself is not mirrored: under the fade it read as a dark ball; its light on the water is the glow and the glints).
    `<g clip-path="url(#lsea)"><g transform="translate(0 ${2 * H}) scale(1 -1)" opacity="0.5" filter="url(#lsoft)"><circle cx="${sun.x}" cy="${sun.y}" r="${sun.r}" fill="url(#lsun)"/>${mountains}</g></g>`,
    `<rect y="${H}" width="${ART_W}" height="${ART_H - H}" fill="url(#lfade)"/>`,
    sparkle,
    `<rect y="${H - 0.5}" width="${ART_W}" height="1" fill="${shimmer}" fill-opacity="${r1(shimmerAlpha * 0.45 * 100) / 100}"/>`,
  ].join('');
  return svgUrl(`<defs>${defs.join('')}</defs>${body}`);
}

/**
 * İzohips: bir yükselti alanının eş yükselti çizgileri. Alan tepelerden (Gauss tepeleri) ve hafif bir dalgalanmadan oluşur; her
 * seviyenin sınırı alandan bulunduğu için çizgiler ASLA kesişmez: eyerin üstünde her tepeyi ayrı sarar, altında ikisini birlikte.
 * Her beşinci çizgi (gerçek haritalardaki gibi) biraz daha kalın. Yalnız çizgiler: zemin ve ışıma CSS'tedir.
 */
export function contours({ peaks, levels = 28, line, alpha = 0.3, seed = 41 }) {
  const rand = rng(seed);
  const ph = [rand() * 6.28, rand() * 6.28, rand() * 6.28, rand() * 6.28];
  const field = (x, y) => {
    let f = 0;
    for (const p of peaks) {
      const dx = (x - p.x) / p.sx;
      const dy = (y - p.y) / p.sy;
      f += p.h * Math.exp(-(dx * dx + dy * dy));
    }
    // A gentle swell over the whole map: the lines wander as on real ground.
    return f * (1 + 0.08 * Math.sin(x / 190 + ph[0]) * Math.sin(y / 150 + ph[1]) + 0.05 * Math.sin((x + y) / 120 + ph[2]));
  };
  // The lowest point between the two highest peaks: above it each peak has its own rings, below it they share them.
  const [a, b] = [...peaks].sort((p, q) => q.h - p.h);
  let saddle = Infinity;
  for (let k = 1; k < 200; k += 1) saddle = Math.min(saddle, field(a.x + ((b.x - a.x) * k) / 200, a.y + ((b.y - a.y) * k) / 200));
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const top = Math.max(field(a.x, a.y), field(b.x, b.y));
  const ring = (center, level) => {
    const pts = [];
    for (let i = 0; i < 120; i += 1) {
      const t = (i / 120) * Math.PI * 2;
      const cx = Math.cos(t);
      const cy = Math.sin(t);
      let lo = 0;
      let hi = 3200;
      // Out along the ray until the ground falls below the level, then halve the step to the crossing.
      for (let r = 6; r < 3200; r += 6) {
        if (field(center.x + cx * r, center.y + cy * r) < level) { hi = r; lo = r - 6; break; }
      }
      for (let n = 0; n < 12; n += 1) {
        const m = (lo + hi) / 2;
        if (field(center.x + cx * m, center.y + cy * m) < level) hi = m; else lo = m;
      }
      pts.push([center.x + cx * hi, center.y + cy * hi]);
    }
    return closedCurve(pts);
  };
  let body = '';
  for (let k = 1; k <= levels; k += 1) {
    const level = top * (1 - k / (levels + 1));
    // Just around the saddle a ring pinches to an hourglass the rays cannot follow (on a real map that ground is open too).
    if (level < saddle * 1.04 && level > saddle * 0.9) continue;
    const centers = level > saddle ? [a, b].filter((p) => field(p.x, p.y) > level) : [mid];
    const strong = k % 5 === 0;
    for (const center of centers) {
      body += `<path d="${ring(center, level)}" fill="none" stroke="${line}" stroke-opacity="${r1((strong ? alpha * 1.7 : alpha) * 100) / 100}" stroke-width="${strong ? 1.7 : 1}" stroke-linejoin="round"/>`;
    }
  }
  return svgUrl(body, 'xMidYMid slice');
}
