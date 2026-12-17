import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from './noise.js';

// Ship blueprints: block definitions, derived stats, validation and mesh generation.
// Grid coordinates: x right, y up, z back (the ship flies toward -Z). One cell is CELL_SIZE units.
export const CELL_SIZE = 1.5;
export const GRID = { min: [-7, -4, -10], max: [7, 4, 10] }; // 15 x 9 x 21 cells
export const MAX_BLOCKS = 320;
const NX = 15, NY = 9, NZ = 21;

// mass in tonnes, hp adds to hull. Costs are ore units paid from cargo.
export const BLOCK_TYPES = [
  { id: 'c', key: 'cockpit', name: 'Cockpit', cost: { iron: 4, ice: 3, crystal: 1 }, mass: 3, hp: 10, paint: true, color: '#7fd8ff', desc: 'Pilot seat. Exactly one.' },
  { id: 'h', key: 'hull', name: 'Hull', cost: { iron: 2 }, mass: 1, hp: 3, paint: true, color: '#d9dee6', desc: 'Light structure' },
  { id: 'a', key: 'armor', name: 'Armor', cost: { iron: 2, titanium: 2 }, mass: 2.5, hp: 8, paint: true, color: '#7d8796', desc: '+8 hull, heavy' },
  { id: 't', key: 'thruster', name: 'Thruster', cost: { iron: 2, copper: 3 }, mass: 1.5, hp: 2, color: '#6fd0ff', desc: 'Thrust. Fires back, needs an open cell behind' },
  { id: 'g', key: 'cargo', name: 'Cargo pod', cost: { iron: 3, ice: 2, titanium: 1 }, mass: 1.2, hp: 2, color: '#e8b33a', desc: '+10 cargo' },
  { id: 'l', key: 'laser', name: 'Mining laser', cost: { copper: 3, crystal: 1 }, mass: 1, hp: 2, color: '#5ff4ff', desc: 'Cuts faster. Needs an open cell in front' },
  { id: 's', key: 'shield', name: 'Shield gen', cost: { copper: 2, ice: 2, crystal: 1 }, mass: 1.5, hp: 2, color: '#6fb8ff', desc: '+10 shield, faster recharge' },
  { id: 'f', key: 'fin', name: 'Fin', cost: { iron: 1, copper: 1 }, mass: 0.4, hp: 1, paint: true, color: '#c9cfd8', desc: 'Sharper turning' },
  { id: 'n', key: 'light', name: 'Light', cost: { copper: 1, ice: 1 }, mass: 0.1, hp: 0, paint: true, color: '#ff5fe0', desc: 'Cosmetic glow, uses paint' },
];
export const BLOCK = Object.fromEntries(BLOCK_TYPES.map(b => [b.id, b]));
export const PAINTS = [
  { name: 'Arctic', body: '#e6eaef', glow: '#5ff4ff' },
  { name: 'Graphite', body: '#5a6270', glow: '#f4f6ff' },
  { name: 'Crimson', body: '#d23f4d', glow: '#ff3344' },
  { name: 'Cobalt', body: '#3f6fd8', glow: '#4f8bff' },
  { name: 'Amber', body: '#e3a63a', glow: '#ffae3a' },
  { name: 'Jade', body: '#3caa7a', glow: '#33ff88' },
];
const BOXY = new Set(['c', 'h', 'a']);

export const inBounds = (x, y, z) => x >= GRID.min[0] && x <= GRID.max[0] && y >= GRID.min[1] && y <= GRID.max[1] && z >= GRID.min[2] && z <= GRID.max[2];
export const keyOf = (x, y, z) => (x + 7) + NX * ((y + 4) + NY * (z + 10));
const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const at = (m, x, y, z) => inBounds(x, y, z) ? m.get(keyOf(x, y, z)) : undefined;

