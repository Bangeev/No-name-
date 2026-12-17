// Shared materials for the part render slots (see SLOTS in api.js). Ships merge geometry per slot,
// so every part of every ship shares these few materials.
//
// Everything is procedural. Each hull slot (paint, metal, dark, trim) gets a tiling texture set
// generated on a canvas: an albedo detail map, a packed ORM map (R paint-chip mask, G roughness,
// B metalness) and a normal map baked from a height field (panel seams, rivets, hatches, vents).
// One tile covers 2 x 2 cells (3 m). A second, very low-frequency grime texture is sampled in the
// shader at a much larger scale, so the tiling never reads as a repeat.
// 'decal' is an atlas (hazard stripes, hull numbers, insignia, vents, stencils) placed by parts on
// thin quads with explicit UVs (see decalUV/solidUV).
// Texture size follows the quality tier; normal maps are off on the low tier.
import * as THREE from 'three';
import { quality } from '../quality.js';
import { mulberry32 } from '../noise.js';

const TEX_SIZE = [256, 512, 512, 1024];   // painted hull tile per quality tier (metal/dark cap at 512)
const ATLAS_SIZE = [512, 1024, 1024, 1024];
export const TILE_CELLS = 2;               // one hull texture tile spans 2 cells

// ---------- small field helpers (Float32 grids, wrap-around) ----------
function field(n, v = 0) { const f = new Float32Array(n * n); if (v) f.fill(v); return f; }
function blur(src, n, r) { // separable box blur, wraps (keeps tiles seamless)
  if (r < 1) return src.slice();
  const tmp = new Float32Array(n * n), out = new Float32Array(n * n), k = 1 / (2 * r + 1);
  for (let y = 0; y < n; y++) {
    let s = 0; const row = y * n;
    for (let i = -r; i <= r; i++) s += src[row + ((i + n) % n)];
    for (let x = 0; x < n; x++) { tmp[row + x] = s * k; s += src[row + (x + r + 1) % n] - src[row + (x - r + n) % n]; }
  }
  for (let x = 0; x < n; x++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += tmp[((i + n) % n) * n + x];
    for (let y = 0; y < n; y++) { out[y * n + x] = s * k; s += tmp[((y + r + 1) % n) * n + x] - tmp[((y - r + n) % n) * n + x]; }
  }
  return out;
}
// Periodic value noise (period p lattice cells across the tile), fbm of a few octaves.
// Noise fields are shared between the hull kinds of one size (read-only), so a tier change computes each once.
const noiseCache = new Map();
function pnoise(n, p, oct, seed) {
  const key = n + ',' + p + ',' + oct + ',' + seed;
  if (!noiseCache.has(key)) noiseCache.set(key, pnoiseRaw(n, p, oct, seed));
  return noiseCache.get(key);
}
function pnoiseRaw(n, p, oct, seed) {
  const out = field(n), r = mulberry32(seed);
  let amp = 1, tot = 0;
  for (let o = 0; o < oct; o++) {
    const P = p << o, lat = new Float32Array(P * P);
    for (let i = 0; i < lat.length; i++) lat[i] = r();
    for (let y = 0; y < n; y++) {
      const fy = y / n * P, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty);
      const ya = (y0 % P) * P, yb = ((y0 + 1) % P) * P;
      for (let x = 0; x < n; x++) {
        const fx = x / n * P, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx);
        const xa = x0 % P, xb = (x0 + 1) % P;
        const a = lat[ya + xa] + (lat[ya + xb] - lat[ya + xa]) * sx;
        const b = lat[yb + xa] + (lat[yb + xb] - lat[yb + xa]) * sx;
        out[y * n + x] += (a + (b - a) * sy) * amp;
      }
    }
    tot += amp; amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}
const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const sstep = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

