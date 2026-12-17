// Derelict wrecks: procedurally assembled hulks (spine sections, a broken bow, engine clusters,
// exposed ribs, girders and a debris cloud) merged into three draw calls per wreck, plus instanced
// cargo containers that pilots salvage. Hulks tumble slowly with the wall clock so every player sees
// the same pose.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../noise.js';
import { panelTexture } from '../textures.js';
import { boxUV } from '../parts/materials.js';
import { WRECKS } from './poi.js';

const PANEL = panelTexture(23);
const hullMat = new THREE.MeshStandardMaterial({ color: '#8a9099', map: PANEL, vertexColors: true, metalness: 0.55, roughness: 0.62 });
const darkMat = new THREE.MeshStandardMaterial({ color: '#25292f', metalness: 0.75, roughness: 0.5 });
const emberMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff8a3a').multiplyScalar(3) });
const crateMat = new THREE.MeshStandardMaterial({ color: '#9aa0a8', metalness: 0.6, roughness: 0.45 });
const crateGlow = new THREE.MeshBasicMaterial({ color: '#ffffff' });
export const CRATE_ON = new THREE.Color('#ffb347').multiplyScalar(3.2);
export const CRATE_CORE = new THREE.Color('#5fd8ff').multiplyScalar(3.6);
export const CRATE_OFF = new THREE.Color('#1a1c20');

// ---------- container geometry (shared) ----------
export const crateGeo = (() => {
  const parts = [new THREE.BoxGeometry(4, 3, 6.5)];
  for (const z of [-2.6, 0, 2.6]) parts.push(new THREE.BoxGeometry(4.3, 3.3, 0.45).translate(0, 0, z));
  return mergeGeometries(parts.map(g => g.toNonIndexed()));
})();
export const crateGlowGeo = (() => {
  const parts = [];
  for (const s of [1, -1]) parts.push(new THREE.BoxGeometry(0.25, 0.4, 5.2).translate(s * 2.18, 0.9, 0));
  parts.push(new THREE.BoxGeometry(2.6, 0.25, 0.3).translate(0, 1.7, -3.26));
  return mergeGeometries(parts.map(g => g.toNonIndexed()));
})();