// ---------- encoding ----------
// Compact form: { v: 1, b: "<5 chars per block>" } with x, y, z offset into base36 digits, the type letter and a paint digit.
export function encodeBlueprint(m) {
  let s = '';
  for (const b of [...m.values()].sort((a, c) => keyOf(a.x, a.y, a.z) - keyOf(c.x, c.y, c.z)))
    s += (b.x + 7).toString(36) + (b.y + 4).toString(36) + (b.z + 10).toString(36) + b.t + (b.p | 0);
  return { v: 1, b: s };
}
// Parses untrusted input (object or JSON string). Returns a Map or null. Never throws.
export function decodeBlueprint(raw) {
  try {
    if (typeof raw === 'string') { if (raw.length > 4096) return null; raw = JSON.parse(raw); }
    const s = raw && raw.v === 1 ? raw.b : null;
    if (typeof s !== 'string' || !s.length || s.length % 5 || s.length > MAX_BLOCKS * 5) return null;
    const m = new Map();
    for (let i = 0; i < s.length; i += 5) {
      const d = c => /^[0-9a-z]$/.test(c) ? parseInt(c, 36) : -99;
      const x = d(s[i]) - 7, y = d(s[i + 1]) - 4, z = d(s[i + 2]) - 10, t = s[i + 3], p = d(s[i + 4]);
      if (!inBounds(x, y, z) || !BLOCK[t] || !(p >= 0 && p < PAINTS.length)) return null;
      const k = keyOf(x, y, z);
      if (!m.has(k)) m.set(k, { x, y, z, t, p });
    }
    return m;
  } catch { return null; }
}
export const cloneBlocks = m => new Map([...m].map(([k, b]) => [k, { ...b }]));

// ---------- starter ship ----------
const STARTER_LIST = (() => {
  const L = [], add = (x, y, z, t, p = 0) => L.push({ x, y, z, t, p });
  add(0, 0, -5, 'l'); add(0, 0, -4, 'h'); add(0, 0, -3, 'c');
  for (let z = -2; z <= 3; z++) { add(0, 0, z, 'h', z === 3 ? 1 : 0); add(1, 0, z, 'h', z === -2 ? 2 : 0); add(-1, 0, z, 'h', z === -2 ? 2 : 0); }
  add(1, 0, 4, 't'); add(-1, 0, 4, 't');
  for (const z of [0, 1]) { add(1, -1, z, 'g'); add(-1, -1, z, 'g'); }
  add(0, 1, 0, 's'); add(0, 1, 1, 's');
  for (const s of [1, -1]) {
    for (const [x, z] of [[2, 0], [2, 1], [2, 2], [3, 1], [3, 2], [4, 2]]) add(s * x, 0, z, 'f', x === 4 ? 2 : 0);
    add(s * 5, 0, 2, 'n', s > 0 ? 5 : 2); // green to starboard, red to port
  }
  add(0, 1, 2, 'f', 2); add(0, 1, 3, 'f', 2); add(0, 2, 3, 'f', 2);
  return L;
})();
export const starterBlocks = () => new Map(STARTER_LIST.map(b => [keyOf(b.x, b.y, b.z), { ...b }]));
export const starterBlueprint = () => encodeBlueprint(starterBlocks());

// ---------- analysis ----------
const thrusterOpen = (m, b) => !at(m, b.x, b.y, b.z + 1);
const laserOpen = (m, b) => !at(m, b.x, b.y, b.z - 1);
function connected(m) {
  const seen = new Set();
  const ck = [...m.values()].find(b => b.t === 'c');
  if (!ck) return seen;
  const stack = [ck];
  seen.add(keyOf(ck.x, ck.y, ck.z));
  while (stack.length) {
    const b = stack.pop();
    for (const [dx, dy, dz] of DIRS) {
      const n = at(m, b.x + dx, b.y + dy, b.z + dz);
      if (!n) continue;
      const k = keyOf(n.x, n.y, n.z);
      if (!seen.has(k)) { seen.add(k); stack.push(n); }
    }
  }
  return seen;
}
// The laser beam leaves from the frontmost open emitter (closest to the centre line on ties).
function mainLaser(m) {
  let best = null;
  for (const b of m.values()) if (b.t === 'l' && laserOpen(m, b) &&
    (!best || b.z < best.z || (b.z === best.z && Math.abs(b.x) + Math.abs(b.y) < Math.abs(best.x) + Math.abs(best.y)))) best = b;
  return best;
}

