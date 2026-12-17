// Planetesimals: a few huge, slowly tumbling bodies with visible deposit veins.
// One indexed mesh per body (a far LOD and a near LOD), vertex colours for the rock and the veins,
// and a per-vertex glow attribute that drives the veins' emissive light. Mining a vein carves its
// vertices inward and chars them; only that vein's vertices are rewritten, at most a few times a
// second. Collision uses the same analytic surface function as the mesh, so it is exact and cheap.
import * as THREE from 'three';
import { fbm3, mulberry32, hash3 } from '../noise.js';
import { MATERIALS } from '../parts/api.js';
import { quality } from '../quality.js';
import { PLANETESIMALS, VEIN_UNITS, WORLD_SEED } from './poi.js';

const HPU = { helium3: 14, default: 6 };  // beam damage per unit: gas vents siphon slowly
const SPIN = 0.006;                       // rad/s
const VEIN_GLOW = { iron: 0.25, copper: 0.7, ice: 0.5, titanium: 0.22, crystal: 1.1, iridium: 0.9, helium3: 1.2 };
const CHAR = new THREE.Color('#141110');
const VEIN_COLOR = { iron: '#c06a3c', copper: '#ff8a3d', ice: '#cdefff', titanium: '#8fb2dc', crystal: '#ff5fe0', iridium: '#ffe7a0', helium3: '#7dffb4' };