// ---------- hulk assembly ----------
function shaded(geo, k) {
  const n = geo.attributes.position.count, c = new Float32Array(n * 3).fill(k);
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}
function place(geo, x, y, z, rx = 0, ry = 0, rz = 0) {
  return geo.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
}
function buildHulk(w) {
  const r = mulberry32(w.seed);
  const L = w.length, k = L / 110;
  const hull = [], dark = [], ember = [], spheres = [];
  const sh = () => 0.35 + r() * 0.65; // scorch shade per piece
  const nSeg = 3 + Math.floor(r() * 3), segL = L / nSeg;
  const breakAt = 1 + Math.floor(r() * (nSeg - 1));
  let z = -L / 2;
  let rad = (7 + r() * 6) * k;
  for (let s = 0; s < nSeg; s++) {
    const zc = z + segL / 2;
    const broken = s === breakAt;
    const len = broken ? segL * 0.45 : segL * (0.92 + r() * 0.08);
    const cyl = r() < 0.5;
    const g = cyl ? new THREE.CylinderGeometry(rad, rad * (0.9 + r() * 0.2), len, 8, 1).rotateX(Math.PI / 2)
      : new THREE.BoxGeometry(rad * 2, rad * (1.2 + r() * 0.6), len);
    hull.push(shaded(place(g, 0, 0, zc - (broken ? segL * 0.25 : 0)), sh()));
    spheres.push({ p: new THREE.Vector3(0, 0, zc), r: rad * 1.15 });
    if (broken) {
      // torn edge: a ring of bent plates around the break
      for (let i = 0; i < 9; i++) {
        const a = i / 9 * Math.PI * 2 + r() * 0.3;
        const p = new THREE.BoxGeometry(rad * 0.7, 0.6 * k, rad * (0.6 + r()));
        hull.push(shaded(place(p, Math.cos(a) * rad, Math.sin(a) * rad, zc + segL * 0.05 + r() * segL * 0.25, r() - 0.5, r() - 0.5, a), sh() * 0.6));
      }
      // exposed girders spanning the gap
      for (let i = 0; i < 3; i++) {
        const a = r() * Math.PI * 2;
        dark.push(place(new THREE.BoxGeometry(1.2 * k, 1.2 * k, segL * (0.5 + r() * 0.4)), Math.cos(a) * rad * 0.6, Math.sin(a) * rad * 0.6, zc + segL * 0.1, (r() - 0.5) * 0.4, (r() - 0.5) * 0.4, 0));
      }
    }
    // ribs and greebles
    if (r() < 0.6) dark.push(place(new THREE.TorusGeometry(rad * 1.12, 0.9 * k, 5, 18, Math.PI * (0.8 + r() * 1.1)), 0, 0, zc + (r() - 0.5) * len * 0.6, 0, 0, r() * 6));
    for (let i = 0; i < 4; i++) {
      const a = r() * Math.PI * 2, bw = (2 + r() * 4) * k;
      hull.push(shaded(place(new THREE.BoxGeometry(bw, bw * 0.6, bw * (1 + r() * 2)), Math.cos(a) * rad, Math.sin(a) * rad, zc + (r() - 0.5) * len * 0.7, 0, 0, a), sh()));
    }
    z += segL;
    rad *= 0.85 + r() * 0.3;
  }
  // bow: a tapered prow, sometimes sheared off
  const bowR = (6 + r() * 5) * k;
  hull.push(shaded(place(new THREE.CylinderGeometry(bowR * 0.25, bowR, 24 * k, 6, 1).rotateX(-Math.PI / 2), 0, 0, -L / 2 - 10 * k), sh()));
  // bridge tower
  const tw = (5 + r() * 4) * k;
  hull.push(shaded(place(new THREE.BoxGeometry(tw * 1.4, tw, tw * 2), 0, tw * 1.4, -L / 2 + segL * 0.6), sh()));
  dark.push(place(new THREE.BoxGeometry(tw * 1.5, tw * 0.25, tw * 0.6), 0, tw * 1.6, -L / 2 + segL * 0.6 - tw * 0.8));
  // engine block
  const nEng = 2 + Math.floor(r() * 3), er = (3 + r() * 2.5) * k;
  for (let i = 0; i < nEng; i++) {
    const a = i / nEng * Math.PI * 2 + 0.4, ox = Math.cos(a) * er * 1.6, oy = Math.sin(a) * er * 1.6;
    hull.push(shaded(place(new THREE.CylinderGeometry(er, er * 1.1, 14 * k, 10).rotateX(Math.PI / 2), ox, oy, L / 2 + 4 * k), sh()));
    dark.push(place(new THREE.CylinderGeometry(er * 1.25, er * 0.8, 5 * k, 10, 1, true).rotateX(Math.PI / 2), ox, oy, L / 2 + 13 * k));
  }
  spheres.push({ p: new THREE.Vector3(0, 0, L / 2 + 6 * k), r: er * 3 });
  // girders and antennae sticking out at odd angles
  for (let i = 0; i < 6; i++) {
    const len = (10 + r() * 30) * k;
    const g = new THREE.BoxGeometry(0.8 * k, 0.8 * k, len).translate(0, 0, len / 2);
    dark.push(place(g, (r() - 0.5) * rad * 2, (r() - 0.5) * rad * 2, (r() - 0.5) * L * 0.8, r() * 6, r() * 6, 0));
  }
  // debris cloud
  for (let i = 0; i < 14; i++) {
    const s = (1 + r() * 4) * k;
    const d = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(rad * 1.6 + r() * L * 0.5);
    hull.push(shaded(place(new THREE.BoxGeometry(s * 2, s * 0.3, s * 1.4), d.x, d.y, d.z * 1.5, r() * 6, r() * 6, r() * 6), sh() * 0.8));
  }
  // dying lights
  for (let i = 0; i < 5; i++) {
    const zz = (r() - 0.5) * L * 0.9, a = r() * Math.PI * 2;
    ember.push(place(new THREE.SphereGeometry(0.7 * k, 6, 4), Math.cos(a) * rad * 1.02, Math.sin(a) * rad * 1.02, zz));
  }
  const merge = list => mergeGeometries(list.map(g => (g.index ? g.toNonIndexed() : g)).map(g => {
    if (!g.attributes.color) shaded(g, 1);
    return g;
  }));
  const hullGeo = boxUV(merge(hull), 1 / 14), darkGeo = merge(dark), emberGeo = merge(ember);
  for (const g of [hullGeo, darkGeo, emberGeo]) g.computeBoundingSphere();
  return { hullGeo, darkGeo, emberGeo, spheres, rad };
}