// Rasterises axis-aligned shapes into fields; coordinates in tile pixels, wraps.
function rect(f, n, x0, y0, w, h, fn) {
  const xa = Math.floor(x0), ya = Math.floor(y0), xb = Math.ceil(x0 + w), yb = Math.ceil(y0 + h);
  if (xa >= 0 && ya >= 0 && xb <= n && yb <= n) { // fast path: no wrap
    for (let y = ya; y < yb; y++) { const row = y * n, py = y - y0; for (let x = xa; x < xb; x++) f[row + x] = fn(f[row + x], x - x0, py); }
    return;
  }
  for (let y = Math.floor(y0); y < y0 + h; y++) for (let x = Math.floor(x0); x < x0 + w; x++) {
    const i = ((y % n + n) % n) * n + ((x % n + n) % n);
    f[i] = fn(f[i], x - x0, y - y0);
  }
}
function disc(f, n, cx, cy, rad, fn) {
  const R = Math.ceil(rad + 1);
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
    const d = Math.hypot(x + 0.5 - (cx - Math.floor(cx)), y + 0.5 - (cy - Math.floor(cy)));
    if (d > rad + 0.5) continue;
    const i = (((Math.floor(cy) + y) % n + n) % n) * n + (((Math.floor(cx) + x) % n + n) % n);
    f[i] = fn(f[i], d / rad);
  }
}
// Height field -> tangent-space normal map (RGB bytes).
function normalsFrom(h, n, strength) {
  const out = new Uint8ClampedArray(n * n * 4);
  for (let y = 0; y < n; y++) {
    const rowU = (y ? y - 1 : n - 1) * n, rowD = (y < n - 1 ? y + 1 : 0) * n, row = y * n;
    for (let x = 0; x < n; x++) {
      // canvas y grows down while uv v grows up: flip the y gradient
      const nx = (h[row + (x ? x - 1 : n - 1)] - h[row + (x < n - 1 ? x + 1 : 0)]) * strength, ny = (h[rowD + x] - h[rowU + x]) * strength;
      const k = 127.5 / Math.sqrt(nx * nx + ny * ny + 1), i = (row + x) * 4;
      out[i] = 127.5 + nx * k; out[i + 1] = 127.5 + ny * k; out[i + 2] = 127.5 + k; out[i + 3] = 255;
    }
  }
  return out;
}
function canvasTex(n, bytes, srgb) {
  const c = document.createElement('canvas'); c.width = c.height = n;
  c.getContext('2d').putImageData(new ImageData(bytes, n, n), 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.repeat.set(1 / TILE_CELLS, 1 / TILE_CELLS);
  return t;
}

// ---------- hull tile generator ----------
// kind: 'paint' painted plating, 'metal' bare brushed alloy, 'dark' machinery / gunmetal.
function hullTile(kind, n, seed) {
  const r = mulberry32(seed), s = n / 512; // s: pixel scale relative to a 512 tile
  const H = field(n), A = field(n, 1), R = field(n), M = field(n), K = field(n), seam = field(n);
  const base = { paint: [0.52, 0.1], metal: [0.45, 1], dark: [0.56, 0.75] }[kind];
  R.fill(base[0]); M.fill(base[1]);
  const U = n / 16; // layout grid unit: 1/16 of a tile (~19 cm)
  // Recursive panel layout. Splits land on the unit grid and the tile border is itself a seam.
  const panels = [];
  const split = (x, y, w, h, d) => {
    const vert = w > h ? true : w < h ? false : r() < 0.5;
    const cells = (vert ? w : h) / U;
    if (cells < 6 || d > 3 || (d >= 2 && r() < 0.35)) { panels.push([x, y, w, h]); return; }
    const at = (3 + Math.floor(r() * (cells - 5))) * U;
    if (vert) { split(x, y, at, h, d + 1); split(x + at, y, w - at, h, d + 1); }
    else { split(x, y, w, at, d + 1); split(x, y + at, w, h - at, d + 1); }
  };
  split(0, 0, n, n, 0);
  const sw = Math.max(1, Math.round(1.6 * s)); // seam half-width
  for (const [x, y, w, h] of panels) {
    const tone = (r() - 0.5) * (kind === 'metal' ? 0.07 : 0.045), rough = (r() - 0.5) * 0.07, lift = (r() - 0.5) * 0.12;
    rect(A, n, x, y, w, h, v => v + tone);
    rect(R, n, x, y, w, h, v => v + rough);
    rect(H, n, x, y, w, h, v => v + lift);
    // seams along the panel's top and left edge (neighbours supply the others)
    rect(seam, n, x - sw, y, sw * 2, h, () => 1);
    rect(seam, n, x, y - sw, w, sw * 2, () => 1);
    // rivet rows on some edges
    if (w >= 4 * U && h >= 4 * U && r() < (kind === 'dark' ? 0.4 : 0.18)) {
      const step = Math.round(18 * s), ins = Math.round(8 * s), rad = Math.max(1, 1.5 * s);
      const row = (x0, y0, dx, dy, cnt) => { for (let i = 0; i <= cnt; i++) disc(H, n, x0 + dx * i, y0 + dy * i, rad, (v, t) => v + 0.35 * Math.sqrt(Math.max(0, 1 - t * t))); };
      if (r() < 0.8) { row(x + ins, y + ins, step, 0, Math.floor((w - 2 * ins) / step)); row(x + ins, y + h - ins, step, 0, Math.floor((w - 2 * ins) / step)); }
      if (r() < 0.6) { row(x + ins, y + ins, 0, step, Math.floor((h - 2 * ins) / step)); row(x + w - ins, y + ins, 0, step, Math.floor((h - 2 * ins) / step)); }
    }
    // inset access hatch with screws
    if (w >= 3 * U && h >= 2 * U && r() < 0.35) {
      const hw = Math.round(w * (0.35 + r() * 0.3)), hh = Math.round(h * (0.3 + r() * 0.3));
      const hx = x + Math.round((w - hw) * (0.2 + r() * 0.6)), hy = y + Math.round((h - hh) * (0.2 + r() * 0.6));
      const lw = Math.max(1, Math.round(s));
      rect(seam, n, hx, hy, hw, lw, () => 0.8); rect(seam, n, hx, hy + hh, hw + lw, lw, () => 0.8);
      rect(seam, n, hx, hy, lw, hh, () => 0.8); rect(seam, n, hx + hw, hy, lw, hh, () => 0.8);
      rect(H, n, hx, hy, hw, hh, v => v - 0.15);
      for (const [cx, cy] of [[hx + 4 * s, hy + 4 * s], [hx + hw - 4 * s, hy + 4 * s], [hx + 4 * s, hy + hh - 4 * s], [hx + hw - 4 * s, hy + hh - 4 * s]])
        disc(H, n, cx, cy, 1.8 * s, (v, t) => v + 0.5 * Math.max(0, 1 - t));
    }
    // vent grille
    if (w >= 2 * U && h >= 2 * U && r() < (kind === 'dark' ? 0.4 : kind === 'paint' ? 0.12 : 0.08)) {
      const gw = Math.min(w - 12 * s, Math.round((40 + r() * 50) * s)), gh = Math.min(h - 12 * s, Math.round((24 + r() * 30) * s));
      const gx = x + Math.round((w - gw) / 2), gy = y + Math.round((h - gh) / 2), pitch = Math.max(3, Math.round(6 * s));
      rect(H, n, gx, gy, gw, gh, (v, px, py) => v - 0.5 + ((py % pitch) < pitch / 2 ? 0.35 : 0));
      rect(A, n, gx, gy, gw, gh, (v, px, py) => v * ((py % pitch) < pitch / 2 ? 0.6 : 0.35));
      rect(R, n, gx, gy, gw, gh, v => v + 0.15);
      rect(seam, n, gx, gy, gw, Math.max(1, s), () => 0.6);
    }
  }
  // Seams: recessed, darker, rougher.
  const seamSoft = blur(seam, n, Math.max(1, Math.round(1.5 * s)));
  const ao = blur(seam, n, Math.round(7 * s));
  const big = pnoise(n, 4, 4, 11), fine = pnoise(n, 32, 3, 23);
  for (let i = 0; i < n * n; i++) {
    H[i] -= seamSoft[i] * 1.4;
    A[i] *= 1 - 0.45 * seamSoft[i] - 0.12 * ao[i];
    R[i] += 0.18 * seamSoft[i] + 0.08 * ao[i];
    // grime: large blotches plus fine speckle, gathering near seams
    const g = sstep(0.45, 0.8, big[i] * 0.7 + ao[i] * 0.6);
    A[i] *= 1 - 0.08 * g - 0.03 * fine[i];
    R[i] += 0.07 * g + (fine[i] - 0.5) * 0.08;
  }
  if (kind === 'metal' || kind === 'dark') { // brushed streaks
    const streak = new Float32Array(n);
    for (let y = 0; y < n; y++) streak[y] = r();
    const sb = new Float32Array(n);
    for (let y = 0; y < n; y++) sb[y] = (streak[y] + streak[(y + 1) % n] + streak[(y + n - 1) % n]) / 3;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, v = sb[y] - 0.5;
      A[i] *= 1 + v * (kind === 'metal' ? 0.1 : 0.05);
      R[i] += v * 0.07;
    }
  }
  // Scratches (roughness and a little albedo), more on bare metal.
  const nScr = Math.round((kind === 'paint' ? 30 : 60) * s * s);
  for (let k = 0; k < nScr; k++) {
    let x = r() * n, y = r() * n; const a = r() * Math.PI, len = (8 + r() * 40) * s;
    for (let t = 0; t < len; t++) {
      const i = ((Math.floor(y) % n + n) % n) * n + ((Math.floor(x) % n + n) % n);
      R[i] -= 0.12; A[i] *= kind === 'paint' ? 1.06 : 1.08;
      x += Math.cos(a); y += Math.sin(a);
    }
  }
  // Paint chips: bare metal shows through, mostly along seams and edges of panels.
  if (kind === 'paint') {
    const cn = pnoise(n, 24, 3, 41);
    for (let i = 0; i < n * n; i++) {
      const c = sstep(0.9, 0.93, cn[i] + ao[i] * 0.22 + big[i] * 0.06);
      K[i] = c; R[i] = R[i] * (1 - c) + 0.55 * c; M[i] = M[i] * (1 - c) + 0.35 * c; H[i] -= c * 0.2;
    }
  }
  // Pack.
  const alb = new Uint8ClampedArray(n * n * 4), orm = new Uint8ClampedArray(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    const a = clamp01(A[i]) * 255;
    alb[i * 4] = a; alb[i * 4 + 1] = a; alb[i * 4 + 2] = a; alb[i * 4 + 3] = 255;
    orm[i * 4] = K[i] * 255; orm[i * 4 + 1] = clamp01(R[i]) * 255; orm[i * 4 + 2] = clamp01(M[i]) * 255; orm[i * 4 + 3] = 255;
  }
  return {
    map: canvasTex(n, alb, true),
    orm: canvasTex(n, orm, false),
    normal: canvasTex(n, normalsFrom(H, n, 1.5 * s * (kind === 'dark' ? 1.2 : 1)), false),
  };
}

