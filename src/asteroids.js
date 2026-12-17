import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, hash3, fbm3 } from './noise.js';
import { quality } from './quality.js'; // [gfx]
import { MATERIALS, MATERIAL_IDS } from './parts/api.js'; // [world]

// [world] One source of truth: every cargo material lives in MATERIALS (parts/api.js). ORES and ORE_IDS
// are the same objects, so cargo, markets and costs cover all of them (ores, gas, exotic, components).
// ROCK_TYPES are the materials that asteroids are made of.
export const ORES = MATERIALS;
export const ORE_IDS = MATERIAL_IDS;
export const ROCK_TYPES = ['iron', 'copper', 'ice', 'titanium', 'crystal', 'iridium'];
const SIZE = 1100;
const HP_PER_UNIT = 8;
const ICE_WORLD = new THREE.Vector3(-6000, -800, 3200);
const STARTER_FIELD = new THREE.Vector3(650, -40, -650);
const HAVEN = new THREE.Vector3(0, 0, -450);
// [world] Kessa's ring plane (same pose as planets.js builds it): an icy, gas-rich debris band.
const KESSA = new THREE.Vector3(7000, -1800, -9000), KESSA_R = 2600;
const KESSA_N = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2 + 0.35, 0.2, 0)));
const _rv = new THREE.Vector3();
// Kessa ring membership 0..1 for a point (1 = in the ring plane, between the ring's radii).
export function kessaRing(p, width = 220) {
  _rv.subVectors(p, KESSA);
  const h = _rv.dot(KESSA_N), r = Math.sqrt(Math.max(0, _rv.lengthSq() - h * h));
  const inR = KESSA_R * 1.35, outR = KESSA_R * 2.3;
  if (r < inR - 300 || r > outR + 300) return 0;
  return Math.exp(-((h / width) ** 2)) * Math.min(1, (r - inR + 300) / 600, (outR + 300 - r) / 600);
}
// Pulls a point toward Kessa's ring plane so ring chunks read as a thin band, not cubes.
function flattenRing(pos) {
  if (kessaRing(pos, 900) < 0.05) return;
  _rv.subVectors(pos, KESSA);
  pos.addScaledVector(KESSA_N, -_rv.dot(KESSA_N) * 0.85);
}
// Gas pockets: a deterministic fraction of ice rocks hold helium-3, siphoned slowly with the beam.
// Derived from the rock id with its own hash, so rock positions and ids never change.
export function gasPocket(it) {
  if (it.type !== 'ice') return 0;
  let h = 2166136261;
  for (let i = 0; i < it.id.length; i++) h = Math.imul(h ^ it.id.charCodeAt(i), 16777619);
  const r = ((h >>> 0) % 10000) / 10000;
  const ring = kessaRing(it.pos);
  const chance = ring > 0.2 ? 0.85 : 0.22;
  if (r >= chance) return 0;
  return Math.max(2, Math.round(it.units * (ring > 0.2 ? 0.7 : 0.35)));
}

function rockGeo(seed, rough = 0.4) {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = fbm3(v.x * 1.4 + seed * 3.7, v.y * 1.4, v.z * 1.4, 3, seed);
    v.multiplyScalar(1 + (n - 0.5) * 2 * rough);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}
function crystalGeo() {
  const parts = [rockGeo(9, 0.3).scale(0.7, 0.6, 0.7)];
  const r = mulberry32(42), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), d = new THREE.Vector3();
  for (let i = 0; i < 7; i++) {
    d.set(r() - 0.5, r() * 0.9 + 0.2, r() - 0.5).normalize();
    const len = 0.9 + r() * 0.9;
    const s = new THREE.OctahedronGeometry(1, 0).scale(0.22, len, 0.22).translate(0, len * 0.7, 0);
    q.setFromUnitVectors(up, i === 6 ? d.set(0, -1, 0.2).normalize() : d);
    s.applyQuaternion(q);
    parts.push(s);
  }
  const m = mergeGeometries(parts.map(g => g.toNonIndexed ? (g.index ? g.toNonIndexed() : g) : g));
  m.computeVertexNormals();
  return m;
}

