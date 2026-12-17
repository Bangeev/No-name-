import * as THREE from 'three';
import { panelTexture, solarTexture, repeat } from './textures.js';
import { fieldBlockMaterial } from './systems/forcefields.js'; // [shields]

export const CELL = 4;
const PANEL = panelTexture(21);
export const BLOCKS = [
  { id: 'hull', name: 'Hull', cost: { iron: 2 }, color: '#c7ccd3' },
  { id: 'armor', name: 'Armor', cost: { iron: 1, titanium: 1 }, color: '#4a5363' },
  { id: 'glass', name: 'Glass', cost: { ice: 2 }, color: '#9fe3ff' },
  { id: 'lamp', name: 'Lamp', cost: { copper: 1, crystal: 1 }, color: '#ffd59a' },
  { id: 'solar', name: 'Solar', cost: { copper: 2, iron: 1 }, color: '#2a4a9a' },
  { id: 'neon', name: 'Neon', cost: { crystal: 1, ice: 1 }, color: '#5ff4ff' },
  { id: 'field', name: 'Force field', cost: { crystal: 1, ice: 2 }, color: '#58d8ff' }, // [shields] translucent, ships pass through
];
const MATS = {
  hull: new THREE.MeshStandardMaterial({ color: '#c7ccd3', map: repeat(PANEL, 0.25, 0.25), metalness: 0.5, roughness: 0.5 }),
  armor: new THREE.MeshStandardMaterial({ color: '#4a5363', map: repeat(PANEL, 0.25, 0.25), metalness: 0.85, roughness: 0.35 }),
  glass: new THREE.MeshStandardMaterial({ color: '#9fe3ff', transparent: true, opacity: 0.3, metalness: 0.1, roughness: 0.05, emissive: '#1b6b8f', emissiveIntensity: 0.7, depthWrite: false }),
  lamp: new THREE.MeshStandardMaterial({ color: '#fff1d6', emissive: '#ffc77a', emissiveIntensity: 3.2 }),
  solar: new THREE.MeshStandardMaterial({ map: solarTexture(), metalness: 0.7, roughness: 0.25, emissive: '#0a1a50', emissiveIntensity: 0.5 }),
  neon: new THREE.MeshStandardMaterial({ color: '#7ff7ff', emissive: '#22e8ff', emissiveIntensity: 3.6 }),
  field: fieldBlockMaterial(), // [shields] one instanced draw call for every field block
  core: new THREE.MeshStandardMaterial({ color: '#ffffff', map: repeat(PANEL, 0.25, 0.25), emissive: '#ff4d6a', emissiveIntensity: 2.2, metalness: 0.4, roughness: 0.4 }),
};

export class BuildSystem {
  constructor(scene) {
    this.blocks = new Map();
    this.meshes = {};
    const geo = new THREE.BoxGeometry(CELL, CELL, CELL);
    for (const id in MATS) {
      const m = new THREE.InstancedMesh(geo, MATS[id], 6000);
      m.count = 0; m.userData.keys = []; // [perf] frustum culled: rebuild() clears the bounds so they are recomputed
      scene.add(m); this.meshes[id] = m;
    }
    this.ghost = new THREE.Group();
    this.ghostMat = new THREE.MeshBasicMaterial({ color: '#5fff9f', transparent: true, opacity: 0.22, depthWrite: false });
    this.ghost.add(new THREE.Mesh(new THREE.BoxGeometry(CELL * 1.02, CELL * 1.02, CELL * 1.02), this.ghostMat));
    this.edgeMat = new THREE.LineBasicMaterial({ color: '#5fff9f' });
    this.ghost.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(CELL * 1.03, CELL * 1.03, CELL * 1.03)), this.edgeMat));
    this.ghost.visible = false;
    scene.add(this.ghost);
    this._m = new THREE.Matrix4();
  }
  key(x, y, z) { return `${x},${y},${z}`; }
  has(x, y, z) { return this.blocks.has(this.key(x, y, z)); }
  set(x, y, z, id) { this.blocks.set(this.key(x, y, z), { x, y, z, id }); this.dirty = true; this.version = (this.version || 0) + 1; } // [shields] version
  remove(k) { const b = this.blocks.get(k); this.blocks.delete(k); this.dirty = true; this.version = (this.version || 0) + 1; return b; }
  rebuild() {
    if (!this.dirty) return;
    this.dirty = false;
    for (const id in this.meshes) { this.meshes[id].count = 0; this.meshes[id].userData.keys.length = 0; }
    for (const [k, b] of this.blocks) {
      const m = this.meshes[b.id];
      if (!m || m.count >= 6000) continue;
      this._m.makeTranslation(b.x * CELL, b.y * CELL, b.z * CELL);
      m.setMatrixAt(m.count, this._m);
      m.userData.keys[m.count] = k;
      m.count++;
    }
    for (const id in this.meshes) {
      const m = this.meshes[id];
      m.instanceMatrix.needsUpdate = true;
      m.boundingSphere = null; m.boundingBox = null;
      m.visible = m.count > 0; // [perf] skip empty block types (no draw call)
    }
  }
  raycast(rc, maxDist) {
    let best = null;
    for (const id in this.meshes) {
      const m = this.meshes[id];
      if (!m.count) continue;
      for (const h of rc.intersectObject(m, false)) {
        if (h.distance > maxDist) break;
        if (!best || h.distance < best.distance) best = { ...h, key: m.userData.keys[h.instanceId] };
        break;
      }
    }
    return best;
  }
  showGhost(cell, ok) {
    this.ghost.visible = !!cell;
    if (!cell) return;
    this.ghost.position.set(cell[0] * CELL, cell[1] * CELL, cell[2] * CELL);
    const c = ok ? '#5fff9f' : '#ff5d73';
    this.ghostMat.color.set(c); this.edgeMat.color.set(c);
  }
  serialize() { return [...this.blocks.values()].map(b => [b.x, b.y, b.z, b.id]); }
  load(arr) { this.blocks.clear(); for (const [x, y, z, id] of arr) this.set(x, y, z, id); }
}

// A small starter outpost around the core block.
export function starterOutpost(ox, oy, oz) {
  const out = [];
  for (let x = -3; x <= 3; x++) for (let z = -3; z <= 3; z++) {
    const rim = Math.abs(x) === 3 || Math.abs(z) === 3;
    out.push([ox + x, oy, oz + z, rim ? 'armor' : 'hull']);
  }
  out.push([ox, oy + 1, oz, 'core']);
  for (const [x, z] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) out.push([ox + x, oy + 1, oz + z, 'lamp']);
  for (let y = 1; y <= 4; y++) out.push([ox + 2, oy + y, oz - 2, y === 4 ? 'neon' : 'hull']);
  for (let x = -6; x <= -4; x++) out.push([ox + x, oy, oz, 'solar']);
  for (let x = 4; x <= 6; x++) out.push([ox + x, oy, oz, 'solar']);
  return out;
}