export function validateDesign(m) {
  const errors = [], warnings = [];
  const n = t => [...m.values()].filter(b => b.t === t);
  const cockpits = n('c').length;
  if (!cockpits) errors.push('Add a cockpit: every ship needs one pilot seat.');
  if (cockpits > 1) errors.push(`Only one cockpit allowed (found ${cockpits}).`);
  const seen = connected(m);
  const loose = new Set();
  if (cockpits) for (const [k] of m) if (!seen.has(k)) loose.add(k);
  if (loose.size) errors.push(`${loose.size} block${loose.size > 1 ? 's are' : ' is'} not connected to the cockpit (shown in red).`);
  const th = n('t'), thOpen = th.filter(b => thrusterOpen(m, b));
  if (!thOpen.length) errors.push(th.length ? 'Every thruster is blocked: leave the cell behind one open.' : 'Add a thruster: they fire backwards.');
  else if (thOpen.length < th.length) warnings.push(`${th.length - thOpen.length} thruster${th.length - thOpen.length > 1 ? 's are' : ' is'} blocked from behind and give no thrust.`);
  const ls = n('l'), lsOpen = ls.filter(b => laserOpen(m, b));
  if (!lsOpen.length) errors.push(ls.length ? 'Every mining laser is blocked: leave the cell in front of one open.' : 'Add a mining laser: you cannot mine without one.');
  else if (lsOpen.length < ls.length) warnings.push(`${ls.length - lsOpen.length} laser${ls.length - lsOpen.length > 1 ? 's are' : ' is'} blocked from the front and do nothing.`);
  if (m.size > MAX_BLOCKS) errors.push(`Too many blocks (${m.size} / ${MAX_BLOCKS}).`);
  const bad = new Set(loose);
  for (const b of th) if (!thrusterOpen(m, b)) bad.add(keyOf(b.x, b.y, b.z));
  for (const b of ls) if (!laserOpen(m, b)) bad.add(keyOf(b.x, b.y, b.z));
  return { ok: !errors.length, errors, warnings, loose, bad };
}

// Raw stats from blocks only; finalStats() adds the station upgrades on top.
function rawStats(m) {
  let mass = 0, hp = 0, cx = 0, cy = 0, cz = 0;
  const cnt = Object.fromEntries(BLOCK_TYPES.map(b => [b.id, 0]));
  for (const b of m.values()) {
    const d = BLOCK[b.t];
    mass += d.mass; hp += d.hp; cnt[b.t]++;
    cx += b.x * d.mass; cy += b.y * d.mass; cz += b.z * d.mass;
  }
  mass = Math.max(mass, 0.1);
  const com = [cx / mass, cy / mass, cz / mass];
  let inertia = 0, radius = 0;
  for (const b of m.values()) {
    const dx = b.x - com[0], dy = b.y - com[1], dz = b.z - com[2], r2 = dx * dx + dy * dy + dz * dz;
    inertia += BLOCK[b.t].mass * (r2 + 0.17);
    radius = Math.max(radius, Math.sqrt(r2) + 0.87);
  }
  let thrust = 0, lasers = 0;
  for (const b of m.values()) { if (b.t === 't' && thrusterOpen(m, b)) thrust++; if (b.t === 'l' && laserOpen(m, b)) lasers++; }
  return { mass, hp, com, inertia, radius: radius * CELL_SIZE, thrust, lasers, cnt };
}
const BASE = rawStats(starterBlocks());
const finF = n => 1 + 0.03 * Math.min(n, 40);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function computeStats(m) {
  const r = rawStats(m), c = r.cnt;
  const tw = (r.thrust / r.mass) / (BASE.thrust / BASE.mass); // thrust-to-weight relative to the starter
  const nl = Math.min(r.lasers, 4);
  const ck = [...m.values()].find(b => b.t === 'c');
  const toLocal = (x, y, z) => [(x - r.com[0]) * CELL_SIZE, (y - r.com[1]) * CELL_SIZE, (z - r.com[2]) * CELL_SIZE];
  const size = r.radius / BASE.radius;
  return {
    mass: Math.round(r.mass * 10) / 10,
    accel: r.thrust ? clamp(70 * tw, 20, 140) : 0,
    maxSpeed: r.thrust ? clamp(95 * Math.sqrt(tw), 40, 150) : 0,
    turn: clamp(Math.sqrt(BASE.inertia / r.inertia) * finF(c.f) / finF(BASE.cnt.f), 0.35, 1.8),
    cargo: 20 + 10 * c.g,
    hull: Math.max(10, r.hp),
    shieldMax: 20 + 10 * c.s,
    shieldRegen: 5 + 2.5 * c.s,
    laserDps: nl ? 22 * (1 + 0.5 * (nl - 1)) : 0,
    laserRange: nl ? 360 + 25 * (nl - 1) : 0,
    blocks: m.size, counts: c,
    radius: r.radius, size,
    collideR: 6 * size, hitR: 6.5 * size, camScale: clamp(size, 0.7, 3),
    eye: ck ? toLocal(ck.x, ck.y + 0.45, ck.z - 0.1) : [0, 1.5, -2.5],
  };
}
// Station upgrades stay multipliers or bonuses on top of the blueprint.
export function finalStats(s, up = {}) {
  const L = up.laser | 0, C = up.cargo | 0, E = up.engine | 0, S = up.shield | 0;
  return {
    ...s,
    cargo: s.cargo + 40 * C,
    laserDps: s.laserDps * (1 + 0.55 * L),
    laserRange: s.laserRange + 60 * L,
    maxSpeed: s.maxSpeed * (1 + (28 / 95) * E),
    accel: s.accel * (1 + 0.25 * E),
    shieldMax: s.shieldMax + 25 * S,
    shieldRegen: s.shieldRegen + 4 * S,
  };
}