const GEO = {
  iron: rockGeo(1), copper: rockGeo(2, 0.5), ice: rockGeo(3, 0.25),
  titanium: rockGeo(4, 0.55), crystal: crystalGeo(), iridium: rockGeo(5, 0.62), // [world] iridium
};
const MAT = {
  iron: new THREE.MeshStandardMaterial({ color: '#7d7268', roughness: 0.95, metalness: 0.1, flatShading: true }),
  copper: new THREE.MeshStandardMaterial({ color: '#a8643b', roughness: 0.55, metalness: 0.65, flatShading: true, emissive: '#3a1404', emissiveIntensity: 0.4 }),
  ice: new THREE.MeshStandardMaterial({ color: '#cdeeff', roughness: 0.15, metalness: 0.0, flatShading: true, emissive: '#2c7fb0', emissiveIntensity: 0.45 }),
  titanium: new THREE.MeshStandardMaterial({ color: '#56677d', roughness: 0.3, metalness: 0.9, flatShading: true }),
  crystal: new THREE.MeshStandardMaterial({ color: '#ff7ae6', roughness: 0.2, metalness: 0.2, flatShading: true, emissive: '#d42cc8', emissiveIntensity: 2.4 }),
  // [world] dense, pale-gold metal rock from the deep belt
  iridium: new THREE.MeshStandardMaterial({ color: '#8f8a78', roughness: 0.35, metalness: 0.95, flatShading: true, emissive: '#3a3218', emissiveIntensity: 0.5 }),
};

