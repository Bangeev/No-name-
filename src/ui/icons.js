// Icons and sprites. Everything is drawn in code.
//
//   materialIcon(id, { size = 32 } = {}) -> string
//       Synchronous. A crisp SVG data URL for a cargo material (MATERIALS in parts/api.js): faceted ore
//       nuggets, a gas canister, an exotic shard, component chips. Vector, so it is sharp at any DPI;
//       `size` only sets the intrinsic width/height. Cached per id.
//   materialIconSVG(id) -> string     the raw <svg> markup, for inlining
//
//   partIcon(partId, { size = 96, paint = '#7d93b4' } = {}) -> Promise<string>
//       A PNG data URL of the part's real geometry (def.build with the shared slot materials), rendered
//       with studio lighting in a three-quarter view. Rendering happens lazily in idle time on one shared
//       offscreen renderer; results are cached in memory and in IndexedDB, keyed by part id, a hash of
//       the part definition, a signature of the slot materials and the size, so a changed part re-renders itself.
//       Rejects if the part id is unknown.
//   prefetchPartIcons(ids, opts)       queue several icons at low priority (e.g. when the yard opens)
//   clearIconCache()                   drop the memory and IndexedDB caches
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MATERIALS, getPart } from '../parts/api.js';
import { getSlotMaterials } from '../parts/materials.js';