// ---------- materials & textures ----------
function atlasTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d'), r = mulberry32(77), S = 256;
  const bevel = (k, w) => {
    g.fillStyle = `rgba(255,255,255,${0.5 * k})`; g.fillRect(0, 0, S, w); g.fillRect(0, 0, w, S);
    g.fillStyle = `rgba(10,14,22,${0.55 * k})`; g.fillRect(0, S - w, S, w); g.fillRect(S - w, 0, w, S);
    g.strokeStyle = 'rgba(8,10,16,.9)'; g.lineWidth = 3; g.strokeRect(1.5, 1.5, S - 3, S - 3);
  };
  const speckle = (n, a) => { for (let i = 0; i < n; i++) { g.fillStyle = `rgba(0,0,0,${r() * a})`; g.fillRect(r() * S, r() * S, 2 + r() * 3, 2 + r() * 3); } };
  const rivets = (inset, rad) => {
    for (const [x, y] of [[inset, inset], [S - inset, inset], [inset, S - inset], [S - inset, S - inset]]) {
      g.fillStyle = 'rgba(20,24,32,.7)'; g.beginPath(); g.arc(x, y, rad, 0, 7); g.fill();
      g.fillStyle = 'rgba(255,255,255,.5)'; g.beginPath(); g.arc(x - rad * 0.3, y - rad * 0.3, rad * 0.4, 0, 7); g.fill();
    }
  };
  const tile = (tx, ty, f) => { g.save(); g.translate(tx * S, ty * S); g.beginPath(); g.rect(0, 0, S, S); g.clip(); f(); g.restore(); };
  tile(0, 0, () => { // hull plate
    g.fillStyle = '#e9edf2'; g.fillRect(0, 0, S, S); speckle(500, 0.05);
    g.fillStyle = 'rgba(30,38,52,.08)'; g.fillRect(24, 24, S - 48, S - 48);
    g.strokeStyle = 'rgba(30,38,52,.35)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(S * 0.62, 14); g.lineTo(S * 0.62, S - 14); g.moveTo(14, S * 0.38); g.lineTo(S * 0.62, S * 0.38); g.stroke();
    bevel(1, 7); rivets(18, 5);
  });
  tile(1, 0, () => { // armor
    g.fillStyle = '#a9b1bb'; g.fillRect(0, 0, S, S); speckle(900, 0.12);
    g.fillStyle = 'rgba(0,0,0,.18)'; for (let i = -S; i < S * 2; i += 28) { g.save(); g.translate(i, 0); g.rotate(0.6); g.fillRect(0, -S, 9, S * 3); g.restore(); }
    g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(30, 30, S - 60, S - 60);
    bevel(1.3, 14); rivets(32, 9);
  });
  tile(0, 1, () => { // dark machinery with vents
    g.fillStyle = '#4a5160'; g.fillRect(0, 0, S, S); speckle(600, 0.15);
    for (let y = 46; y < S - 46; y += 22) { g.fillStyle = '#151922'; g.fillRect(40, y, S - 80, 11); g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(40, y + 11, S - 80, 3); }
    bevel(0.8, 8);
  });
  tile(1, 1, () => { // cargo container
    g.fillStyle = '#ece6d8'; g.fillRect(0, 0, S, S); speckle(400, 0.08);
    for (let k = 0; k < 2; k++) {
      const y = k ? S - 40 : 14;
      for (let x = -40; x < S + 40; x += 36) { g.fillStyle = '#e8b33a'; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 18, y); g.lineTo(x + 44, y + 26); g.lineTo(x + 26, y + 26); g.fill(); }
      g.fillStyle = 'rgba(20,24,32,.85)'; g.fillRect(0, y - 3, S, 3); g.fillRect(0, y + 26, S, 3);
    }
    for (let x = 52; x < S - 30; x += 50) { g.fillStyle = 'rgba(30,38,52,.25)'; g.fillRect(x, 48, 7, S - 96); }
    bevel(0.7, 6);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
let MATS = null;
function mats() {
  if (MATS) return MATS;
  MATS = {
    body: new THREE.MeshStandardMaterial({ map: atlasTexture(), vertexColors: true, metalness: 0.45, roughness: 0.45 }),
    glass: new THREE.MeshStandardMaterial({ color: '#0b1b2c', metalness: 0.9, roughness: 0.08, emissive: '#1aa3ff', emissiveIntensity: 0.45 }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
    flame: new THREE.MeshBasicMaterial({ color: new THREE.Color('#6fd0ff').multiplyScalar(0.9), transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  };
  return MATS;
}
const TILE = { hull: [0, 0], armor: [1, 0], mech: [0, 1], cargo: [1, 1] };

// ---------- geometry ----------
const BOX = new THREE.BoxGeometry(1, 1, 1).toNonIndexed(); // faces in order +x -x +y -y +z -z, 6 vertices each
const _col = new THREE.Color();
class Bucket {
  constructor(attrs) { this.attrs = attrs; this.list = []; }
  add(geo, color, tile, extra) {
    if (geo.index) geo = geo.toNonIndexed();
    const n = geo.attributes.position.count;
    for (const k of Object.keys(geo.attributes)) if (!this.attrs.includes(k)) geo.deleteAttribute(k);
    if (this.attrs.includes('uv')) {
      if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
      const uv = geo.attributes.uv, [tx, ty] = tile || TILE.mech;
      for (let i = 0; i < n; i++) uv.setXY(i, tx * 0.5 + 0.008 + uv.getX(i) * 0.484, (1 - ty) * 0.5 + 0.008 + uv.getY(i) * 0.484);
    }
    if (this.attrs.includes('color')) {
      const a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) a.set([color.r, color.g, color.b], i * 3);
      geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
    }
    if (extra) for (const [k, v] of Object.entries(extra)) geo.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n).fill(v), 1));
    this.list.push(geo);
  }
  build() {
    if (!this.list.length) return null;
    const g = mergeGeometries(this.list, false);
    this.list.forEach(x => x.dispose());
    g.computeBoundingSphere();
    return g;
  }
}
const lin = c => _col.set(c).clone();