// [gfx] Procedural surface detail for the rocks (medium and up): 3D noise in object space gives mottling,
// crevices and roughness variation, ore veins glow in the ore's colour, and high/ultra add a noise bump.
// Instancing is untouched; each instance gets its own noise offset from its position.
const ROCK_LOOK = { // emi scales the material's own emissive; glow is the vein glow
  iron: { vein: '#b0673e', glow: 0.0, width: 0.03, mot: 0.45, freq: 2.6, emi: 1 },
  copper: { vein: '#ff9a55', glow: 0.5, width: 0.05, mot: 0.4, freq: 2.4, emi: 1 },
  ice: { vein: '#8fe8ff', glow: 1.1, width: 0.045, mot: 0.22, freq: 1.8, emi: 0.8 },
  titanium: { vein: '#d6ecff', glow: 0.5, width: 0.035, mot: 0.35, freq: 3.0, emi: 1 },
  crystal: { vein: '#ffb0f6', glow: 1.6, width: 0.05, mot: 0.3, freq: 2.0, emi: 0.32 },
  iridium: { vein: '#fff1b8', glow: 1.3, width: 0.06, mot: 0.38, freq: 2.8, emi: 1 }, // [world]
};
const ROCK_NOISE = `
varying vec3 vRockP;
float rkHash(vec3 p){ p = fract(p*vec3(443.897,441.423,437.195)); p += dot(p, p.yzx+19.19); return fract((p.x+p.y)*p.z); }
float rkNoise(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(rkHash(i), rkHash(i+vec3(1,0,0)), f.x), mix(rkHash(i+vec3(0,1,0)), rkHash(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(rkHash(i+vec3(0,0,1)), rkHash(i+vec3(1,0,1)), f.x), mix(rkHash(i+vec3(0,1,1)), rkHash(i+vec3(1,1,1)), f.x), f.y), f.z); }
vec3 rkPerturb(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float fd){
  vec3 sx = normalize(dFdx(surf_pos)), sy = normalize(dFdy(surf_pos));
  vec3 r1 = cross(sy, surf_norm), r2 = cross(surf_norm, sx);
  float det = dot(sx, r1) * fd;
  return normalize(abs(det) * surf_norm - sign(det) * (dHdxy.x * r1 + dHdxy.y * r2)); }
float rkH, rkVein;
`;
function enhanceRock(mat, look, name) {
  const veinCol = new THREE.Color(look.vein);
  mat.onBeforeCompile = sh => {
    const q = quality.level;
    if (q === 0) return;
    sh.uniforms.uVein = { value: veinCol };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRockP;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vRockP = transformed * ${look.freq.toFixed(2)};
        #ifdef USE_INSTANCING
          vRockP += instanceMatrix[3].xyz * 0.0137;
        #endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uVein;' + ROCK_NOISE)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 p = vRockP;
          float n = rkNoise(p) * 0.5 + rkNoise(p * 2.03 + 7.1) * 0.3 + rkNoise(p * 4.1 + 3.3) * 0.2;
          ${q >= 2 ? 'n = n * 0.85 + rkNoise(p * 8.3 + 1.7) * 0.15;' : ''}
          rkH = n;
          float r = 1.0 - abs(rkNoise(p * 1.3 + 11.0) * 2.0 - 1.0);           // ridged: thin branching veins
          float wv = ${look.width.toFixed(3)} * (0.5 + rkNoise(p * 0.7 + 4.0));
          rkVein = smoothstep(1.0 - wv, 1.0 - wv * 0.35, r);
          diffuseColor.rgb *= mix(1.0 - ${look.mot.toFixed(2)}, 1.0 + ${look.mot.toFixed(2)} * 0.6, smoothstep(0.25, 0.75, n));
          diffuseColor.rgb *= 0.75 + 0.25 * smoothstep(0.2, 0.45, n);         // dark crevices
          diffuseColor.rgb = mix(diffuseColor.rgb, uVein * 0.8, rkVein * 0.6);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor * (0.75 + 0.5 * rkH) - rkVein * 0.25, 0.05, 1.0);`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        ${q >= 2 ? `{
          float fade = 1.0 - smoothstep(250.0, 700.0, length(vViewPosition));
          vec2 dh = vec2(dFdx(rkH), dFdy(rkH)) * 2.2 * fade;
          normal = rkPerturb(-vViewPosition, normal, dh, faceDirection);
        }` : ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance *= ${look.emi.toFixed(2)} * (0.7 + 0.6 * rkH);
        totalEmissiveRadiance += uVein * rkVein * ${look.glow.toFixed(2)};`);
  };
  mat.customProgramCacheKey = () => `rock-${name}-${Math.min(quality.level, 2)}`;
}
for (const k in MAT) enhanceRock(MAT[k], ROCK_LOOK[k], k);
quality.onChange(() => { for (const k in MAT) MAT[k].needsUpdate = true; });
// [perf] Streaming field. Item generation is unchanged and deterministic (save ids `cx,cy,cz:i`).
// Rendering uses one InstancedMesh per ore type for the whole field; visible chunks (frustum
// test per chunk, done in scene.onBeforeRender) are packed into it, so the field costs at most
// five draw calls. Missing chunks are generated within a per-frame time budget, nearest first,
// with prefetch ahead of the ship's motion. Raycast has a sphere broad-phase and collide uses
// a spatial hash.
const GRID = 256, GRID_PAD = 12, GEN_BUDGET_MS = 1.5;
const gkey = (x, y, z) => (x & 1023) | ((y & 1023) << 10) | ((z & 1023) << 20);
const _frustum = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sph = new THREE.Sphere(), _hit = new THREE.Vector3();
const _probe = new THREE.Mesh(), _hits = [], _cands = [], _geoR = {};
const geoR = t => _geoR[t] ??= (GEO[t].boundingSphere || (GEO[t].computeBoundingSphere(), GEO[t].boundingSphere)).center.length() + GEO[t].boundingSphere.radius;