// ---------------------------------------------------------------- material sprites
const svgCache = new Map();
const hex = c => { const v = new THREE.Color(c); return [v.r, v.g, v.b]; };
const toHex = ([r, g, b]) => '#' + [r, g, b].map(x => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0')).join('');
const mix = (c, d, k) => { const a = hex(c), b = hex(d); return toHex(a.map((x, i) => x + (b[i] - x) * k)); };
const shade = (c, k) => k >= 0 ? mix(c, '#ffffff', k) : mix(c, '#000000', -k);
const OUT = 'stroke="#060a14" stroke-opacity=".9" stroke-width="1.1" stroke-linejoin="round"';
function rng(seed) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}
const P = pts => pts.map(p => p.map(v => +v.toFixed(2)).join(',')).join(' ');
// Light comes from the top left. Facet brightness follows the facet's outward direction.
const LIGHT = [-0.6, -0.8];
function facetShade(color, nx, ny, lo = -0.42, hi = 0.38) {
  const d = nx * LIGHT[0] + ny * LIGHT[1]; // -1..1
  return shade(color, d >= 0 ? d * hi : -d * lo);
}
function nugget(id, color, { n = 7, r = 10.5, jit = 0.28, cx = 16, cy = 17.5, gloss = 0.5 } = {}) {
  const rand = rng(id), pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand() * 0.5;
    const rr = r * (1 - jit / 2 + rand() * jit);
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.86]);
  }
  // inner top facet: a smaller, offset copy, so the nugget reads as a faceted 3D lump
  const top = pts.map(([x, y]) => [cx - 1.6 + (x - cx) * 0.48, cy - 2.2 + (y - cy) * 0.48]);
  let s = `<ellipse cx="16" cy="28.4" rx="10" ry="2.2" fill="#000" opacity=".35"/>`;
  s += `<polygon points="${P(pts)}" fill="${shade(color, -0.3)}" ${OUT}/>`;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n], ta = top[i], tb = top[(i + 1) % n];
    const mx = (a[0] + b[0]) / 2 - cx, my = (a[1] + b[1]) / 2 - cy, l = Math.hypot(mx, my) || 1;
    s += `<polygon points="${P([a, b, tb, ta])}" fill="${facetShade(color, mx / l, my / l)}"/>`;
  }
  s += `<polygon points="${P(top)}" fill="${shade(color, 0.22)}"/>`;
  s += `<polygon points="${P(pts)}" fill="none" ${OUT}/>`;
  // glint
  const g = top[Math.floor(n * 0.62) % n];
  s += `<path d="M${(g[0] + 1).toFixed(1)} ${(g[1] + 1.6).toFixed(1)}l1.1 -2.4 1.1 2.4 -1.1 .9z" fill="#fff" opacity="${gloss}"/>`;
  return s;
}
function crystal(color) {
  const shard = (x, y, w, h, tilt) => {
    const t = `rotate(${tilt} ${x} ${y + h})`;
    return `<g transform="${t}"><polygon points="${P([[x - w, y + h], [x - w, y + w * 0.9], [x, y], [x, y + h + 1.5]])}" fill="${shade(color, 0.3)}"/>` +
      `<polygon points="${P([[x, y], [x + w, y + w * 0.9], [x + w, y + h], [x, y + h + 1.5]])}" fill="${shade(color, -0.25)}"/>` +
      `<polygon points="${P([[x - w, y + h], [x - w, y + w * 0.9], [x, y], [x + w, y + w * 0.9], [x + w, y + h], [x, y + h + 1.5]])}" fill="none" ${OUT}/>` +
      `<line x1="${x - w * 0.45}" y1="${y + w * 1.4}" x2="${x - w * 0.45}" y2="${y + h - 1}" stroke="#fff" stroke-opacity=".55" stroke-width=".9" stroke-linecap="round"/></g>`;
  };
  return `<ellipse cx="16" cy="28.4" rx="10" ry="2.2" fill="#000" opacity=".35"/>` +
    `<circle cx="16" cy="16" r="11" fill="${color}" opacity=".16"/>` +
    shard(9.5, 10, 3, 15, -22) + shard(22.5, 11, 3, 14, 20) + shard(16, 3.5, 4, 22, 0);
}
function canister(color) {
  return `<ellipse cx="16" cy="29" rx="8" ry="1.8" fill="#000" opacity=".35"/>` +
    `<rect x="12.5" y="2.5" width="7" height="4" rx="1" fill="#5d6677" ${OUT}/>` +
    `<rect x="8" y="5.5" width="16" height="22.5" rx="5" fill="url(#cb)" ${OUT}/>` +
    `<rect x="10.5" y="10" width="11" height="13" rx="2.2" fill="${shade(color, -0.55)}" ${OUT}/>` +
    `<rect x="11.5" y="${11 + 3}" width="9" height="${11 - 3}" rx="1.6" fill="url(#gw)"/>` +
    `<circle cx="14" cy="17" r="1.1" fill="#fff" opacity=".8"/><circle cx="17.5" cy="19.5" r=".8" fill="#fff" opacity=".6"/>` +
    `<rect x="8.3" y="7.4" width="15.4" height="1.6" fill="${color}" opacity=".9"/>` +
    `<rect x="9.5" y="6.5" width="2" height="20" rx="1" fill="#fff" opacity=".22"/>` +
    `<defs><linearGradient id="cb" x1="0" x2="1"><stop offset="0" stop-color="#9aa6b8"/><stop offset=".35" stop-color="#d6dde8"/><stop offset="1" stop-color="#4a5262"/></linearGradient>` +
    `<linearGradient id="gw" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(color, 0.5)}"/><stop offset="1" stop-color="${color}"/></linearGradient></defs>`;
}
function exoticShard(color) {
  const c = [16, 15];
  const top = [16, 2.5], bot = [16, 28], l = [7.5, 14], r = [24.5, 14], m = [17.5, 17];
  return `<defs><radialGradient id="eg"><stop offset="0" stop-color="${shade(color, 0.3)}" stop-opacity=".9"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient></defs>` +
    `<circle cx="${c[0]}" cy="${c[1]}" r="15" fill="url(#eg)"/>` +
    `<ellipse cx="16" cy="16" rx="14" ry="4" fill="none" stroke="${shade(color, 0.5)}" stroke-width=".9" opacity=".75" transform="rotate(-18 16 16)"/>` +
    `<polygon points="${P([top, l, m])}" fill="${shade(color, 0.45)}"/>` +
    `<polygon points="${P([top, m, r])}" fill="${shade(color, 0.05)}"/>` +
    `<polygon points="${P([l, bot, m])}" fill="${shade(color, -0.25)}"/>` +
    `<polygon points="${P([m, bot, r])}" fill="${shade(color, -0.5)}"/>` +
    `<polygon points="${P([top, l, bot, r])}" fill="none" ${OUT}/>` +
    `<path d="M11 13.4 15.4 5.6" stroke="#fff" stroke-width="1" stroke-linecap="round" opacity=".85"/>` +
    `<circle cx="25.5" cy="6.5" r="1.1" fill="#fff" opacity=".9"/><circle cx="6" cy="22" r=".8" fill="#fff" opacity=".7"/>`;
}
function plates(color) {
  const slab = y => {
    const a = [5, y], b = [16, y - 5], c = [27, y], d = [16, y + 5], h = 3.2;
    return `<polygon points="${P([a, d, [d[0], d[1] + h], [a[0], a[1] + h]])}" fill="${shade(color, -0.2)}" ${OUT}/>` +
      `<polygon points="${P([d, c, [c[0], c[1] + h], [d[0], d[1] + h]])}" fill="${shade(color, -0.45)}" ${OUT}/>` +
      `<polygon points="${P([a, b, c, d])}" fill="${shade(color, 0.12)}" ${OUT}/>` +
      `<path d="M9.5 ${y} 16 ${y - 3}" stroke="#fff" stroke-opacity=".5" stroke-width=".9" stroke-linecap="round"/>`;
  };
  return `<ellipse cx="16" cy="28.6" rx="11" ry="2" fill="#000" opacity=".35"/>` + slab(20.5) + slab(15) + slab(9.5);
}
function circuits(color) {
  let pins = '';
  for (let i = 0; i < 4; i++) {
    const p = 10.2 + i * 3.9;
    pins += `<rect x="${p - 0.8}" y="3.4" width="1.6" height="4" fill="#c9cfd8"/><rect x="${p - 0.8}" y="24.6" width="1.6" height="4" fill="#c9cfd8"/>` +
      `<rect x="3.4" y="${p - 0.8}" width="4" height="1.6" fill="#c9cfd8"/><rect x="24.6" y="${p - 0.8}" width="4" height="1.6" fill="#c9cfd8"/>`;
  }
  return pins + `<rect x="6.5" y="6.5" width="19" height="19" rx="2.4" fill="#1b2433" ${OUT}/>` +
    `<path d="M8.5 11h4l2 2M8.5 20h3l2.5-2.5M23.5 12h-3.5l-1.5 1.5M23.5 21h-4" stroke="${color}" stroke-width="1.1" fill="none" stroke-linecap="round" opacity=".95"/>` +
    `<rect x="12" y="12" width="8" height="8" rx="1.2" fill="${shade(color, -0.35)}" stroke="${color}" stroke-width="1"/>` +
    `<rect x="13.6" y="13.6" width="2.4" height="2.4" fill="${shade(color, 0.6)}"/>` +
    `<circle cx="9" cy="9" r="1" fill="${color}"/><path d="M7.5 7.5h6" stroke="#fff" stroke-opacity=".25" stroke-width="1"/>`;
}
function optics(color) {
  return `<defs><radialGradient id="ol" cx=".38" cy=".35" r=".75"><stop offset="0" stop-color="${shade(color, 0.75)}"/><stop offset=".55" stop-color="${color}"/><stop offset="1" stop-color="${shade(color, -0.65)}"/></radialGradient>` +
    `<linearGradient id="orim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e5ebf3"/><stop offset=".5" stop-color="#7e8899"/><stop offset="1" stop-color="#363d4a"/></linearGradient></defs>` +
    `<ellipse cx="16" cy="29" rx="9" ry="1.8" fill="#000" opacity=".35"/>` +
    `<circle cx="16" cy="15.5" r="12" fill="url(#orim)" ${OUT}/>` +
    `<circle cx="16" cy="15.5" r="8.6" fill="url(#ol)" ${OUT}/>` +
    `<path d="M10.6 13.5a6 6 0 0 1 5-5" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round" opacity=".9"/>` +
    `<circle cx="20" cy="19" r="1.2" fill="#fff" opacity=".5"/>` +
    `<circle cx="16" cy="15.5" r="10.3" fill="none" stroke="#000" stroke-opacity=".35" stroke-dasharray="1.2 2.2"/>`;
}
function powerCore(color) {
  return `<defs><radialGradient id="pg"><stop offset="0" stop-color="#fff"/><stop offset=".35" stop-color="${shade(color, 0.3)}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>` +
    `<linearGradient id="pm" x1="0" x2="1"><stop offset="0" stop-color="#8a93a3"/><stop offset=".4" stop-color="#cfd6e0"/><stop offset="1" stop-color="#3c4350"/></linearGradient></defs>` +
    `<ellipse cx="16" cy="29" rx="8.5" ry="1.8" fill="#000" opacity=".35"/>` +
    `<circle cx="16" cy="16" r="11" fill="url(#pg)" opacity=".55"/>` +
    `<rect x="10" y="8" width="12" height="16" rx="2" fill="${shade(color, -0.2)}" ${OUT}/>` +
    `<rect x="12" y="9.5" width="8" height="13" rx="1.5" fill="url(#pg)"/>` +
    `<rect x="8.5" y="3.5" width="15" height="5.5" rx="1.6" fill="url(#pm)" ${OUT}/>` +
    `<rect x="8.5" y="23" width="15" height="5.5" rx="1.6" fill="url(#pm)" ${OUT}/>` +
    `<path d="M11.5 5.5h9M11.5 25h9" stroke="#000" stroke-opacity=".35" stroke-width=".9"/>` +
    `<path d="M16 11.5 14.4 16h3.2L16 20.5" stroke="#fff" stroke-width="1.1" fill="none" stroke-linejoin="round" stroke-linecap="round"/>`;
}
const SHAPES = {
  iron: c => nugget('iron', c, { n: 8, jit: 0.22, gloss: 0.35 }),
  copper: c => nugget('copper!', c, { n: 7, jit: 0.34, gloss: 0.6 }) + `<circle cx="11.5" cy="21" r="1.3" fill="#5fbf9a" opacity=".7"/><circle cx="20" cy="23" r=".9" fill="#5fbf9a" opacity=".6"/>`,
  ice: c => nugget('ice', c, { n: 6, jit: 0.2, gloss: 0.95 }) + `<path d="M10.5 19.5l3-5M19 21l2.5-4" stroke="#fff" stroke-opacity=".7" stroke-width=".9" stroke-linecap="round"/>`,
  titanium: c => nugget('titan', c, { n: 7, jit: 0.24, gloss: 0.7 }),
  crystal: c => crystal(c),
  iridium: c => nugget('iridium', c, { n: 9, jit: 0.16, r: 10, gloss: 1 }) + `<circle cx="13" cy="13" r="2.2" fill="#fff" opacity=".35"/>`,
};
const KIND_SHAPES = { ore: (id, c) => nugget(id, c), gas: (id, c) => canister(c), exotic: (id, c) => exoticShard(c),
  component: (id, c) => ({ plates, circuits, optics, cores: powerCore }[id] || circuits)(c) };