// A box cell with optional culled faces and a tapered front.
function cellBox(keep, taper, s = 1) {
  const src = BOX.attributes, pos = [], uv = [];
  for (let f = 0; f < 6; f++) {
    if (!keep[f]) continue;
    for (let i = f * 6; i < f * 6 + 6; i++) {
      let x = src.position.getX(i) * s, y = src.position.getY(i) * s, z = src.position.getZ(i) * s;
      if (taper && z < 0) {
        if (taper.top && !taper.bot && y > 0) y = -0.1 * s;
        else if (taper.bot && !taper.top && y < 0) y = 0.1 * s;
        else if (taper.top && taper.bot) y *= 0.4;
        if (taper.right && x > 0) x = 0.18 * s;
        if (taper.left && x < 0) x = -0.18 * s;
      }
      pos.push(x, y, z); uv.push(src.uv.getX(i), src.uv.getY(i));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}
// Moves listed vertices of a box: used to sweep fins.
function sweep(geo, test, fn) {
  const p = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); if (test(v)) { fn(v); p.setXYZ(i, v.x, v.y, v.z); } }
  geo.computeVertexNormals();
  return geo;
}

function blockParts(m, b, B, ox, oy, oz, opts) {
  const C = CELL_SIZE, d = BLOCK[b.t], paint = PAINTS[b.p] || PAINTS[0];
  const X = b.x * C - ox, Y = b.y * C - oy, Z = b.z * C - oz;
  const nb = (dx, dy, dz) => at(m, b.x + dx, b.y + dy, b.z + dz);
  const place = g => g.translate(X, Y, Z);
  const mech = lin('#ffffff');
  if (BOXY.has(b.t)) {
    const taper = b.t !== 'c' ? taperOf(m, b) : null;
    const keep = DIRS.map(([dx, dy, dz]) => {
      const n = nb(dx, dy, dz);
      return !(n && BOXY.has(n.t) && !taper && !(n.t !== 'c' && taperOf(m, n)));
    });
    const col = lin(paint.body);
    if (b.t === 'a') col.multiplyScalar(0.8);
    B.body.add(place(cellBox(keep, taper, C)), col, b.t === 'a' ? TILE.armor : TILE.hull);
    if (b.t === 'c') {
      const topOpen = !nb(0, 1, 0), frontOpen = !nb(0, 0, -1);
      let canopy;
      if (topOpen) {
        canopy = new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.4 * C, 0.42 * C, (frontOpen ? 0.62 : 0.45) * C).translate(0, 0.48 * C, frontOpen ? -0.08 * C : 0);
      } else if (frontOpen) {
        canopy = new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(-Math.PI / 2).scale(0.38 * C, 0.3 * C, 0.3 * C).translate(0, 0.05 * C, -0.48 * C);
      } else {
        canopy = new THREE.BoxGeometry(1.03 * C, 0.16 * C, 0.6 * C).translate(0, 0.18 * C, 0);
      }
      B.glass.add(place(canopy));
      B.glow.add(place(new THREE.BoxGeometry(0.06 * C, 0.06 * C, 0.5 * C).translate(0.52 * C, -0.2 * C, 0)), lin(paint.glow).multiplyScalar(2.5));
      B.glow.add(place(new THREE.BoxGeometry(0.06 * C, 0.06 * C, 0.5 * C).translate(-0.52 * C, -0.2 * C, 0)), lin(paint.glow).multiplyScalar(2.5));
    }
    return;
  }
  switch (b.t) {
    case 't': {
      const open = thrusterOpen(m, b);
      B.body.add(place(new THREE.BoxGeometry(0.86 * C, 0.86 * C, 0.9 * C)), mech, TILE.mech);
      B.body.add(place(new THREE.CylinderGeometry(0.3 * C, 0.4 * C, 0.42 * C, 16, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.62 * C)), lin('#8d96a6'), TILE.mech);
      B.body.add(place(new THREE.TorusGeometry(0.39 * C, 0.045 * C, 6, 20).translate(0, 0, 0.82 * C)), lin('#c9d0da'), TILE.hull);
      B.glow.add(place(new THREE.CircleGeometry(0.3 * C, 16).translate(0, 0, 0.5 * C)), open ? lin('#9fe6ff').multiplyScalar(1.4) : lin('#ff5040').multiplyScalar(0.6));
      if (open) {
        const nz = Z + 0.55 * C;
        B.flame.add(new THREE.ConeGeometry(0.38 * C, 2.7 * C, 14, 1, true).translate(0, 1.35 * C, 0).rotateX(Math.PI / 2).translate(X, Y, nz), null, null, { flameZ: nz });
        opts.nozzles.push(new THREE.Vector3(X, Y, Z + 0.62 * C));
      }
      break;
    }
    case 'g':
      B.body.add(place(new THREE.CylinderGeometry(0.47 * C, 0.47 * C, 0.92 * C, 18).rotateX(Math.PI / 2)), lin('#ffffff'), TILE.cargo);
      B.body.add(place(new THREE.BoxGeometry(0.62 * C, 0.62 * C, C)), lin('#9aa3b0'), TILE.mech);
      break;
    case 'l': {
      B.body.add(place(new THREE.BoxGeometry(0.72 * C, 0.72 * C, 0.9 * C)), mech, TILE.mech);
      B.body.add(place(new THREE.CylinderGeometry(0.1 * C, 0.17 * C, 0.75 * C, 10).rotateX(Math.PI / 2).translate(0, 0, -0.75 * C)), lin('#5b6372'), TILE.mech);
      B.body.add(place(new THREE.TorusGeometry(0.2 * C, 0.05 * C, 6, 14).translate(0, 0, -0.5 * C)), lin('#c9d0da'), TILE.hull);
      B.glow.add(place(new THREE.OctahedronGeometry(0.13 * C).translate(0, 0, -1.14 * C)), lin('#7fe8ff').multiplyScalar(3));
      break;
    }
    case 's': {
      B.body.add(place(new THREE.BoxGeometry(0.8 * C, 0.8 * C, 0.8 * C)), mech, TILE.mech);
      const dir = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, -1], [0, 0, 1]].find(([dx, dy, dz]) => !nb(dx, dy, dz)) || [0, 1, 0];
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...dir));
      const orb = new THREE.IcosahedronGeometry(0.26 * C, 1).translate(0, 0.42 * C, 0).applyQuaternion(q);
      const ring = new THREE.TorusGeometry(0.36 * C, 0.04 * C, 6, 24).rotateX(Math.PI / 2).translate(0, 0.42 * C, 0).applyQuaternion(q);
      B.glow.add(place(orb), lin('#4f9cff').multiplyScalar(1.15));
      B.glow.add(place(ring), lin('#8fd0ff').multiplyScalar(1.1));
      break;
    }
    case 'f': {
      const vertical = !nb(1, 0, 0) && !nb(-1, 0, 0) && (nb(0, -1, 0) || nb(0, 1, 0));
      let g;
      if (vertical) {
        const up = !!nb(0, -1, 0); // grows away from what it sits on
        g = sweep(new THREE.BoxGeometry(0.14 * C, C, C, 1, 1, 1), v => (up ? v.y > 0 : v.y < 0) && v.z < 0, v => { v.z = 0.1 * C; });
      } else {
        const outR = !nb(1, 0, 0), outL = !nb(-1, 0, 0);
        g = sweep(new THREE.BoxGeometry(C, 0.14 * C, C, 1, 1, 1), v => v.z < 0 && ((outR && !outL && v.x > 0) || (outL && !outR && v.x < 0) || (outL && outR)), v => { v.z = (outL && outR ? -0.1 : 0.1) * C; });
      }
      B.body.add(place(g), lin(paint.body), TILE.hull);
      break;
    }
    case 'n': {
      const att = DIRS.find(([dx, dy, dz]) => nb(dx, dy, dz)) || [0, -1, 0];
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(...att));
      B.body.add(place(new THREE.CylinderGeometry(0.28 * C, 0.34 * C, 0.2 * C, 12).translate(0, -0.4 * C, 0).applyQuaternion(q)), mech, TILE.mech);
      B.glow.add(place(new THREE.SphereGeometry(0.2 * C, 12, 8).translate(0, -0.16 * C, 0).applyQuaternion(q)), lin(paint.glow).multiplyScalar(4));
      break;
    }
  }
}
function taperOf(m, b) {
  if (b.t === 'c' || !BOXY.has(b.t)) return null;
  const has = (dx, dy, dz) => !!at(m, b.x + dx, b.y + dy, b.z + dz);
  if (has(0, 0, -1) || !has(0, 0, 1)) return null;
  const t = { top: !has(0, 1, 0), bot: !has(0, -1, 0), right: !has(1, 0, 0), left: !has(-1, 0, 0) };
  return t.top || t.bot || t.right || t.left ? t : null;
}