export class AsteroidField {
  constructor(scene, depleted, clearZones) {
    this.scene = scene; this.depleted = depleted; this.clear = clearZones;
    this.chunks = new Map(); this.last = '';
    this._m = new THREE.Matrix4(); this._s = new THREE.Vector3(); this._v = new THREE.Vector3();
    this.inst = {}; this.dirty = true; this.cx = this.cy = this.cz = 0;
    this.queue = []; this.grid = new Map();
    this.prev = new THREE.Vector3(); this.prevT = 0; this.vel = new THREE.Vector3();
    this._prevHook = scene.onBeforeRender;
    this._hook = (r, sc, cam, rt) => { this._prevHook.call(sc, r, sc, cam, rt); this.cull(cam); };
    scene.onBeforeRender = this._hook;
  }
  dispose() {
    if (this.scene.onBeforeRender === this._hook) this.scene.onBeforeRender = this._prevHook;
    for (const t in this.inst) { this.scene.remove(this.inst[t].mesh); this.inst[t].mesh.dispose(); }
    this.inst = {}; this.chunks.clear(); this.grid.clear();
  }
  density(c) {
    const r = Math.hypot(c.x, c.z);
    const belt = Math.exp(-(((r - 2600) / 1000) ** 2)) * Math.exp(-((c.y / 700) ** 2));
    const n = fbm3(c.x / 3000, c.y / 3000, c.z / 3000, 3, 17);
    const near = Math.exp(-((c.distanceTo(STARTER_FIELD) / 900) ** 2));
    return Math.min(1, 0.06 + belt * 0.85 + Math.max(0, n - 0.5) * 1.6 + near * 0.7 + kessaRing(c, 800) * 0.9); // [world] Kessa's rings
  }
  // [world] Type weights. Iridium only appears in the deep belt, 3.5 km and more from Haven Ring;
  // Kessa's rings are mostly gas-bearing ice. Exactly one rng() call, so rock ids stay stable.
  pickType(rng, c) {
    const far = Math.min(1, c.length() / 5000);
    const iceBias = Math.exp(-c.distanceTo(ICE_WORLD) / 2500) * 60 + kessaRing(c) * 400;
    const deep = Math.max(0, Math.min(1, (c.distanceTo(HAVEN) - 3500) / 3000));
    const w = { iron: 40, copper: 24, ice: 14 + iceBias, titanium: 8 + far * 10, crystal: 3 + far * 6, iridium: deep * deep * 9 };
    let t = rng() * Object.values(w).reduce((a, b) => a + b, 0);
    for (const k in w) { t -= w[k]; if (t <= 0) return k; }
    return 'iron';
  }
  gen(cx, cy, cz) {
    const key = `${cx},${cy},${cz}`;
    const rng = mulberry32(hash3(cx, cy, cz));
    const center = new THREE.Vector3((cx + 0.5) * SIZE, (cy + 0.5) * SIZE, (cz + 0.5) * SIZE);
    const d = this.density(center);
    const count = Math.round(d * d * 90 + d * 10);
    const byType = {};
    for (let i = 0; i < count; i++) {
      const pos = new THREE.Vector3((rng() - 0.5) * SIZE, (rng() - 0.5) * SIZE, (rng() - 0.5) * SIZE).add(center);
      flattenRing(pos); // [world]
      const type = this.pickType(rng, pos);
      let s = 5 + Math.pow(rng(), 2.6) * 55;
      if (rng() < 0.02) s = 90 + rng() * 60;
      const stretch = new THREE.Vector3(0.75 + rng() * 0.5, 0.65 + rng() * 0.45, 0.75 + rng() * 0.5);
      const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rng() * 6.3, rng() * 6.3, rng() * 6.3));
      const shade = 0.75 + rng() * 0.45;
      const id = `${key}:${i}`;
      if (this.depleted.has(id)) continue;
      if (this.clear.some(z => pos.distanceTo(z.pos) < z.r + s)) continue;
      const units = Math.max(2, Math.round(s * (type === 'crystal' || type === 'iridium' ? 0.22 : 0.35)));
      const it = { id, type, pos, s, stretch, quat, shade, units, taken: 0, maxHp: units * HP_PER_UNIT, dead: false,
        r: s * 1.15 * Math.max(stretch.x, stretch.y, stretch.z) };
      it.hp = it.maxHp;
      (byType[type] ||= []).push(it);
    }
    const ch = { key, cx, cy, cz, center, meshes: [], items: Object.values(byType).flat(), byType: {}, sphere: new THREE.Sphere(center.clone(), 0), vis: false, active: false };
    for (const type in byType) {
      const items = byType[type];
      const bt = { ch, items, n: items.length, mat: new Float32Array(items.length * 16), col: new Float32Array(items.length * 3), base: -1 };
      ch.byType[type] = bt;
      items.forEach((it, idx) => {
        it.bt = bt; it.inst = idx;
        this.setMatrix(it);
        bt.col[idx * 3] = bt.col[idx * 3 + 1] = bt.col[idx * 3 + 2] = it.shade;
      });
    }
    for (const it of ch.items) ch.sphere.radius = Math.max(ch.sphere.radius, it.pos.distanceTo(center) + Math.max(it.r, geoR(it.type) * it.s * Math.max(it.stretch.x, it.stretch.y, it.stretch.z)));
    this.gridAdd(ch);
    return ch;
  }
  setMatrix(it) {
    const k = it.dead ? 0 : it.s * (0.35 + 0.65 * it.hp / it.maxHp);
    this._s.copy(it.stretch).multiplyScalar(k);
    this._m.compose(it.pos, it.quat, this._s);
    const bt = it.bt;
    this._m.toArray(bt.mat, it.inst * 16);
    if (bt.base >= 0) {
      const m = this.inst[it.type].mesh, o = (bt.base + it.inst) * 16;
      this._m.toArray(m.instanceMatrix.array, o);
      m.instanceMatrix.addUpdateRange(o, 16); m.instanceMatrix.needsUpdate = true;
    }
  }
  // ---- spatial hash for collide ----
  gridAdd(ch) {
    for (const it of ch.items) {
      const R = it.r * 0.9 + GRID_PAD, p = it.pos;
      const x0 = Math.floor((p.x - R) / GRID), x1 = Math.floor((p.x + R) / GRID), y0 = Math.floor((p.y - R) / GRID), y1 = Math.floor((p.y + R) / GRID);
      const z0 = Math.floor((p.z - R) / GRID), z1 = Math.floor((p.z + R) / GRID);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
        const k = gkey(x, y, z); let c = this.grid.get(k);
        if (!c) this.grid.set(k, c = []);
        c.push(it);
      }
    }
  }
  gridRemove(ch) {
    const gone = new Set(ch.items);
    for (const it of ch.items) {
      const R = it.r * 0.9 + GRID_PAD, p = it.pos;
      for (let x = Math.floor((p.x - R) / GRID); x <= Math.floor((p.x + R) / GRID); x++)
        for (let y = Math.floor((p.y - R) / GRID); y <= Math.floor((p.y + R) / GRID); y++)
          for (let z = Math.floor((p.z - R) / GRID); z <= Math.floor((p.z + R) / GRID); z++) {
            const k = gkey(x, y, z), c = this.grid.get(k);
            if (!c) continue;
            let j = 0;
            for (let i = 0; i < c.length; i++) if (!gone.has(c[i])) c[j++] = c[i];
            c.length = j;
            if (!j) this.grid.delete(k);
          }
    }
  }
  // ---- streaming ----
  update(pos) {
    const now = performance.now();
    if (this.prevT) {
      const dt = (now - this.prevT) / 1000;
      if (dt > 0.001) this.vel.subVectors(pos, this.prev).divideScalar(dt).clampLength(0, 2500);
    }
    this.prev.copy(pos); this.prevT = now;
    const cx = Math.floor(pos.x / SIZE), cy = Math.floor(pos.y / SIZE), cz = Math.floor(pos.z / SIZE);
    const k = `${cx},${cy},${cz}`;
    const first = this.chunks.size === 0;
    if (k !== this.last) {
      this.last = k; this.cx = cx; this.cy = cy; this.cz = cz;
      for (const ch of this.chunks.values()) {
        const a = Math.abs(ch.cx - cx) <= 1 && Math.abs(ch.cy - cy) <= 1 && Math.abs(ch.cz - cz) <= 1;
        if (a !== ch.active) { ch.active = a; this.dirty = true; }
        // keep a margin of one chunk so turning back does not regenerate
        if (Math.max(Math.abs(ch.cx - cx), Math.abs(ch.cy - cy), Math.abs(ch.cz - cz)) > 2) this.unload(ch);
      }
      this.plan = true;
    }
    // prefetch the neighbourhood we will be in ~2 s from now
    const ax = Math.floor((pos.x + this.vel.x * 2) / SIZE), ay = Math.floor((pos.y + this.vel.y * 2) / SIZE), az = Math.floor((pos.z + this.vel.z * 2) / SIZE);
    const ak = ax * 73856093 ^ ay * 19349663 ^ az * 83492791;
    if (ak !== this.ahead) { this.ahead = ak; this.ax = ax; this.ay = ay; this.az = az; this.plan = true; }
    if (this.plan) this.replan(pos);
    if (first) { while (this.queue.length) this.genNext(); return; }
    // the ship's own chunk is always generated at once; the rest share a time budget
    if (!this.chunks.has(k)) this.genAt(cx, cy, cz);
    const t0 = performance.now();
    while (this.queue.length && performance.now() - t0 < GEN_BUDGET_MS) this.genNext();
  }
  replan(pos) {
    this.plan = false;
    const q = [];
    const add = (x, y, z, pri) => {
      const key = `${x},${y},${z}`;
      if (this.chunks.has(key)) return;
      const dx = (x + 0.5) * SIZE - pos.x, dy = (y + 0.5) * SIZE - pos.y, dz = (z + 0.5) * SIZE - pos.z;
      q.push({ x, y, z, key, d: pri + Math.hypot(dx, dy, dz) });
    };
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) add(this.cx + x, this.cy + y, this.cz + z, 0);
    if (this.ax !== this.cx || this.ay !== this.cy || this.az !== this.cz)
      for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
        const X = this.ax + x, Y = this.ay + y, Z = this.az + z;
        if (Math.max(Math.abs(X - this.cx), Math.abs(Y - this.cy), Math.abs(Z - this.cz)) <= 2) add(X, Y, Z, 1e6);
      }
    const seen = new Set();
    this.queue = q.filter(e => !seen.has(e.key) && seen.add(e.key)).sort((a, b) => b.d - a.d); // pop() takes the nearest
  }
  genNext() {
    const e = this.queue.pop();
    if (!this.chunks.has(e.key)) this.genAt(e.x, e.y, e.z);
  }
  genAt(x, y, z) {
    const ch = this.gen(x, y, z);
    ch.active = Math.abs(x - this.cx) <= 1 && Math.abs(y - this.cy) <= 1 && Math.abs(z - this.cz) <= 1;
    this.chunks.set(ch.key, ch);
    if (ch.active) this.dirty = true;
    return ch;
  }
  unload(ch) {
    this.gridRemove(ch);
    this.chunks.delete(ch.key);
    if (ch.vis) this.dirty = true;
  }
  // ---- rendering ----
  cull(camera) {
    _frustum.setFromProjectionMatrix(_pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const ch of this.chunks.values()) {
      const v = ch.active && ch.items.length > 0 && _frustum.intersectsSphere(ch.sphere);
      if (v !== ch.vis) { ch.vis = v; this.dirty = true; }
    }
    if (this.dirty) this.layout();
  }
  mesh(type, need) {
    let e = this.inst[type];
    if (e && e.cap >= need) return e.mesh;
    let cap = e ? e.cap : 256;
    while (cap < need) cap *= 2;
    if (e) { this.scene.remove(e.mesh); e.mesh.dispose(); }
    const m = new THREE.InstancedMesh(GEO[type], MAT[type], cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false; m.count = 0;
    this.scene.add(m);
    this.inst[type] = { mesh: m, cap };
    return m;
  }
  layout() {
    this.dirty = false;
    const counts = {};
    for (const ch of this.chunks.values()) for (const t in ch.byType) {
      const bt = ch.byType[t];
      bt.base = -1;
      if (ch.vis) counts[t] = (counts[t] || 0) + bt.n;
    }
    for (const t in counts) this.mesh(t, counts[t]);
    for (const t in this.inst) {
      const m = this.inst[t].mesh, ma = m.instanceMatrix.array, ca = m.instanceColor.array;
      let n = 0;
      for (const ch of this.chunks.values()) {
        const bt = ch.vis && ch.byType[t];
        if (!bt) continue;
        bt.base = n; ma.set(bt.mat, n * 16); ca.set(bt.col, n * 3); n += bt.n;
      }
      m.count = n; m.visible = n > 0;
      m.instanceMatrix.clearUpdateRanges(); m.instanceColor.clearUpdateRanges();
      if (n) {
        m.instanceMatrix.addUpdateRange(0, n * 16); m.instanceMatrix.needsUpdate = true;
        m.instanceColor.addUpdateRange(0, n * 3); m.instanceColor.needsUpdate = true;
      }
    }
  }
  // ---- queries ----
  raycast(rc, from, range) {
    const ray = rc.ray, far = rc.far;
    _cands.length = 0;
    for (const ch of this.chunks.values()) {
      if (!ch.active || ch.center.distanceTo(from) > range + SIZE) continue;
      if (!ray.intersectsSphere(ch.sphere)) continue;
      for (const it of ch.items) {
        if (it.dead) continue;
        // bounds the instance exactly as rendered: geometry radius x current scale
        _sph.center.copy(it.pos); _sph.radius = geoR(it.type) * it.s * (0.35 + 0.65 * it.hp / it.maxHp) * Math.max(it.stretch.x, it.stretch.y, it.stretch.z);
        if (!ray.intersectSphere(_sph, _hit)) continue;
        const d = ray.origin.distanceTo(it.pos) <= _sph.radius ? 0 : _hit.distanceTo(ray.origin);
        if (d > far) continue;
        it._rd = d; _cands.push(it);
      }
    }
    if (!_cands.length) return null;
    _cands.sort((a, b) => a._rd - b._rd);
    let best = null;
    for (const it of _cands) {
      if (best && it._rd > best.distance) break;
      _probe.geometry = GEO[it.type]; _probe.material = MAT[it.type];
      _probe.matrixWorld.fromArray(it.bt.mat, it.inst * 16);
      _hits.length = 0;
      _probe.raycast(rc, _hits);
      for (const h of _hits) if (!best || h.distance < best.distance) best = { distance: h.distance, point: h.point, face: h.face, uv: h.uv, item: it };
    }
    _cands.length = 0;
    return best;
  }
  // Damage an asteroid; returns how many ore units came loose.
  mine(it, dmg) {
    it.hp = Math.max(0, it.hp - dmg);
    const should = Math.min(it.units, Math.floor((it.maxHp - it.hp) / HP_PER_UNIT));
    const n = should - it.taken;
    it.taken = should;
    if (it.hp <= 0) { it.dead = true; this.depleted.add(it.id); }
    this.setMatrix(it);
    return n;
  }
  collide(pos, r, vel) {
    let hit = false;
    if (r <= GRID_PAD) {
      const list = this.grid.get(gkey(Math.floor(pos.x / GRID), Math.floor(pos.y / GRID), Math.floor(pos.z / GRID)));
      if (list) for (let i = 0; i < list.length; i++) hit = this.push(list[i], pos, r, vel) || hit;
      return hit;
    }
    for (const ch of this.chunks.values()) {
      if (!ch.active || ch.center.distanceTo(pos) > SIZE * 1.3) continue;
      for (const it of ch.items) hit = this.push(it, pos, r, vel) || hit;
    }
    return hit;
  }
  push(it, pos, r, vel) {
    if (it.dead || !it.bt.ch.active) return false;
    const v = this._v.subVectors(pos, it.pos);
    const min = it.r * (0.4 + 0.5 * it.hp / it.maxHp) + r;
    const d = v.length();
    if (d < min && d > 0.001) {
      v.divideScalar(d);
      pos.addScaledVector(v, min - d);
      const vn = vel.dot(v);
      if (vn < 0) vel.addScaledVector(v, -vn * 1.6);
      return true;
    }
    return false;
  }
}