export function materialIconSVG(id) {
  const m = MATERIALS[id] || { color: '#9aa6b8', kind: 'ore' };
  const body = SHAPES[id] ? SHAPES[id](m.color) : (KIND_SHAPES[m.kind] || KIND_SHAPES.ore)(id, m.color);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">${body}</svg>`;
}
export function materialIcon(id, { size = 32 } = {}) {
  const key = id + '|' + size;
  let url = svgCache.get(key);
  if (!url) {
    const svg = materialIconSVG(id).replace('width="32" height="32"', `width="${size}" height="${size}"`);
    url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    svgCache.set(key, url);
  }
  return url;
}

// ---------------------------------------------------------------- part renders
const ICON_FORMAT = 2; // bump when the render setup changes
const DB = 'starforge-icons', STORE = 'icons';
const mem = new Map();
const queue = [];
let busy = false, ctx3 = null, dbp = null;

function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36); }
function partKey(def, size, paint) {
  const mv = materialsSignature();
  const sig = hashStr(String(def.build) + JSON.stringify(def.size) + def.category);
  return `${def.id}|${sig}|m${mv}|f${ICON_FORMAT}|${size}|${paint}`;
}
// Changes whenever the shared slot materials change (colour, finish, textures added or removed).
let matSig = null;
function materialsSignature() {
  if (matSig) return matSig;
  const m = getSlotMaterials();
  const parts = Object.keys(m).sort().map(k => {
    const x = m[k];
    return [k, x.type, x.color?.getHexString(), x.emissive?.getHexString(), x.metalness, x.roughness, x.emissiveIntensity,
      !!x.map, !!x.normalMap, !!x.roughnessMap, !!x.metalnessMap, !!x.emissiveMap, x.vertexColors].join(':');
  });
  return (matSig = hashStr(parts.join('|')));
}
function openDB() {
  if (dbp) return dbp;
  dbp = new Promise(res => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = r.onblocked = () => res(null);
    } catch { res(null); }
  });
  return dbp;
}
async function dbGet(key) {
  const db = await openDB(); if (!db) return null;
  return new Promise(res => { try { const q = db.transaction(STORE).objectStore(STORE).get(key); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); } catch { res(null); } });
}
async function dbPut(key, val) {
  const db = await openDB(); if (!db) return;
  try { db.transaction(STORE, 'readwrite').objectStore(STORE).put(val, key); } catch {}
}
export async function clearIconCache() {
  mem.clear();
  const db = await openDB(); if (!db) return;
  try { db.transaction(STORE, 'readwrite').objectStore(STORE).clear(); } catch {}
}