const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.08 });
mat.onBeforeCompile = sh => {
  const q = quality.level;
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aGlow, aVein; attribute vec3 aVCol; varying float vGlow, vVein; varying vec3 vVCol; varying vec3 vObjP;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow; vVein = aVein; vVCol = aVCol; vObjP = position;');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>
      varying float vGlow, vVein; varying vec3 vVCol; varying vec3 vObjP;
      float plh(vec3 p){ p = fract(p*vec3(443.897,441.423,437.195)); p += dot(p, p.yzx+19.19); return fract((p.x+p.y)*p.z); }
      float pln(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
        return mix(mix(mix(plh(i), plh(i+vec3(1,0,0)), f.x), mix(plh(i+vec3(0,1,0)), plh(i+vec3(1,1,0)), f.x), f.y),
                   mix(mix(plh(i+vec3(0,0,1)), plh(i+vec3(1,0,1)), f.x), mix(plh(i+vec3(0,1,1)), plh(i+vec3(1,1,1)), f.x), f.y), f.z); }`)
    .replace('#include <color_fragment>', `#include <color_fragment>
      float plH = 0.5;
      ${q > 0 ? `{ float n = pln(vObjP * 0.06) * 0.45 + pln(vObjP * 0.23) * 0.3 + pln(vObjP * 0.9) * 0.17 + pln(vObjP * 3.1) * 0.08;
        plH = n;
        diffuseColor.rgb *= 0.62 + 0.62 * n;
        diffuseColor.rgb *= 0.8 + 0.2 * smoothstep(0.3, 0.5, n); }` : ''}
      // veins: a signed per-vertex weight, broken up per pixel so the seam has a crisp, cracked edge
      float plV = smoothstep(-0.03, 0.1, vVein ${q > 0 ? '+ (pln(vObjP * 0.32) - 0.5) * 0.55 + (pln(vObjP * 1.4) - 0.5) * 0.3' : ''});
      diffuseColor.rgb = mix(diffuseColor.rgb, vVCol * ${q > 0 ? '(0.8 + 0.4 * pln(vObjP * 2.2))' : '1.0'}, plV);`)
    .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      ${q > 0 ? `{ float fade = 1.0 - smoothstep(600.0, 2200.0, length(vViewPosition));
        vec2 dh = vec2(dFdx(plH), dFdy(plH)) * 3.0 * fade;
        vec3 sx = normalize(dFdx(-vViewPosition)), sy = normalize(dFdy(-vViewPosition));
        vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
        float det = dot(sx, r1) * faceDirection;
        normal = normalize(abs(det) * normal - sign(det) * (dh.x * r1 + dh.y * r2)); }` : ''}`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += vVCol * vGlow * plV * ${q > 0 ? '(0.6 + 0.8 * pln(vObjP * 0.5))' : '1.0'};`);
};
mat.customProgramCacheKey = () => 'planetesimal-' + Math.min(quality.level, 1);
quality.onChange(() => { mat.needsUpdate = true; });

// ---------- shape ----------
function makeShape(def, idx) {
  const rng = mulberry32(hash3(idx, WORLD_SEED, 41));
  const craters = Array.from({ length: 9 }, () => ({
    d: new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize(),
    a: 0.16 + rng() * 0.3, depth: 0.05 + rng() * 0.07,
  }));
  const stretch = new THREE.Vector3(1 + rng() * 0.25, 0.8 + rng() * 0.15, 1 + rng() * 0.2);
  const seed = idx * 13 + 5;
  // Radius along a unit direction (object space, before stretch), in metres.
  const radius = d => {
    let k = 1 + (fbm3(d.x * 1.7 + seed, d.y * 1.7, d.z * 1.7, 4, seed) - 0.5) * 0.55;
    k += (fbm3(d.x * 5 + seed, d.y * 5, d.z * 5, 2, seed + 3) - 0.5) * 0.08;
    for (const c of craters) {
      const ang = Math.acos(Math.min(1, Math.max(-1, d.dot(c.d))));
      if (ang > c.a * 1.4) continue;
      const x = ang / c.a;
      k += x < 1 ? -c.depth * (1 - x * x) : c.depth * 0.35 * Math.sin((x - 1) / 0.4 * Math.PI);
    }
    return def.r * k;
  };
  return { radius, stretch, craters };
}

// ---------- veins ----------
function makeVeins(def, idx, shape) {
  const rng = mulberry32(hash3(idx, WORLD_SEED, 77));
  const veins = [];
  let v = 0;
  for (const [type, count] of def.veins) for (let i = 0; i < count; i++, v++) {
    const d = new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize();
    const t = new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).cross(d).normalize();
    const axis = new THREE.Vector3().crossVectors(d, t).normalize();
    const L = 0.24 + rng() * 0.24, w = 0.05 + rng() * 0.035;
    // a meandering seam along a great-circle arc, plus a thinner branch splitting off it
    const arcs = [{ d, a: axis, tp: new THREE.Vector3().crossVectors(axis, d), L, w, ph: rng() * 6, f: 5 + rng() * 6 }];
    const at = (rng() - 0.5) * L, bd = d.clone().applyAxisAngle(axis, at);
    const ba = axis.clone().applyAxisAngle(bd, 0.6 + rng() * 0.9).normalize();
    const bL = L * (0.35 + rng() * 0.3), bdc = bd.clone().applyAxisAngle(ba, bL * (rng() < 0.5 ? 1 : -1)).normalize();
    arcs.push({ d: bdc, a: ba, tp: new THREE.Vector3().crossVectors(ba, bdc), L: bL, w: w * 0.6, ph: rng() * 6, f: 7 + rng() * 6 });
    const local = d.clone().multiplyScalar(shape.radius(d)).multiply(shape.stretch);
    const units = VEIN_UNITS[type] || 100, hpu = HPU[type] || HPU.default;
    veins.push({
      id: `pv:${idx}:${v}`, world: true, kind: 'vein', type, label: `${MATERIALS[type].name} vein · ${def.name}`,
      dir: d, arcs, w, L, local, pos: new THREE.Vector3(), r: 5, pickR: Math.max(28, L * def.r * 0.9),
      units, taken: 0, maxHp: units * hpu, hp: units * hpu, hpu, dead: false, verts: [], weights: [], faces: [], body: null,
    });
  }
  return veins;
}

// Indexed icosphere by edge subdivision: level n has 20 * 4^n triangles and shares every vertex,
// so carving moves shared corners together and normals stay smooth.
function* icosphere(level) {
  const t = (1 + Math.sqrt(5)) / 2;
  const pos = [-1, t, 0, 1, t, 0, -1, -t, 0, 1, -t, 0, 0, -1, t, 0, 1, t, 0, -1, -t, 0, 1, -t, t, 0, -1, t, 0, 1, -t, 0, -1, -t, 0, 1];
  let idx = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8,
    3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  for (let l = 0; l < level; l++) {
    const cache = new Map(), next = [];
    const mid = (a, b) => {
      const k = a < b ? a * 1048576 + b : b * 1048576 + a;
      let m = cache.get(k);
      if (m === undefined) {
        m = pos.length / 3;
        pos.push((pos[a * 3] + pos[b * 3]) / 2, (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2, (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2);
        cache.set(k, m);
      }
      return m;
    };
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i], b = idx[i + 1], c = idx[i + 2], ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }
    idx = next;
    yield;
  }
  return { pos: new Float32Array(pos), idx: pos.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx) };
}

// Builds a body mesh. A generator, so the detailed mesh can be spread over several frames: it yields
// every few thousand vertices and returns the geometry.
function* buildGeometry(def, shape, veins, level, track) {
  const sph = yield* icosphere(level);
  const n = sph.pos.length / 3, P = sph.pos;
  const col = new Float32Array(n * 3), glow = new Float32Array(n), base = new Float32Array(n * 3);
  const vein = new Float32Array(n).fill(-1), vcol = new Float32Array(n * 3);
  const d = new THREE.Vector3(), c = new THREE.Color(), tint = new THREE.Color(def.tint), vc = new THREE.Color();
  const veinOf = track ? new Int16Array(n).fill(-1) : null;
  for (let i = 0; i < n; i++) {
    if (i % 1200 === 1199) yield;
    d.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).normalize();
    const r = shape.radius(d);
    P[i * 3] = d.x * r * shape.stretch.x; P[i * 3 + 1] = d.y * r * shape.stretch.y; P[i * 3 + 2] = d.z * r * shape.stretch.z;
    base[i * 3] = d.x; base[i * 3 + 1] = d.y; base[i * 3 + 2] = d.z;
    // rock colour: tint, darker in craters, lighter on ridges
    const k = r / def.r;
    c.copy(tint).multiplyScalar(Math.max(0.25, 0.62 + (k - 0.95) * 2.2));
    let gl = 0;
    for (let vi = 0; vi < veins.length; vi++) {
      const v = veins[vi];
      if (d.dot(v.dir) < 0.6) continue; // veins span well under 50 degrees
      let m = Infinity, wob = 0;
      for (const a of v.arcs) {
        const th = Math.atan2(d.dot(a.tp), d.dot(a.d));
        const wig = Math.sin(th * a.f + a.ph) * a.w * 0.6 + Math.sin(th * a.f * 2.3 + a.ph * 2) * a.w * 0.25;
        let dist = Math.abs(Math.asin(Math.max(-1, Math.min(1, d.dot(a.a)))) - wig);
        if (Math.abs(th) > a.L) dist = Math.hypot(dist, Math.abs(th) - a.L);
        if (dist > a.w * 2) continue;
        const ww = a.w * (1 - 0.65 * Math.min(1, (th / a.L) ** 2)) * (0.75 + 0.5 * fbm3(d.x * 9, d.y * 9, d.z * 9, 2, 5));
        if (!wob || dist / ww < m / wob) { m = dist; wob = ww; }
      }
      if (wob && m < wob * 1.6) {
        const wgt = 1 - m / wob; // 1 on the seam, 0 at its edge, negative in the host rock around it
        if (wgt > vein[i]) {
          vein[i] = wgt;
          vc.set(VEIN_COLOR[v.type] || MATERIALS[v.type].color);
          vcol[i * 3] = vc.r; vcol[i * 3 + 1] = vc.g; vcol[i * 3 + 2] = vc.b;
          gl = VEIN_GLOW[v.type] ?? 0.6;
        }
        if (m >= wob) { c.multiplyScalar(0.55 + 0.45 * (m - wob) / (wob * 0.6)); continue; } // dark host rock around the seam
        if (track) { v.verts.push(i); v.weights.push(wgt); veinOf[i] = vi; }
        break;
      }
    }
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    glow[i] = gl;
  }
  yield;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
  geo.setAttribute('aVein', new THREE.BufferAttribute(vein, 1));
  geo.setAttribute('aVCol', new THREE.BufferAttribute(vcol, 3));
  geo.setIndex(new THREE.BufferAttribute(sph.idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  yield;
  if (track) {
    geo.userData.base = base; geo.userData.col0 = vcol.slice(); geo.userData.glow0 = glow.slice();
    // faces around each vein's vertices, for local normal updates when it is carved
    const I = sph.idx;
    for (let f = 0; f < I.length; f += 3) {
      const a = veinOf[I[f]], b = veinOf[I[f + 1]], c2 = veinOf[I[f + 2]];
      if (a >= 0) veins[a].faces.push(f);
      if (b >= 0 && b !== a) veins[b].faces.push(f);
      if (c2 >= 0 && c2 !== a && c2 !== b) veins[c2].faces.push(f);
    }
    for (const v of veins) v.vset = new Set(v.verts);
  }
  return geo;
}
const runNow = gen => { let r; do r = gen.next(); while (!r.done); return r.value; };
// ---------- runtime ----------
export function createPlanetesimals(scene) {
  // icosphere level 5: 20k triangles, level 6: 82k triangles
  const nearLevel = quality.level >= 2 ? 6 : 5;
  const bodies = PLANETESIMALS.map((def, idx) => {
    const shape = makeShape(def, idx);
    const veins = makeVeins(def, idx, shape);
    const far = new THREE.Mesh(runNow(buildGeometry(def, shape, veins, 3, false)), mat);
    const group = new THREE.Group();
    group.position.copy(def.pos);
    group.add(far);
    scene.add(group);
    const rng = mulberry32(hash3(idx, WORLD_SEED, 9));
    const axis = new THREE.Vector3(rng() - 0.5, 1, rng() - 0.5).normalize();
    const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(rng() * 6, rng() * 6, rng() * 6));
    const b = { def, idx, group, near: null, gen: null, far, shape, veins, axis, tilt, dirty: new Set(), lastFix: 0, maxR: def.r * 1.45 * Math.max(shape.stretch.x, shape.stretch.y, shape.stretch.z) };
    veins.forEach(v => { v.body = b; });
    return b;
  });
  const _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _inv = new THREE.Quaternion();

  // Orientation from the wall clock, so every player sees the same face at the same time.
  function pose(b) {
    const ang = (Date.now() / 1000 * SPIN) % (Math.PI * 2);
    b.group.quaternion.copy(b.tilt).premultiply(_q.setFromAxisAngle(b.axis, ang + b.idx));
  }
  function update(camPos) {
    for (const b of bodies) {
      pose(b);
      const d = camPos.distanceTo(b.def.pos);
      b.group.visible = d < 22000;
      const close = d < b.def.r + 3500;
      // the detailed mesh is built a slice per frame from 7 km out, so arriving never stalls a frame
      if (!b.near && (close || d < b.def.r + 7000)) buildNear(b, close ? Infinity : 3);
      if (b.near) b.near.visible = close;
      b.far.visible = !close;
      b.group.updateMatrixWorld();
      for (const v of b.veins) v.pos.copy(v.local).applyMatrix4(b.group.matrixWorld);
      if (b.near && b.dirty.size && performance.now() - b.lastFix > 220) applyCarve(b);
    }
  }
  // Advances the detailed mesh build for up to `budget` ms; finishes it at once when the pilot is already close.
  function buildNear(b, budget) {
    b.gen ||= buildGeometry(b.def, b.shape, b.veins, nearLevel, true);
    const t0 = performance.now();
    let r;
    do r = b.gen.next(); while (!r.done && performance.now() - t0 < budget);
    if (!r.done) return;
    b.gen = null;
    b.near = new THREE.Mesh(r.value, mat);
    b.near.visible = false;
    b.group.add(b.near);
    for (const v of b.veins) if (v.hp < v.maxHp) b.dirty.add(v);
    b.lastFix = 0;
  }
  // Re-carve dirty veins: push vertices inward and char them by how much has been mined.
  function applyCarve(b) {
    b.lastFix = performance.now();
    const geo = b.near.geometry, p = geo.attributes.position, c = geo.attributes.aVCol, gl = geo.attributes.aGlow;
    const base = geo.userData.base, col0 = geo.userData.col0, glow0 = geo.userData.glow0, s = b.shape.stretch;
    for (const v of b.dirty) {
      const f = v.hp / v.maxHp, mined = 1 - f;
      for (let j = 0; j < v.verts.length; j++) {
        const i = v.verts[j], w = v.weights[j];
        _v.set(base[i * 3], base[i * 3 + 1], base[i * 3 + 2]);
        const r = b.shape.radius(_v) * (1 - mined * (0.3 + w) * 0.07);
        p.setXYZ(i, _v.x * r * s.x, _v.y * r * s.y, _v.z * r * s.z);
        const k = Math.min(1, mined * (0.5 + w) * 1.2);
        c.setXYZ(i, col0[i * 3] + (CHAR.r - col0[i * 3]) * k, col0[i * 3 + 1] + (CHAR.g - col0[i * 3 + 1]) * k, col0[i * 3 + 2] + (CHAR.b - col0[i * 3 + 2]) * k);
        gl.setX(i, glow0[i] * f * f);
      }
    }
    // normals only around the carved veins
    const N = geo.attributes.normal, I = geo.index.array, A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
    for (const v of b.dirty) {
      for (const i of v.verts) N.setXYZ(i, 0, 0, 0);
      for (const f of v.faces) {
        A.fromBufferAttribute(p, I[f]); B.fromBufferAttribute(p, I[f + 1]); C.fromBufferAttribute(p, I[f + 2]);
        C.sub(B); A.sub(B); C.cross(A);
        for (let k = 0; k < 3; k++) {
          const i = I[f + k];
          if (v.vset.has(i)) N.setXYZ(i, N.getX(i) + C.x, N.getY(i) + C.y, N.getZ(i) + C.z);
        }
      }
      for (const i of v.verts) { _v.fromBufferAttribute(N, i).normalize(); N.setXYZ(i, _v.x, _v.y, _v.z); }
    }
    b.dirty.clear();
    p.needsUpdate = c.needsUpdate = gl.needsUpdate = N.needsUpdate = true;
  }
  // Sets a vein's remaining fraction (only lowers it). Used by mining and by the network.
  function setVein(v, f) {
    const hp = Math.max(0, f) * v.maxHp;
    if (v.dead || hp >= v.hp) return false;
    v.hp = hp;
    v.taken = Math.max(v.taken, Math.min(v.units, Math.floor((v.maxHp - hp) / v.hpu)));
    if (hp <= 0) { v.hp = 0; v.dead = true; }
    v.body.dirty.add(v);
    return true;
  }
  // Mining: returns the units that came loose.
  function mine(v, dmg) {
    if (v.dead) return 0;
    v.hp = Math.max(0, v.hp - dmg);
    const should = Math.min(v.units, Math.floor((v.maxHp - v.hp) / v.hpu));
    const n = should - v.taken;
    v.taken = should;
    if (v.hp <= 0) v.dead = true;
    v.body.dirty.add(v);
    return n;
  }
  // Ray against vein pick spheres; the body itself occludes veins on its far side.
  const _sph = new THREE.Sphere(), _hit = new THREE.Vector3();
  function raycast(ray, from, range) {
    let best = null;
    for (const b of bodies) {
      if (!b.near?.visible || from.distanceTo(b.def.pos) > range + b.maxR) continue;
      _sph.set(b.def.pos, b.def.r * 0.72);
      const occ = ray.intersectSphere(_sph, _w) ? ray.origin.distanceTo(_w) : Infinity;
      for (const v of b.veins) {
        if (v.dead) continue;
        _sph.set(v.pos, v.pickR);
        if (!ray.intersectSphere(_sph, _hit)) continue;
        const dist = ray.origin.distanceTo(v.pos);
        if (dist > occ + v.pickR * 0.6 || dist > range) continue;
        if (!best || dist < best.distance) best = { item: v, point: v.pos.clone(), distance: dist, face: { normal: _w.subVectors(v.pos, b.def.pos).normalize().clone() } };
      }
    }
    return best;
  }
  // Is the ray pointed at a body at all (for "no deposit here" feedback)?
  function bodyAt(ray, range) {
    for (const b of bodies) {
      if (!b.near?.visible) continue;
      _sph.set(b.def.pos, b.def.r * 0.95);
      if (ray.intersectSphere(_sph, _hit) && ray.origin.distanceTo(_hit) < range) return { body: b, point: _hit.clone() };
    }
    return null;
  }
  // Push a sphere (ship) out of the bodies.
  function collide(pos, r, vel) {
    let hit = false;
    for (const b of bodies) {
      const d = pos.distanceTo(b.def.pos);
      if (d > b.maxR + r) continue;
      _inv.copy(b.group.quaternion).invert();
      _v.subVectors(pos, b.def.pos).applyQuaternion(_inv);
      const s = b.shape.stretch;
      _w.set(_v.x / s.x, _v.y / s.y, _v.z / s.z);
      const dl = _w.length();
      if (dl < 1e-3) continue;
      _w.divideScalar(dl);
      // surface point along this direction is u * R(u) * stretch (component-wise)
      const rs = b.shape.radius(_w) * Math.sqrt((_w.x * s.x) ** 2 + (_w.y * s.y) ** 2 + (_w.z * s.z) ** 2);
      if (d < rs + r) {
        const n = _v.normalize().applyQuaternion(b.group.quaternion);
        pos.copy(b.def.pos).addScaledVector(n, rs + r);
        const vn = vel.dot(n);
        if (vn < 0) vel.addScaledVector(n, -vn * 1.5);
        hit = true;
      }
    }
    return hit;
  }
  const allVeins = () => bodies.flatMap(b => b.veins);
  return { bodies, update, raycast, bodyAt, collide, mine, setVein, allVeins,
    clearZones: () => bodies.map(b => ({ pos: b.def.pos, r: b.maxR + 120 })) };
}
