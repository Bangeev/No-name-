import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// [perf] Draw-call reduction for static props built from many small meshes.
// mergeStatic(root, dynamic) merges meshes that never move relative to their container into one
// mesh per material. Containers are `root` and every object in `dynamic` (spinning parts):
// their own transforms keep animating. Objects in `dynamic`, objects with userData.dynamic or
// userData.noMerge, transparent materials (sorting), multi-material and skinned/instanced meshes
// are left alone. Materials that differ only in texture repeat/offset are merged by baking the
// transform into the UVs, so the result renders the same.

const SKIP = new Set(['uuid', 'name', 'id', 'version', 'userData', 'type', 'isMaterial', '_listeners', 'needsUpdate', 'uniformsNeedUpdate']);
function texSig(t) {
  return `${t.source.uuid}|${t.wrapS}|${t.wrapT}|${t.magFilter}|${t.minFilter}|${t.anisotropy}|${t.colorSpace}|${t.flipY}|${t.channel}|${t.generateMipmaps}|${t.premultiplyAlpha}|${t.unpackAlignment}|${t.format}|${t.type}`;
}
// One UV transform shared by every texture of the material, or null when they differ / rotate.
function uvXform(mat) {
  let x = undefined;
  for (const k in mat) {
    const v = mat[k];
    if (!v || !v.isTexture) continue;
    if (v.rotation !== 0 || !v.matrixAutoUpdate || v.channel !== 0) return null;
    const s = `${v.repeat.x},${v.repeat.y},${v.offset.x},${v.offset.y}`;
    if (x === undefined) x = { s, rx: v.repeat.x, ry: v.repeat.y, ox: v.offset.x, oy: v.offset.y };
    else if (x.s !== s) return null;
  }
  return x || { s: 'none', rx: 1, ry: 1, ox: 0, oy: 0 };
}
function matKey(mat, ignore) {
  if (mat.isShaderMaterial || mat.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile ||
      mat.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey) return 'u:' + mat.uuid;
  const parts = [mat.type];
  // arrays and plain objects of primitives (defines, ranges); anything else is not comparable
  const plain = v => {
    const ok = x => x === null || typeof x !== 'object' && typeof x !== 'function' ||
      (Array.isArray(x) || Object.getPrototypeOf(x) === Object.prototype) && Object.values(x).every(ok);
    return ok(v) ? JSON.stringify(v) : null;
  };
  for (const k of Object.keys(mat).sort()) {
    if (SKIP.has(k) || k === ignore || k.startsWith('_')) continue;
    const v = mat[k];
    if (v && v.isTexture) parts.push(k + '=T' + texSig(v));
    else if (v && v.isColor) parts.push(k + '=' + v.getHexString());
    else if (v && (v.isVector2 || v.isVector3 || v.isEuler)) parts.push(k + '=' + v.toArray().join());
    else if (v === null || typeof v !== 'object' && typeof v !== 'function') parts.push(k + '=' + v);
    else { const j = typeof v === 'object' && plain(v); if (j == null) return 'u:' + mat.uuid; parts.push(k + '=' + j); } // unknown object: do not merge
  }
  return parts.join(';');
}
function geoSig(g) {
  const a = Object.keys(g.attributes).sort().map(k => `${k}:${g.attributes[k].itemSize}:${g.attributes[k].normalized}`).join();
  return a + '|m' + Object.keys(g.morphAttributes).length;
}
function flipWinding(g) {
  const idx = g.index.array;
  for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
}
const _inv = new THREE.Matrix4(), _rel = new THREE.Matrix4();

function prepare(mesh, container, xf) {
  _inv.copy(container.matrixWorld).invert();
  _rel.multiplyMatrices(_inv, mesh.matrixWorld);
  let g = mesh.geometry.clone();
  for (const k of Object.keys(g.attributes)) if (g.attributes[k].isInterleavedBufferAttribute) return null;
  if (!g.index) { const n = g.attributes.position.count; g.setIndex(Array.from({ length: n }, (_, i) => i)); }
  g.clearGroups();
  g.applyMatrix4(_rel);
  if (_rel.determinant() < 0) flipWinding(g);
  if (xf && g.attributes.uv && (xf.rx !== 1 || xf.ry !== 1 || xf.ox !== 0 || xf.oy !== 0)) {
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * xf.rx + xf.ox, uv.getY(i) * xf.ry + xf.oy);
  }
  return g;
}
function bakedMaterial(mat, xf) {
  if (!xf || xf.s === 'none' || xf.s === '1,1,0,0') return mat;
  const m = mat.clone();
  for (const k in m) {
    const v = m[k];
    if (v && v.isTexture) { const t = v.clone(); t.repeat.set(1, 1); t.offset.set(0, 0); t.needsUpdate = true; m[k] = t; }
  }
  return m;
}