export function partIcon(partId, { size = 96, paint = '#7d93b4' } = {}) {
  const def = getPart(partId);
  if (!def) return Promise.reject(new Error('unknown part ' + partId));
  size = Math.max(16, Math.min(512, Math.round(size)));
  const key = partKey(def, size, paint);
  let p = mem.get(key);
  if (p) return p;
  p = dbGet(key).then(hit => hit || new Promise((resolve, reject) => {
    queue.push({ def, size, paint, key, resolve, reject });
    pump();
  }));
  p.catch(() => mem.delete(key));
  mem.set(key, p);
  return p;
}
export function prefetchPartIcons(ids, opts) { for (const id of ids) partIcon(id, opts).catch(() => {}); }

const idle = fn => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 400 }) : setTimeout(() => fn({ timeRemaining: () => 8 }), 16));
function pump() {
  if (busy || !queue.length) return;
  busy = true;
  idle(deadline => {
    // render as many as fit in this idle slice (at least one so the queue always moves)
    do {
      const job = queue.shift();
      try { const url = render(job.def, job.size, job.paint); dbPut(job.key, url); job.resolve(url); }
      catch (e) { job.reject(e); }
    } while (queue.length && deadline.timeRemaining() > 6);
    busy = false;
    pump();
  });
}

function setup() {
  if (ctx3) return ctx3;
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.environmentIntensity = 0.55;
  const key = new THREE.DirectionalLight(0xfff1de, 2.6); key.position.set(-3, 5, -4);
  const rim = new THREE.DirectionalLight(0x8fc4ff, 2.2); rim.position.set(4, 2, 5);
  const fill = new THREE.HemisphereLight(0xbfd2ff, 0x1a1420, 0.7);
  scene.add(key, rim, fill);
  const camera = new THREE.PerspectiveCamera(26, 1, 0.05, 500);
  const root = new THREE.Group(); scene.add(root);
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); ctx3 = null; });
  return (ctx3 = { renderer, scene, camera, root, canvas });
}