// Large-scale grime / tonal variation (R, G independent noises), sampled at a fraction of the hull uv.
function grimeTex() {
  const n = 256, a = pnoise(n, 3, 5, 901), b = pnoise(n, 5, 4, 902), bytes = new Uint8ClampedArray(n * n * 4);
  for (let i = 0; i < n * n; i++) { bytes[i * 4] = a[i] * 255; bytes[i * 4 + 1] = b[i] * 255; bytes[i * 4 + 2] = 0; bytes[i * 4 + 3] = 255; }
  const t = canvasTex(n, bytes, false); t.repeat.set(1, 1); return t;
}

// Faint cockpit/instrument lights behind the glass (emissive map).
function glassTex(n) {
  const c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d'), r = mulberry32(55), s = n / 256;
  g.fillStyle = '#000'; g.fillRect(0, 0, n, n);
  const grd = g.createLinearGradient(0, 0, 0, n);
  grd.addColorStop(0, 'rgba(40,90,130,0.25)'); grd.addColorStop(1, 'rgba(10,30,50,0.05)');
  g.fillStyle = grd; g.fillRect(0, 0, n, n);
  for (let i = 0; i < 26; i++) {
    const warm = r() < 0.35;
    g.fillStyle = warm ? `rgba(255,${170 + r() * 60 | 0},90,${0.35 + r() * 0.4})` : `rgba(90,${200 + r() * 55 | 0},255,${0.3 + r() * 0.4})`;
    g.fillRect(r() * n, r() * n, (2 + r() * 8) * s, (1 + r() * 2) * s);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(0.5, 0.5);
  return t;
}

// ---------- decal atlas ----------
// Regions in atlas pixels on a 1024 reference: [x, y, w, h]. decalUV maps a quad into a region.
const REGIONS = {
  hazard: [0, 0, 1024, 64],        // yellow / black diagonal, tiles along u
  hazardRed: [0, 64, 1024, 64],    // red / white diagonal
  stripeWhite: [0, 128, 512, 32],
  stripeRed: [512, 128, 512, 32],
  stripeDark: [0, 160, 512, 32],
  stripeGold: [512, 160, 512, 32],
  chevrons: [0, 192, 512, 64],
  arrows: [512, 192, 512, 64],
  num0: [0, 256, 256, 128], num1: [256, 256, 256, 128], num2: [512, 256, 256, 128], num3: [768, 256, 256, 128],
  num4: [0, 384, 256, 128], num5: [256, 384, 256, 128], num6: [512, 384, 256, 128], num7: [768, 384, 256, 128],
  emblem: [0, 512, 256, 256],       // faction roundel
  wing: [256, 512, 256, 256],       // squadron chevron badge
  warn: [512, 512, 128, 128],       // triangle warning sign
  radiation: [640, 512, 128, 128],
  noStep: [768, 512, 256, 64],
  danger: [768, 576, 256, 64],
  fuel: [512, 640, 256, 64],
  stencil: [768, 640, 256, 128],    // small technical text block
  vent: [0, 768, 256, 128],         // slatted grille
  grille: [256, 768, 256, 128],     // mesh grille
  hatch: [512, 768, 128, 128],      // square access hatch outline
  dots: [640, 768, 128, 128],       // light dots / docking markers
  numberPlate: [768, 768, 256, 128],// blank framed plate
  rescue: [0, 896, 256, 128],       // pull handle marker
  white: [264, 904, 16, 16], red: [296, 904, 16, 16], yellow: [328, 904, 16, 16], black: [360, 904, 16, 16], cyan: [392, 904, 16, 16],
};
export const DECALS = Object.freeze(Object.keys(REGIONS));
export const HULL_NUMBERS = ['SF-07', 'K-21', '331', 'TR-9', 'VX-04', '88', 'M-12', 'AR-5'];
const DECAL_FONT = '"Chakra Petch","Bahnschrift","DIN Alternate","Arial Narrow",Arial,sans-serif';

function atlasTex(n) {
  const c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d'), k = n / 1024, r = mulberry32(31);
  g.scale(k, k);
  g.clearRect(0, 0, 1024, 1024);
  const clip = ([x, y, w, h], f) => { g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.translate(x, y); f(w, h); g.restore(); };
  const diag = (reg, a, b) => clip(reg, (w, h) => {
    g.fillStyle = a; g.fillRect(0, 0, w, h); g.fillStyle = b;
    for (let x = -h; x < w + h; x += 64) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 32, h); g.lineTo(x + 32 + h, 0); g.lineTo(x + h, 0); g.fill(); }
    wear(w, h, 0.25);
  });
  const wear = (w, h, a) => { // chipped, faded edges: punch transparent flecks
    g.save(); g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < w * h / 900; i++) { g.fillStyle = `rgba(0,0,0,${0.5 + r() * 0.5})`; g.beginPath(); g.arc(r() * w, r() * h, 0.6 + r() * 2.4, 0, 7); g.fill(); }
    g.restore();
    g.fillStyle = `rgba(0,0,0,${a * 0.25})`; for (let i = 0; i < w * h / 400; i++) g.fillRect(r() * w, r() * h, 1.5, 1.5);
  };
  diag(REGIONS.hazard, '#e8b021', '#1b1d22');
  diag(REGIONS.hazardRed, '#e9ebee', '#c2272f');
  const solid = (reg, col) => clip(reg, (w, h) => { g.fillStyle = col; g.fillRect(0, 0, w, h); if (h <= 64 && w > 64) wear(w, h, 0.2); });
  solid(REGIONS.stripeWhite, '#e9ecef'); solid(REGIONS.stripeRed, '#c42a32'); solid(REGIONS.stripeDark, '#1d2128'); solid(REGIONS.stripeGold, '#d6a542');
  clip(REGIONS.chevrons, (w, h) => {
    g.fillStyle = '#e9ecef';
    for (let x = 8; x < w; x += 64) { g.beginPath(); g.moveTo(x, 6); g.lineTo(x + 22, 6); g.lineTo(x + 46, h / 2); g.lineTo(x + 22, h - 6); g.lineTo(x, h - 6); g.lineTo(x + 24, h / 2); g.fill(); }
    wear(w, h, 0.2);
  });
  clip(REGIONS.arrows, (w, h) => {
    g.fillStyle = '#e8b021';
    for (let x = 16; x < w; x += 128) { g.fillRect(x, h / 2 - 7, 60, 14); g.beginPath(); g.moveTo(x + 60, h / 2 - 20); g.lineTo(x + 92, h / 2); g.lineTo(x + 60, h / 2 + 20); g.fill(); }
  });
  // hull numbers: bold stencil text with a thin dark keyline
  HULL_NUMBERS.forEach((t, i) => clip(REGIONS['num' + i], (w, h) => {
    g.font = `700 ${t.length > 3 ? 92 : 104}px ${DECAL_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 6; g.strokeStyle = 'rgba(20,22,28,0.9)'; g.strokeText(t, w / 2, h / 2 + 4);
    g.fillStyle = i % 3 === 2 ? '#e8b021' : '#eef1f4'; g.fillText(t, w / 2, h / 2 + 4);
    // stencil bridges
    g.globalCompositeOperation = 'destination-out'; g.fillStyle = '#000';
    g.fillRect(0, h / 2 + 2, w, 5);
    g.globalCompositeOperation = 'source-over';
    wear(w, h, 0.15);
  }));
  // roundel: original faction mark, a split ring around a four-point star
  clip(REGIONS.emblem, (w, h) => {
    const cx = w / 2, cy = h / 2;
    g.fillStyle = '#1d2128'; g.beginPath(); g.arc(cx, cy, 118, 0, 7); g.fill();
    g.strokeStyle = '#e9ecef'; g.lineWidth = 14;
    for (let q = 0; q < 4; q++) { g.beginPath(); g.arc(cx, cy, 100, q * Math.PI / 2 + 0.16, q * Math.PI / 2 + Math.PI / 2 - 0.16); g.stroke(); }
    g.fillStyle = '#d6a542'; g.beginPath();
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 - Math.PI / 2, rr = i % 2 ? 22 : 74; g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); }
    g.fill();
    g.fillStyle = '#1d2128'; g.beginPath(); g.arc(cx, cy, 12, 0, 7); g.fill();
    wear(w, h, 0.2);
  });
  // squadron badge: shield outline with stacked chevrons
  clip(REGIONS.wing, (w, h) => {
    const cx = w / 2;
    g.fillStyle = '#c42a32'; g.beginPath(); g.moveTo(cx - 90, 30); g.lineTo(cx + 90, 30); g.lineTo(cx + 90, 130); g.lineTo(cx, 226); g.lineTo(cx - 90, 130); g.closePath(); g.fill();
    g.strokeStyle = '#e9ecef'; g.lineWidth = 10; g.stroke();
    g.fillStyle = '#e9ecef';
    for (let i = 0; i < 3; i++) { const y = 70 + i * 42; g.beginPath(); g.moveTo(cx - 60, y); g.lineTo(cx, y + 34); g.lineTo(cx + 60, y); g.lineTo(cx + 60, y + 16); g.lineTo(cx, y + 50); g.lineTo(cx - 60, y + 16); g.fill(); }
    wear(w, h, 0.2);
  });
  clip(REGIONS.warn, (w, h) => {
    g.fillStyle = '#e8b021'; g.strokeStyle = '#1b1d22'; g.lineWidth = 8; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(w / 2, 12); g.lineTo(w - 10, h - 14); g.lineTo(10, h - 14); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = '#1b1d22'; g.fillRect(w / 2 - 6, 44, 12, 40); g.fillRect(w / 2 - 6, 92, 12, 12);
  });
  clip(REGIONS.radiation, (w, h) => {
    const cx = w / 2, cy = h / 2;
    g.fillStyle = '#e8b021'; g.beginPath(); g.arc(cx, cy, 58, 0, 7); g.fill();
    g.fillStyle = '#1b1d22';
    for (let i = 0; i < 3; i++) { const a = i * 2 * Math.PI / 3 - Math.PI / 2; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, 48, a - 0.5, a + 0.5); g.fill(); }
    g.fillStyle = '#e8b021'; g.beginPath(); g.arc(cx, cy, 14, 0, 7); g.fill();
    g.fillStyle = '#1b1d22'; g.beginPath(); g.arc(cx, cy, 9, 0, 7); g.fill();
  });
  const label = (reg, text, fg, bg, frame) => clip(reg, (w, h) => {
    if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
    if (frame) { g.strokeStyle = fg; g.lineWidth = 5; g.strokeRect(6, 6, w - 12, h - 12); }
    g.font = `700 ${h * 0.5}px ${DECAL_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = fg; g.fillText(text, w / 2, h / 2 + 2);
    wear(w, h, 0.15);
  });
  label(REGIONS.noStep, 'NO STEP', '#1b1d22', null, true);
  label(REGIONS.danger, 'HIGH VOLTAGE', '#1b1d22', '#e8b021', false);
  label(REGIONS.fuel, 'HE-3 FILL', '#e9ecef', '#2d6fb4', false);
  clip(REGIONS.stencil, (w, h) => { // pseudo technical text: bars of varying length
    g.fillStyle = '#e9ecef';
    for (let y = 12; y < h - 10; y += 16) { let x = 10; while (x < w - 30) { const L = 6 + r() * 34; if (x + L > w - 10) break; g.fillRect(x, y, L, 8); x += L + 6 + r() * 6; } }
  });
  clip(REGIONS.vent, (w, h) => {
    g.fillStyle = '#16191f'; g.fillRect(0, 0, w, h);
    for (let y = 14; y < h - 12; y += 12) { g.fillStyle = '#05070a'; g.fillRect(12, y, w - 24, 7); g.fillStyle = '#3a414d'; g.fillRect(12, y + 7, w - 24, 2); }
    g.strokeStyle = '#4a525e'; g.lineWidth = 4; g.strokeRect(4, 4, w - 8, h - 8);
  });
  clip(REGIONS.grille, (w, h) => {
    g.fillStyle = '#0b0d11'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#353c47';
    for (let y = 10; y < h - 8; y += 9) for (let x = 10 + ((y / 9) % 2) * 4; x < w - 8; x += 9) { g.beginPath(); g.arc(x, y, 2.6, 0, 7); g.fill(); }
    g.strokeStyle = '#4a525e'; g.lineWidth = 6; g.strokeRect(3, 3, w - 6, h - 6);
  });
  clip(REGIONS.hatch, (w, h) => {
    g.strokeStyle = '#1b1d22'; g.lineWidth = 5; g.strokeRect(10, 10, w - 20, h - 20);
    g.strokeStyle = '#e8b021'; g.lineWidth = 3; g.strokeRect(18, 18, w - 36, h - 36);
    g.fillStyle = '#1b1d22'; g.fillRect(w / 2 - 18, h / 2 - 5, 36, 10);
  });
  clip(REGIONS.dots, (w, h) => {
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      g.fillStyle = (x + y) % 2 ? '#e9ecef' : '#e8b021'; g.beginPath(); g.arc(16 + x * 32, 16 + y * 32, 9, 0, 7); g.fill();
    }
  });
  clip(REGIONS.numberPlate, (w, h) => {
    g.fillStyle = '#1d2128'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#d6a542'; g.lineWidth = 6; g.strokeRect(8, 8, w - 16, h - 16);
    g.font = `700 54px ${DECAL_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#e9ecef';
    g.fillText('ISV-2214', w / 2, h / 2 + 3);
  });
  clip(REGIONS.rescue, (w, h) => {
    g.fillStyle = '#e8b021'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#c42a32'; g.fillRect(8, 8, w - 16, h - 16);
    g.font = `700 34px ${DECAL_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#e9ecef';
    g.fillText('RESCUE', w / 2, h / 2 - 18); g.fillText('PULL', w / 2, h / 2 + 22);
  });
  for (const [k, col] of [['white', '#e9ecef'], ['red', '#c42a32'], ['yellow', '#e8b021'], ['black', '#1b1d22'], ['cyan', '#38c8ef']]) {
    const [x, y, w, h] = REGIONS[k]; g.fillStyle = col; g.fillRect(x - 8, y - 8, w + 16, h + 16);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// Maps a geometry's existing 0..1 uvs into a decal region. Regions that are strips (hazard etc.) can
// repeat along u: pass repeatU > 1 and the geometry must be split by the caller (atlas cannot wrap),
// so repeatU only stretches the 0..1 range over a fraction of the strip.
export function decalUV(geo, name, uRange = [0, 1]) {
  const reg = REGIONS[name]; if (!reg) throw new Error('unknown decal ' + name);
  const [x, y, w, h] = reg, pad = 2;
  const u0 = (x + pad) / 1024, u1 = (x + w - pad) / 1024, v1 = 1 - (y + pad) / 1024, v0 = 1 - (y + h - pad) / 1024;
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const u = uRange[0] + uv.getX(i) * (uRange[1] - uRange[0]);
    uv.setXY(i, u0 + u * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  }
  uv.needsUpdate = true;
  return geo;
}
// Region aspect (w / h) so callers can size quads without stretching.
export const decalAspect = name => REGIONS[name][2] / REGIONS[name][3];

// Box-projected UVs (1 unit = 1 m of texture) for geometry that has none, so panel textures line up
// across parts. Mutates and returns the geometry.
export function boxUV(geo, scale = 1 / 1.5) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const [u, v] = ax >= ay && ax >= az ? [p.getZ(i), p.getY(i)] : ay >= az ? [p.getX(i), p.getZ(i)] : [p.getX(i), p.getY(i)];
    uv[i * 2] = u * scale; uv[i * 2 + 1] = v * scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// ---------- materials ----------
// Shader patch shared by the hull slots: large-scale grime breaks the tile repeat; on 'paint' the
// chip mask (ORM red) swaps the vertex paint colour for bare metal.
let grime = null;
function patchHull(m, key, chips) {
  const u = { tGrime: { value: grime }, uGrime: { value: 1 } };
  m.userData.uniforms = u;
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.fragmentShader = 'uniform sampler2D tGrime; uniform float uGrime;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
#ifdef USE_MAP
  vec2 gq = vMapUv * 0.11 + vec2(0.31, 0.77);
  vec2 gm = texture2D(tGrime, gq).rg;
  float gw = texture2D(tGrime, vMapUv * 0.031 + vec2(0.5)).g;
  diffuseColor.rgb *= mix(1.0, 0.8 + 0.32 * gm.r, uGrime * smoothstep(0.3, 0.75, gw));
  ${chips ? `#ifdef USE_ROUGHNESSMAP
  float chip = texture2D(roughnessMap, vRoughnessMapUv).r;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.43, 0.45) * (0.85 + 0.3 * gm.g), chip);
  #endif` : ''}
#endif`);
  };
  m.customProgramCacheKey = () => 'part-' + key;
}

let mats = null, sets = null, builtLevel = -1;
function buildTextures(level) {
  const n = TEX_SIZE[level];
  const old = sets;
  sets = {
    paint: hullTile('paint', n, 101),
    metal: hullTile('metal', Math.min(n, 512), 202),
    dark: hullTile('dark', Math.min(n, 512), 303),
    atlas: atlasTex(ATLAS_SIZE[level]),
    glass: glassTex(level ? 256 : 128),
  };
  noiseCache.clear();
  if (old) for (const k of ['paint', 'metal', 'dark']) for (const t of Object.values(old[k])) t.dispose();
  old?.atlas.dispose(); old?.glass.dispose();
}
function applyTier() {
  const level = quality.level;
  if (level === builtLevel) return;
  builtLevel = level;
  buildTextures(level);
  const useNormal = level > 0;
  const hull = (m, set, nScale) => {
    m.map = set.map; m.roughnessMap = set.orm; m.metalnessMap = set.orm;
    m.normalMap = useNormal ? set.normal : null;
    m.normalScale.set(nScale, nScale);
    m.needsUpdate = true;
  };
  hull(mats.paint, sets.paint, 0.9);
  hull(mats.metal, sets.metal, 0.8);
  hull(mats.dark, sets.dark, 1);
  hull(mats.trim, sets.metal, 0.6);
  mats.decal.map = sets.atlas; mats.decal.needsUpdate = true;
  mats.glass.emissiveMap = sets.glass; mats.glass.needsUpdate = true;
  // Without environment reflections (low tier) fully metallic surfaces go black: soften them.
  mats.metal.metalness = level ? 1 : 0.55;
  mats.trim.metalness = level ? 1 : 0.6;
  mats.dark.metalness = level ? 1 : 0.6;
}

export function getSlotMaterials() {
  if (mats) return mats;
  grime = grimeTex();
  mats = {
    // roughness/metalness 1: the ORM map carries the absolute values
    paint: new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, metalness: 1, roughness: 1 }),
    metal: new THREE.MeshStandardMaterial({ color: '#a7afb9', metalness: 1, roughness: 1 }),
    dark: new THREE.MeshStandardMaterial({ color: '#3a414b', metalness: 1, roughness: 1 }),
    trim: new THREE.MeshStandardMaterial({ color: '#c99a4b', metalness: 1, roughness: 0.9 }),
    glass: new THREE.MeshPhysicalMaterial({ color: '#0a1722', metalness: 0, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.04,
      emissive: '#ffffff', emissiveIntensity: 0.55, envMapIntensity: 1.6, specularIntensity: 1 }),
    // glow: vertex colour is the glow colour; the x2.2 gain pushes it over the bloom threshold
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.2, 2.2), vertexColors: true }),
    decal: new THREE.MeshStandardMaterial({ color: '#ffffff', metalness: 0.15, roughness: 0.55, alphaTest: 0.5,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  };
  patchHull(mats.paint, 'paint', true);
  patchHull(mats.metal, 'metal', false);
  patchHull(mats.dark, 'dark', false);
  patchHull(mats.trim, 'trim', false);
  for (const [k, m] of Object.entries(mats)) m.name = 'part-' + k;
  applyTier();
  quality.onChange(applyTier);
  return mats;
}