export function mergeStatic(root, dynamic = [], exclude = []) {
  const dyn = new Set(dynamic), skip = new Set(exclude);
  root.updateMatrixWorld(true);
  const containers = [root, ...dynamic.filter(o => o.isGroup || (o.children && o.children.length))];
  let before = 0, after = 0;
  for (const c of containers) {
    const groups = new Map();
    const walk = o => {
      for (const ch of o.children) {
        if (dyn.has(ch) || skip.has(ch)) continue; // animated: its own container, or left alone
        if (ch.isMesh && !ch.isInstancedMesh && !ch.isSkinnedMesh && !Array.isArray(ch.material) && ch.visible &&
            !ch.userData.dynamic && !ch.userData.noMerge && !ch.material.transparent && ch.onBeforeRender === THREE.Object3D.prototype.onBeforeRender && ch.children.length === 0) {
          const xf = uvXform(ch.material);
          const key = (xf ? matKey(ch.material) + '#' + (ch.material.map || ch.material.emissiveMap ? 'uv' : '') : 'u:' + ch.material.uuid) +
            '|' + geoSig(ch.geometry) + '|' + ch.renderOrder + ch.castShadow + ch.receiveShadow + ch.frustumCulled + ch.layers.mask;
          let e = groups.get(key);
          if (!e) groups.set(key, e = []);
          e.push({ mesh: ch, xf });
        }
        if (ch.visible && !ch.userData.dynamic && !ch.isMesh) walk(ch); // plain groups: static relative to the container
      }
    };
    walk(c);
    for (const list of groups.values()) {
      before += list.length;
      if (list.length < 2) { after++; continue; }
      const geos = list.map(({ mesh, xf }) => prepare(mesh, c, xf));
      if (geos.some(g => !g)) { after += list.length; continue; }
      const merged = mergeGeometries(geos, false);
      geos.forEach(g => g.dispose());
      if (!merged) { after += list.length; continue; }
      const first = list[0];
      const mesh = new THREE.Mesh(merged, bakedMaterial(first.mesh.material, first.xf));
      mesh.renderOrder = first.mesh.renderOrder; mesh.castShadow = first.mesh.castShadow; mesh.receiveShadow = first.mesh.receiveShadow;
      mesh.frustumCulled = first.mesh.frustumCulled; mesh.layers.mask = first.mesh.layers.mask;
      mesh.name = 'merged';
      for (const { mesh: m } of list) m.parent.remove(m);
      c.add(mesh);
      after++;
    }
  }
  return { before, after };
}

// Blinking lights: replace per-light meshes that share geometry and material (all but colour)
// by one InstancedMesh per parent. Each `list[i].mesh` becomes a proxy whose `visible` setter
// shows or hides its instance, so the code that drives blinking does not change.
export function instanceBlinkers(list) {
  const groups = new Map();
  for (const b of list) {
    const m = b.mesh;
    if (!m.isMesh || Array.isArray(m.material) || m.material.transparent || !m.parent || m.children.length) continue;
    const key = m.parent.uuid + '|' + m.geometry.uuid + '|' + matKey(m.material, 'color') + '|' + m.renderOrder;
    let e = groups.get(key);
    if (!e) groups.set(key, e = []);
    e.push(b);
  }
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (const bs of groups.values()) {
    if (bs.length < 2) continue;
    const m0 = bs[0].mesh, parent = m0.parent;
    const mat = m0.material.clone(); mat.color.set(1, 1, 1);
    const im = new THREE.InstancedMesh(m0.geometry, mat, bs.length);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    bs.forEach((b, i) => {
      const m = b.mesh;
      m.updateMatrix();
      const mtx = m.matrix.clone();
      b.maxScale = m.scale.toArray().reduce((a, x) => Math.max(a, Math.abs(x)), 0);
      im.setMatrixAt(i, m.visible ? mtx : zero);
      im.setColorAt(i, m.material.color);
      let vis = m.visible;
      parent.remove(m);
      b.mesh = {
        isBlinkProxy: true, position: m.position,
        get visible() { return vis; },
        set visible(v) {
          if (v === vis) return;
          vis = v;
          im.setMatrixAt(i, v ? mtx : zero);
          im.instanceMatrix.addUpdateRange(i * 16, 16); im.instanceMatrix.needsUpdate = true;
        },
      };
    });
    // bounds hold every light, including hidden ones
    m0.geometry.computeBoundingSphere();
    const box = new THREE.Box3();
    bs.forEach(b => box.expandByPoint(b.mesh.position));
    im.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    im.boundingSphere.radius += m0.geometry.boundingSphere.radius * Math.max(1, ...bs.map(b => b.maxScale));
    parent.add(im);
  }
}
