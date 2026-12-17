// Shape kit for ship parts: bevelled convex solids built from half-spaces, with flat (or optionally
// smoothed) normals and box-projected UVs. Every part builder can use these; results are indexed
// BufferGeometry with position, normal and uv, in part-local metres.
import * as THREE from 'three';
import { CELL } from './api.js';
import { boxUV } from './materials.js';

export const H = CELL / 2; // half a cell, metres
export const BEVEL = 0.06;

const plane = (x, y, z, d) => { const n = new THREE.Vector3(x, y, z); const l = n.length(); return { n: n.divideScalar(l), d: d / l }; };
// Axis-aligned box as half-spaces: min/max corners in metres.
export function boxPlanes(min, max) {
  return [plane(1, 0, 0, max[0]), plane(-1, 0, 0, -min[0]), plane(0, 1, 0, max[1]), plane(0, -1, 0, -min[1]), plane(0, 0, 1, max[2]), plane(0, 0, -1, -min[2])];
}
// Half-space n·p <= d, with n given unnormalised.
export const halfSpace = (n, d) => plane(n[0], n[1], n[2], d);
// Half-space through point p with outward normal n.
export function cutThrough(n, p) {
  const v = new THREE.Vector3(...n).normalize();
  return { n: v, d: v.x * p[0] + v.y * p[1] + v.z * p[2] };
}

const EPS = 1e-5;
function vertsOf(planes) {
  const out = [], m = new THREE.Matrix3(), inv = new THREE.Matrix3(), p = new THREE.Vector3(), rhs = new THREE.Vector3();
  const n = planes.length;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) {
    const a = planes[i].n, b = planes[j].n, c = planes[k].n;
    m.set(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    if (Math.abs(m.determinant()) < 1e-9) continue;
    inv.copy(m).invert();
    p.copy(rhs.set(planes[i].d, planes[j].d, planes[k].d)).applyMatrix3(inv);
    let inside = true;
    for (let q = 0; q < n; q++) if (planes[q].n.dot(p) > planes[q].d + EPS) { inside = false; break; }
    if (!inside) continue;
    if (!out.some(o => o.distanceToSquared(p) < 1e-8)) out.push(p.clone());
  }
  return out;
}

/**
 * Convex solid from half-spaces. opts.bevel (metres, default BEVEL) chamfers every edge between faces
 * that meet at more than ~25°. opts.smooth(planeIndex, plane) => (point, outNormal) => void lets curved
 * facets carry smooth normals (return null for flat). Returns an indexed geometry with uv.
 */