// Container slots: some strapped to the hull, the rest spilled around it.
function containerSlots(w, built) {
  const r = mulberry32(w.seed ^ 0x51ed);
  return w.containers.map((c, i) => {
    const onHull = i % 2 === 0;
    const z = (r() - 0.5) * w.length * 0.8, a = r() * Math.PI * 2;
    const d = onHull ? built.rad * 1.25 + 2 : built.rad * 2 + 8 + r() * w.length * 0.35;
    const p = new THREE.Vector3(Math.cos(a) * d, Math.sin(a) * d, z);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6, r() * 6, r() * 6));
    return { ...c, local: p, quat: q, site: w.name, pos: new THREE.Vector3(), looted: false };
  });
}

export function createWrecks(scene) {
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1.5, 1.5, 1.5), _v = new THREE.Vector3();
  const list = WRECKS.map((w, wi) => {
    const built = buildHulk(w);
    const group = new THREE.Group();
    group.position.copy(w.pos);
    group.add(new THREE.Mesh(built.hullGeo, hullMat), new THREE.Mesh(built.darkGeo, darkMat));
    const ember = new THREE.Mesh(built.emberGeo, emberMat);
    group.add(ember);
    const slots = containerSlots(w, built);
    const crates = new THREE.InstancedMesh(crateGeo, crateMat, slots.length);
    const glows = new THREE.InstancedMesh(crateGlowGeo, crateGlow, slots.length);
    slots.forEach((s, i) => {
      _m.compose(s.local, s.quat, _s);
      crates.setMatrixAt(i, _m); glows.setMatrixAt(i, _m);
      glows.setColorAt(i, s.core ? CRATE_CORE : CRATE_ON);
      s.mesh = glows; s.inst = i;
    });
    crates.computeBoundingSphere(); glows.computeBoundingSphere();
    group.add(crates, glows);
    scene.add(group);
    const r = mulberry32(w.seed ^ 0x77);
    const axis = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
    const base = new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6, r() * 6, r() * 6));
    return { def: w, idx: wi, group, ember, slots, spheres: built.spheres, axis, base, spin: 0.004 + r() * 0.006, flick: r() * 10 };
  });
  const containers = list.flatMap(w => w.slots);

  function update(camPos, t) {
    const now = Date.now() / 1000;
    for (const w of list) {
      const d = camPos.distanceTo(w.def.pos);
      w.group.visible = d < 9000;
      if (!w.group.visible) continue;
      w.group.quaternion.copy(w.base).premultiply(_q.setFromAxisAngle(w.axis, (now * w.spin) % (Math.PI * 2)));
      w.group.updateMatrixWorld();
      w.ember.visible = Math.sin(t * 7 + w.flick) + Math.sin(t * 2.3 + w.flick * 3) > -0.6;
      if (d < 2500) for (const s of w.slots) s.pos.copy(s.local).applyMatrix4(w.group.matrixWorld);
    }
  }
  function setLooted(key) {
    const s = containers.find(c => c.key === key);
    if (!s || s.looted) return null;
    s.looted = true;
    s.mesh.setColorAt(s.inst, CRATE_OFF);
    s.mesh.instanceColor.needsUpdate = true;
    return s;
  }
  // Nearest unlooted container within reach of a point.
  function nearest(pos, reach) {
    let best = null, bd = reach;
    for (const w of list) {
      if (pos.distanceTo(w.def.pos) > w.def.length * 2 + reach + 100) continue;
      for (const s of w.slots) {
        if (s.looted) continue;
        const d = s.pos.distanceTo(pos);
        if (d < bd) { bd = d; best = s; }
      }
    }
    return best;
  }
  function collide(pos, r, vel) {
    let hit = false;
    for (const w of list) {
      if (pos.distanceTo(w.def.pos) > w.def.length + 60) continue;
      for (const s of w.spheres) {
        _v.copy(s.p).applyMatrix4(w.group.matrixWorld);
        const d = pos.distanceTo(_v), min = s.r + r;
        if (d < min && d > 1e-3) {
          const n = _v.subVectors(pos, _v).divideScalar(d);
          pos.addScaledVector(n, min - d);
          const vn = vel.dot(n);
          if (vn < 0) vel.addScaledVector(n, -vn * 1.5);
          hit = true;
        }
      }
    }
    return hit;
  }
  return { list, containers, update, setLooted, nearest, collide };
}
