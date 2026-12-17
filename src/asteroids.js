import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, hash3, fbm3 } from './noise.js';

export const ORES = {
  iron: { name: 'Iron', value: 4, color: '#b8ada1' },
  copper: { name: 'Copper', value: 7, color: '#ef8a4c' },
  ice: { name: 'Ice', value: 5, color: '#9fdcff' },
  titanium: { name: 'Titanium', value: 12, color: '#9db4d6' },
  crystal: { name: 'Crystal', value: 28, color: '#ff5fe0' },
};
export const ORE_IDS = Object.keys(ORES);
const SIZE = 1100;
const HP_PER_UNIT = 8;
const ICE_WORLD = new THREE.Vector3(-6000, -800, 3200);
const STARTER_FIELD = new THREE.Vector3(650, -40, -650);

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
  titanium: rockGeo(4, 0.55), crystal: crystalGeo(),
};
const MAT = {
  iron: new THREE.MeshStandardMaterial({ color: '#7d7268', roughness: 0.95, metalness: 0.1, flatShading: true }),
  copper: new THREE.MeshStandardMaterial({ color: '#a8643b', roughness: 0.55, metalness: 0.65, flatShading: true, emissive: '#3a1404', emissiveIntensity: 0.4 }),
  ice: new THREE.MeshStandardMaterial({ color: '#cdeeff', roughness: 0.15, metalness: 0.0, flatShading: true, emissive: '#2c7fb0', emissiveIntensity: 0.45 }),
  titanium: new THREE.MeshStandardMaterial({ color: '#56677d', roughness: 0.3, metalness: 0.9, flatShading: true }),
  crystal: new THREE.MeshStandardMaterial({ color: '#ff7ae6', roughness: 0.2, metalness: 0.2, flatShading: true, emissive: '#d42cc8', emissiveIntensity: 2.4 }),
};

export class AsteroidField {
  constructor(scene, depleted, clearZones) {
    this.scene = scene; this.depleted = depleted; this.clear = clearZones;
    this.chunks = new Map(); this.last = '';
    this._m = new THREE.Matrix4(); this._s = new THREE.Vector3(); this._v = new THREE.Vector3();
  }
  density(c) {
    const r = Math.hypot(c.x, c.z);
    const belt = Math.exp(-(((r - 2600) / 1000) ** 2)) * Math.exp(-((c.y / 700) ** 2));
    const n = fbm3(c.x / 3000, c.y / 3000, c.z / 3000, 3, 17);
    const near = Math.exp(-((c.distanceTo(STARTER_FIELD) / 900) ** 2));
    return Math.min(1, 0.06 + belt * 0.85 + Math.max(0, n - 0.5) * 1.6 + near * 0.7);
  }
  pickType(rng, c) {
    const far = Math.min(1, c.length() / 5000);
    const iceBias = Math.exp(-c.distanceTo(ICE_WORLD) / 2500) * 60;
    const w = { iron: 40, copper: 24, ice: 14 + iceBias, titanium: 8 + far * 10, crystal: 3 + far * 6 };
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
      const type = this.pickType(rng, pos);
      let s = 5 + Math.pow(rng(), 2.6) * 55;
      if (rng() < 0.02) s = 90 + rng() * 60;
      const stretch = new THREE.Vector3(0.75 + rng() * 0.5, 0.65 + rng() * 0.45, 0.75 + rng() * 0.5);
      const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rng() * 6.3, rng() * 6.3, rng() * 6.3));
      const shade = 0.75 + rng() * 0.45;
      const id = `${key}:${i}`;
      if (this.depleted.has(id)) continue;
      if (this.clear.some(z => pos.distanceTo(z.pos) < z.r + s)) continue;
      const units = Math.max(2, Math.round(s * (type === 'crystal' ? 0.22 : 0.35)));
      const it = { id, type, pos, s, stretch, quat, shade, units, taken: 0, maxHp: units * HP_PER_UNIT, dead: false,
        r: s * 1.15 * Math.max(stretch.x, stretch.y, stretch.z) };
      it.hp = it.maxHp;
      (byType[type] ||= []).push(it);
    }
    const meshes = [];
    const col = new THREE.Color();
    for (const type in byType) {
      const items = byType[type];
      const mesh = new THREE.InstancedMesh(GEO[type], MAT[type], items.length);
      items.forEach((it, idx) => {
        it.mesh = mesh; it.inst = idx;
        this.setMatrix(it);
        mesh.setColorAt(idx, col.setScalar(it.shade));
      });
      mesh.userData.items = items;
      mesh.computeBoundingSphere();
      this.scene.add(mesh);
      meshes.push(mesh);
    }
    return { key, center, meshes, items: Object.values(byType).flat() };
  }
  setMatrix(it) {
    const k = it.dead ? 0 : it.s * (0.35 + 0.65 * it.hp / it.maxHp);
    this._s.copy(it.stretch).multiplyScalar(k);
    this._m.compose(it.pos, it.quat, this._s);
    it.mesh.setMatrixAt(it.inst, this._m);
    it.mesh.instanceMatrix.needsUpdate = true;
  }
  update(pos) {
    const cx = Math.floor(pos.x / SIZE), cy = Math.floor(pos.y / SIZE), cz = Math.floor(pos.z / SIZE);
    const k = `${cx},${cy},${cz}`;
    if (k === this.last) return;
    this.last = k;
    const want = new Set();
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      const key = `${cx + x},${cy + y},${cz + z}`;
      want.add(key);
      if (!this.chunks.has(key)) this.chunks.set(key, this.gen(cx + x, cy + y, cz + z));
    }
    for (const [key, ch] of this.chunks) {
      if (want.has(key)) continue;
      ch.meshes.forEach(m => { this.scene.remove(m); m.dispose(); });
      this.chunks.delete(key);
    }
  }
  raycast(rc, from, range) {
    let best = null;
    for (const ch of this.chunks.values()) {
      if (ch.center.distanceTo(from) > range + SIZE) continue;
      for (const m of ch.meshes) {
        for (const h of rc.intersectObject(m, false)) {
          const it = m.userData.items[h.instanceId];
          if (!it || it.dead) continue;
          if (!best || h.distance < best.distance) best = { ...h, item: it };
          break;
        }
      }
    }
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
    for (const ch of this.chunks.values()) {
      if (ch.center.distanceTo(pos) > SIZE * 1.3) continue;
      for (const it of ch.items) {
        if (it.dead) continue;
        const v = this._v.subVectors(pos, it.pos);
        const min = it.r * (0.4 + 0.5 * it.hp / it.maxHp) + r;
        const d = v.length();
        if (d < min && d > 0.001) {
          v.divideScalar(d);
          pos.addScaledVector(v, min - d);
          const vn = vel.dot(v);
          if (vn < 0) vel.addScaledVector(v, -vn * 1.6);
          hit = true;
        }
      }
    }
    return hit;
  }
}