export function solid(planes, opts = {}) {
  const bevel = opts.bevel ?? BEVEL;
  const base = planes.map((p, i) => ({ ...p, src: i }));
  let all = base;
  if (bevel > 0) {
    const v0 = vertsOf(base), extra = [];
    for (let i = 0; i < base.length; i++) for (let j = i + 1; j < base.length; j++) {
      const a = base[i], b = base[j];
      if (a.n.dot(b.n) > 0.9) continue;
      const shared = v0.filter(v => Math.abs(a.n.dot(v) - a.d) < 1e-4 && Math.abs(b.n.dot(v) - b.d) < 1e-4);
      if (shared.length < 2) continue;
      const n = a.n.clone().add(b.n).normalize();
      let d = -Infinity; for (const v of v0) d = Math.max(d, n.dot(v));
      extra.push({ n, d: d - bevel * 0.7071, src: -1 });
    }
    all = base.concat(extra);
  }
  const verts = vertsOf(all);
  const pos = [], nor = [], idx = [];
  const u = new THREE.Vector3(), w = new THREE.Vector3(), c = new THREE.Vector3(), nn = new THREE.Vector3();
  all.forEach((pl) => {
    const on = verts.filter(v => Math.abs(pl.n.dot(v) - pl.d) < 1e-4);
    if (on.length < 3) return;
    c.set(0, 0, 0); on.forEach(v => c.add(v)); c.divideScalar(on.length);
    u.copy(Math.abs(pl.n.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).cross(pl.n).normalize();
    w.crossVectors(pl.n, u);
    const sorted = on.map(v => ({ v, a: Math.atan2(nn.subVectors(v, c).dot(w), nn.subVectors(v, c).dot(u)) })).sort((x, y) => x.a - y.a);
    const smooth = pl.src >= 0 && opts.smooth ? opts.smooth(pl.src, pl) : null;
    const start = pos.length / 3;
    for (const { v } of sorted) {
      pos.push(v.x, v.y, v.z);
      if (smooth) { smooth(v, nn); nor.push(nn.x, nn.y, nn.z); } else nor.push(pl.n.x, pl.n.y, pl.n.z);
    }
    // fan, counter-clockwise seen from outside (u, w, n is right-handed)
    for (let k = 1; k < sorted.length - 1; k++) idx.push(start, start + k, start + k + 1);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return boxUV(g);
}

// Common solids, sized in cells [w,h,d] and centred on the part origin.
export const half = s => [s[0] * H, s[1] * H, s[2] * H];
export function boxSolid(size, opts) { const e = half(size); return solid(boxPlanes([-e[0], -e[1], -e[2]], e), opts); }
// Box with explicit min/max in metres.
export function boxMinMax(min, max, opts) { return solid(boxPlanes(min, max), opts); }
// Wedge: full bottom and back, slope rising from the front-bottom edge to the back-top edge.
export function wedgePlanes(size) {
  const [x, y, z] = half(size);
  return [...boxPlanes([-x, -y, -z], [x, y, z]), cutThrough([0, 2 * z, -2 * y], [0, y, z])];
}
// Tetra corner: right-angle corner at (-x, -y, +z); slanted face toward (+x, +y, -z).
export function cornerPlanes(size) {
  const [x, y, z] = half(size);
  // plane through (x,-y,z), (-x,y,z), (-x,-y,-z)
  const n = [1 / x, 1 / y, -1 / z];
  return [...boxPlanes([-x, -y, -z], [x, y, z]), cutThrough(n, [x, -y, z])];
}
// Inner corner: box with the (+x, +y, -z) corner cut off.
export function innerPlanes(size) {
  const [x, y, z] = half(size);
  return [...boxPlanes([-x, -y, -z], [x, y, z]), cutThrough([1 / x, 1 / y, -1 / z], [x, y, z])];
}
// Quarter-round: rounded top-front edge, axis along X at the bottom-back edge, radius = full height/depth.
export function roundedSolid(size, segs = 8, opts = {}) {
  const [x, y, z] = half(size);
  const ry = 2 * y, rz = 2 * z, cy = -y, cz = z;
  const planes = boxPlanes([-x, -y, -z], [x, y, z]);
  const arcStart = planes.length;
  for (let k = 0; k <= segs; k++) {
    const t = (k / segs) * Math.PI / 2;
    // ellipse x(t)=(-rz cos t) in z, (ry sin t) in y; outward normal (0, sin t / ry, -cos t / rz)
    const n = [0, Math.sin(t) / ry, -Math.cos(t) / rz], p = [0, cy + ry * Math.sin(t), cz - rz * Math.cos(t)];
    planes.push(cutThrough(n, p));
  }
  return solid(planes, {
    ...opts,
    smooth: (i) => i >= arcStart ? (p, out) => out.set(0, (p.y - cy) / (ry * ry), -(cz - p.z) / (rz * rz)).normalize() : null,
  });
}
// Generic prism along Z from a convex 2D outline in the XY plane (counter-clockwise points), half depth dz.
export function prismZ(outline, dz, opts) {
  const planes = [plane(0, 0, 1, dz), plane(0, 0, -1, dz)];
  for (let i = 0; i < outline.length; i++) {
    const [ax, ay] = outline[i], [bx, by] = outline[(i + 1) % outline.length];
    const nx = by - ay, ny = -(bx - ax);
    planes.push(cutThrough([nx, ny, 0], [ax, ay, 0]));
  }
  return solid(planes, opts);
}

// Lathe-style helpers for functional parts (indexed three.js primitives with uv).
export function tube(rTop, rBottom, len, segs = 16, open = false) {
  return new THREE.CylinderGeometry(rTop, rBottom, len, segs, 1, open).rotateX(Math.PI / 2); // along Z, rTop end toward +Z
}
// Turns a surface inside out (normals and winding), e.g. the inner wall of a nozzle.
export function inward(geo) {
  const n = geo.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  const idx = geo.index;
  if (idx) for (let i = 0; i < idx.count; i += 3) { const a = idx.getX(i + 1); idx.setX(i + 1, idx.getX(i + 2)); idx.setX(i + 2, a); }
  return geo;
}