const FLAME_VS = ['#include <begin_vertex>', '#include <begin_vertex>\ntransformed.z = flameZ + (transformed.z - flameZ) * uFlame;'];
/**
 * Builds a ship mesh from a block Map. Returns { group, flames, nozzles, light, laserOrigin, stats, dispose }.
 * opts.center (default true): place the centre of mass at the origin. opts.light: add the engine PointLight to the group.
 */
export function buildShipMesh(m, opts = {}) {
  const center = opts.center !== false;
  const stats = computeStats(m);
  const r = rawStats(m);
  const C = CELL_SIZE;
  const [ox, oy, oz] = center ? r.com.map(v => v * C) : [0, 0, 0];
  const B = { body: new Bucket(['position', 'normal', 'uv', 'color']), glass: new Bucket(['position', 'normal']), glow: new Bucket(['position', 'normal', 'color']), flame: new Bucket(['position', 'normal', 'flameZ']) };
  const nozzles = [];
  for (const b of m.values()) blockParts(m, b, B, ox, oy, oz, { nozzles });
  const M = mats();
  const group = new THREE.Group();
  const geos = [];
  for (const k of ['body', 'glass', 'glow']) {
    const g = B[k].build();
    if (g) { geos.push(g); group.add(new THREE.Mesh(g, M[k])); }
  }
  // All flames are one mesh; flames[0].scale.z (set by the flight code) stretches them in the vertex shader.
  const proxy = new THREE.Object3D(), flames = [proxy];
  const fg = B.flame.build();
  let flameMat = null;
  if (fg) {
    geos.push(fg);
    flameMat = M.flame.clone();
    const u = { value: 1 };
    flameMat.onBeforeCompile = sh => { sh.uniforms.uFlame = u; sh.vertexShader = 'attribute float flameZ;\nuniform float uFlame;\n' + sh.vertexShader.replace(...FLAME_VS); };
    flameMat.customProgramCacheKey = () => 'shipFlame';
    const fm = new THREE.Mesh(fg, flameMat);
    fm.onBeforeRender = () => { u.value = proxy.scale.z; };
    fm.frustumCulled = false;
    group.add(fm);
  }
  // Nozzle markers for exhaust particles: at most 6, spread across the thrusters.
  const step = Math.max(1, nozzles.length / 6), nz = [];
  for (let i = 0; i < nozzles.length && nz.length < 6; i += step) {
    const o = new THREE.Object3D(); o.position.copy(nozzles[Math.floor(i)]); group.add(o); nz.push(o);
  }
  const avg = new THREE.Vector3();
  nozzles.forEach(p => avg.add(p)); if (nozzles.length) avg.divideScalar(nozzles.length);
  const light = new THREE.PointLight(0x6fd0ff, 0, 25 * stats.camScale, 2);
  light.position.copy(avg).add(new THREE.Vector3(0, -1, 5));
  if (opts.light) group.add(light);
  const ml = mainLaser(m);
  const laserOrigin = ml ? new THREE.Vector3(ml.x * C - ox, ml.y * C - oy, (ml.z - 1.14) * C - oz) : new THREE.Vector3(0, 0, -stats.radius);
  const dispose = () => { geos.forEach(g => g.dispose()); flameMat?.dispose(); };
  return { group, flames, nozzles: nz, light, laserOrigin, stats, dispose };
}