const VIEW = new THREE.Vector3(1.05, 0.85, -1.35).normalize(); // front-right-above: the nose (-Z) faces the viewer
function render(def, size, paint) {
  const { renderer, scene, camera, root, canvas } = setup();
  const mats = getSlotMaterials();
  const geos = [];
  const pc = new THREE.Color(paint);
  const builder = {
    add(slot, geo, color) {
      if (!geo || !mats[slot]) return;
      const g = geo.index ? geo.toNonIndexed() : geo.clone();
      if (!g.attributes.normal) g.computeVertexNormals();
      const col = new THREE.Color(color ?? (slot === 'paint' ? pc : 0xffffff));
      const n = g.attributes.position.count, arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { arr[i * 3] = col.r; arr[i * 3 + 1] = col.g; arr[i * 3 + 2] = col.b; }
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      geos.push(g);
      root.add(new THREE.Mesh(g, mats[slot]));
    },
  };
  try { def.build(builder); }
  catch (e) { clear(root, geos); throw e; }
  // frame the part: bounding sphere, three-quarter view
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) { clear(root, geos); throw new Error('part ' + def.id + ' has no geometry'); }
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const dist = sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.02;
  camera.position.copy(sphere.center).addScaledVector(VIEW, dist);
  camera.near = dist / 20; camera.far = dist * 4;
  camera.lookAt(sphere.center); camera.updateProjectionMatrix();
  const px = Math.min(512, size * 2); // supersample, then the browser downsamples crisply
  renderer.setSize(px, px, false);
  renderer.render(scene, camera);
  const url = canvas.toDataURL('image/png');
  clear(root, geos);
  return url;
}
function clear(root, geos) {
  root.clear();
  geos.forEach(g => g.dispose());
}