/**
 * Multiplayer seam: builds a ship from an untrusted blueprint (object, JSON string or Map).
 * Bad input falls back to the starter ship; blocks not connected to the cockpit are dropped.
 * Pass { light: true } only for the local player: every PointLight costs shading time on all meshes.
 */
export function createShipFromBlueprint(bp, opts = {}) {
  let m = bp instanceof Map ? bp : decodeBlueprint(bp);
  if (m) {
    const seen = connected(m);
    m = new Map([...m].filter(([k]) => seen.has(k)));
  }
  if (!m || ![...m.values()].some(b => b.t === 'c')) m = starterBlocks();
  return buildShipMesh(m, opts);
}

// Replaces the children of an existing ship object in place, so references to its group stay valid.
export function rebuildShip(target, m) {
  const next = buildShipMesh(m, { light: true });
  target.dispose?.();
  for (const c of [...target.group.children]) target.group.remove(c);
  for (const c of [...next.group.children]) target.group.add(c);
  Object.assign(target, { flames: next.flames, nozzles: next.nozzles, light: next.light, laserOrigin: next.laserOrigin, stats: next.stats, dispose: next.dispose });
  return target;
}

let active = starterBlueprint();
export function setActiveBlueprint(enc) { active = enc; }
// Compact JSON string of the local player's blueprint, for sending to other players.
export function getAppearance() { return JSON.stringify(active); }
