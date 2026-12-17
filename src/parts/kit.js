// Geometry kit for the parts catalog: hard-surface primitives (chamfered hulls, hard-edged lathes,
// bevelled slabs, pipes), decal quads and a small builder wrapper that finishes every geometry
// (non-indexed, position/normal/uv only) before handing it to PartBuilder.add.
// All sizes are metres, part-local, origin at the centre of the footprint box, -Z forward.
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { CELL } from './api.js';
import { boxUV, decalUV } from './materials.js';

export const C = CELL;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// House glow colours (linear-ish sRGB hex; the glow material adds the bloom gain).
export const GLOW = {
  engine: '#7fd4ff', ion: '#5f8dff', burner: '#ff9a3c', reactor: '#ffb648', fusion: '#7ff6ff',
  red: '#ff2b2b', green: '#2bff6a', white: '#f2f6ff', amber: '#ffae3a', cyan: '#4ff0ff', violet: '#b07bff', tractor: '#7dffcf',
};

// ---------- finishing ----------
const KEEP = ['position', 'normal', 'uv'];
export function clean(g) {
  if (g.index) g = g.toNonIndexed();
  for (const k of Object.keys(g.attributes)) if (!KEEP.includes(k)) g.deleteAttribute(k);
  g.morphAttributes = {};
  g.clearGroups();
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}
export function finish(g, keepUV = false) {
  keepUV = keepUV || g.userData.keepUV;
  g = clean(g);
  if (!keepUV || !g.attributes.uv) boxUV(g);
  return g;
}
export const tris = g => (g.index ? g.index.count : g.attributes.position.count) / 3;

// Recomputes flat normals after moving vertices of a non-indexed geometry.
export function warp(g, fn) {
  g = clean(g);
  const p = g.attributes.position, v = V(0, 0, 0);
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); fn(v); p.setXYZ(i, v.x, v.y, v.z); }
  g.computeVertexNormals();
  return g;
}

// Mirror across X (left/right twins): flips positions, normals and triangle winding.
export function mirrorX(g) {
  g = clean(g);
  const p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) { p.setX(i, -p.getX(i)); n.setX(i, -n.getX(i)); }
  for (const a of Object.values(g.attributes)) {
    const s = a.itemSize, arr = a.array;
    for (let t = 0; t < a.count; t += 3) for (let k = 0; k < s; k++) {
      const i1 = (t + 1) * s + k, i2 = (t + 2) * s + k, tmp = arr[i1]; arr[i1] = arr[i2]; arr[i2] = tmp;
    }
    a.needsUpdate = true;
  }
  return g;
}

// ---------- primitives ----------
// Convex hull of [x,y,z] points: flat-shaded, the workhorse for chamfered hard-surface shapes.
export function hull(pts) { return clean(new ConvexGeometry(pts.map(p => V(p[0], p[1], p[2])))); }

// Points of a chamfered box. warpFn(p:[x,y,z]) may move them (taper, shear) before the hull.
export function boxPts(w, h, d, b = 0) {
  const x = w / 2, y = h / 2, z = d / 2, out = [];
  b = Math.min(b, x * 0.95, y * 0.95, z * 0.95);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    if (b <= 0) { out.push([sx * x, sy * y, sz * z]); continue; }
    out.push([sx * x, sy * (y - b), sz * (z - b)], [sx * (x - b), sy * y, sz * (z - b)], [sx * (x - b), sy * (y - b), sz * z]);
  }
  return out;
}
// Chamfered box centred at `at`. opts: taper {x,y} scale of the -Z (front) end, back {x,y} of the +Z end,
// lift: y shift of the front end, top: extra chamfer on the top edges only.
export function cbox(w, h, d, b = 0.04, at = [0, 0, 0], o = {}) {
  let pts = boxPts(w, h, d, b);
  if (o.taper || o.back || o.lift) {
    pts = pts.map(([x, y, z]) => {
      const f = z < 0 ? o.taper : o.back;
      if (f) { x *= f.x ?? 1; y = (y - (f.cy ?? 0)) * (f.y ?? 1) + (f.cy ?? 0); }
      if (z < 0 && o.lift) y += o.lift;
      return [x, y, z];
    });
  }
  return hull(pts).translate(...at);
}
// Wedge (ramp): full height at +Z, sloping to height h*lo at -Z. Chamfered.
export function wedge(w, h, d, lo = 0.15, b = 0.03, at = [0, 0, 0]) {
  const pts = boxPts(w, h, d, b).map(([x, y, z]) => [x, z < 0 && y > 0 ? -h / 2 + h * lo - (h / 2 - y) * lo : y, z]);
  return hull(pts).translate(...at);
}
// Generic hull from a 2D profile (in the plane of two axes) extruded along the third. prof [[a,b]...],
// convex. axis: 'x' | 'y' | 'z' extrusion; chamfer b on the extruded ends.
export function prism(prof, len, axis = 'x', b = 0.03, at = [0, 0, 0]) {
  const pts = [];
  for (const s of [-1, 1]) {
    // inset copy at the very end for the chamfer
    const cx = prof.reduce((a, p) => a + p[0], 0) / prof.length, cy = prof.reduce((a, p) => a + p[1], 0) / prof.length;
    for (const [a, c] of prof) {
      const da = a - cx, dc = c - cy, L = Math.hypot(da, dc) || 1, k = b > 0 ? Math.max(0, 1 - b / L) : 1;
      pts.push([a, c, s * (len / 2 - b)], [cx + da * k, cy + dc * k, s * len / 2]);
    }
  }
  const map = axis === 'x' ? ([a, c, e]) => [e, c, a] : axis === 'y' ? ([a, c, e]) => [a, e, c] : ([a, c, e]) => [a, c, e];
  // axis 'x': profile in (z, y) ; 'y': profile in (x, z) ; 'z': profile in (x, y)
  return hull(pts.map(map)).translate(...at);
}

// Armour plate: a frustum whose base (w x d) sits on the plane and whose top is inset by b, so only the
// outward edges are chamfered. face: '+x' | '-x' | '+y' | '-y' | '+z' | '-z'; at: centre of the base.
// Width w runs along the first remaining axis (x, then y), d along the second (y or z).
export function fplate(face, w, d, t, b = 0.04, at = [0, 0, 0]) {
  const pts = [];
  for (const [hw, hd, y] of [[w / 2, d / 2, 0], [w / 2 - b, d / 2 - b, t]]) for (const sx of [-1, 1]) for (const sz of [-1, 1]) pts.push([sx * hw, y, sz * hd]);
  const g = hull(pts); // built facing +y with w along x, d along z
  const s = face[0] === '+' ? 1 : -1;
  if (face[1] === 'y') { if (s < 0) g.rotateX(Math.PI); }
  else if (face[1] === 'x') g.rotateZ(-s * Math.PI / 2); // w along y, d along z
  else { g.rotateX(s * Math.PI / 2); } // w along x, d along y
  return g.translate(...at);
}

export function cyl(rt, rb, h, seg = 12, axis = 'y', at = [0, 0, 0], open = false) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
  return orient(g, axis).translate(...at);
}
// Rotate a +Y-up geometry so +Y points along axis ('x','-x','y','-y','z','-z').
export function orient(g, axis) {
  switch (axis) {
    case 'x': g.rotateZ(-Math.PI / 2); break;
    case '-x': g.rotateZ(Math.PI / 2); break;
    case '-y': g.rotateX(Math.PI); break;
    case 'z': g.rotateX(Math.PI / 2); break;
    case '-z': g.rotateX(-Math.PI / 2); break;
  }
  return g;
}

// Hard-surface lathe around +Y. prof: [[r, y], ...] from bottom to top along the outer surface.
// smooth=false keeps every profile edge as its own flat band (crisp lips and steps); smooth=true
// averages normals between bands (domes, tanks).
export function lathe(prof, seg = 16, { smooth = false, axis = 'y', at = [0, 0, 0], phi = 0 } = {}) {
  const pos = [], nor = [], uvs = [];
  const ens = [];
  for (let i = 0; i < prof.length - 1; i++) {
    const dr = prof[i + 1][0] - prof[i][0], dy = prof[i + 1][1] - prof[i][1], L = Math.hypot(dr, dy) || 1;
    ens.push([dy / L, -dr / L]);
  }
  const pn = prof.map((_, i) => {
    const a = ens[Math.max(0, i - 1)], b = ens[Math.min(ens.length - 1, i)];
    const x = a[0] + b[0], y = a[1] + b[1], L = Math.hypot(x, y) || 1; return [x / L, y / L];
  });
  const ring = (r, y, t) => { const a = phi + t / seg * Math.PI * 2; return [r * Math.sin(a), y, r * Math.cos(a)]; };
  const nr = (n2, t) => { const a = phi + t / seg * Math.PI * 2; return [n2[0] * Math.sin(a), n2[1], n2[0] * Math.cos(a)]; };
  for (let i = 0; i < prof.length - 1; i++) {
    const [r0, y0] = prof[i], [r1, y1] = prof[i + 1];
    if (r0 === 0 && r1 === 0) continue;
    const n0 = smooth ? pn[i] : ens[i], n1 = smooth ? pn[i + 1] : ens[i];
    for (let t = 0; t < seg; t++) {
      const a = ring(r0, y0, t), b = ring(r0, y0, t + 1), c = ring(r1, y1, t + 1), d = ring(r1, y1, t);
      const na = nr(n0, t), nb = nr(n0, t + 1), nc = nr(n1, t + 1), nd = nr(n1, t);
      // two triangles, wound so the face normal agrees with the profile normal
      const quad = [[a, na], [b, nb], [c, nc], [a, na], [c, nc], [d, nd]];
      // cylindrical uvs in cells: around = arc length at the mean radius, along = profile height
      const rm = (r0 + r1) / 2 || 0.01, ua = t / seg * Math.PI * 2 * rm / C, ub = (t + 1) / seg * Math.PI * 2 * rm / C;
      const quv = [[ua, y0 / C], [ub, y0 / C], [ub, y1 / C], [ua, y0 / C], [ub, y1 / C], [ua, y1 / C]];
      for (let q = 0; q < 6; q += 3) {
        const [p0, p1, p2] = [quad[q][0], quad[q + 1][0], quad[q + 2][0]];
        const e1 = V(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]), e2 = V(p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]);
        const cr = e1.cross(e2);
        if (cr.lengthSq() < 1e-12) continue; // degenerate at the axis
        const nm = quad[q][1];
        const flip = cr.x * (nm[0] + quad[q + 1][1][0]) + cr.y * (nm[1] + quad[q + 1][1][1]) + cr.z * (nm[2] + quad[q + 1][1][2]) < 0;
        const ord = flip ? [0, 2, 1] : [0, 1, 2];
        for (const o of ord) { pos.push(...quad[q + o][0]); nor.push(...quad[q + o][1]); uvs.push(...quv[q + o]); }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.userData.keepUV = true;
  return orient(g, axis).translate(...at);
}

// Planform slab: polygon in the XZ plane ([[x,z],...], counter-clockwise seen from +Y or any order),
// thickness t along Y, chamfered edges (bevel c). Used for wings, fins and plates of any outline.
export function slab(pts, t, c = 0.03, at = [0, 0, 0]) {
  c = Math.min(c, t * 0.45);
  const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.001, t - 2 * c), bevelEnabled: c > 0, bevelThickness: c, bevelSize: c, bevelOffset: -c, bevelSegments: 1, curveSegments: 4 });
  g.translate(0, 0, -(t - 2 * c) / 2);
  g.rotateX(Math.PI / 2); // shape y -> world z, extrusion -> world -y (centred)
  return clean(g).translate(...at);
}

// Pipe along a polyline with rounded corners (corner radius rc).
export function pipe(points, r, rc = 0.12, seg = 6, at = [0, 0, 0]) {
  const path = new THREE.CurvePath();
  const P = points.map(p => V(...p));
  let prev = P[0];
  for (let i = 1; i < P.length; i++) {
    const cur = P[i];
    if (i < P.length - 1) {
      const nx = P[i + 1], a = cur.clone().sub(prev), b = nx.clone().sub(cur);
      const k1 = Math.min(rc, a.length() / 2), k2 = Math.min(rc, b.length() / 2);
      const p1 = cur.clone().addScaledVector(a.normalize(), -k1), p2 = cur.clone().addScaledVector(b.normalize(), k2);
      path.add(new THREE.LineCurve3(prev, p1));
      path.add(new THREE.QuadraticBezierCurve3(p1, cur, p2));
      prev = p2;
    } else path.add(new THREE.LineCurve3(prev, cur));
  }
  const bends = path.curves.filter(c => c.isQuadraticBezierCurve3).length;
  const n = Math.max(2, bends * 3 + 1);
  return clean(new THREE.TubeGeometry(path, n, r, seg, false)).translate(...at);
}
export function torus(R, r, seg = 16, tseg = 6, axis = 'y', at = [0, 0, 0]) {
  return orient(new THREE.TorusGeometry(R, r, tseg, seg).rotateX(Math.PI / 2), axis).translate(...at);
}
export function sphere(r, ws = 12, hs = 8, at = [0, 0, 0], thetaLen = Math.PI) {
  return new THREE.SphereGeometry(r, ws, hs, 0, Math.PI * 2, 0, thetaLen).translate(...at);
}

// Oriented flat quad with 0..1 uvs, for decals and lenses.
export function quad(w, h, pos, normal = [0, 0, -1], up = [0, 1, 0]) {
  const g = new THREE.PlaneGeometry(w, h);
  const z = V(...normal).normalize();
  let y = V(...up); y.addScaledVector(z, -y.dot(z));
  if (y.lengthSq() < 1e-6) y = Math.abs(z.y) < 0.9 ? V(0, 1, 0) : V(0, 0, -1), y.addScaledVector(z, -y.dot(z));
  y.normalize();
  const x = y.clone().cross(z);
  g.applyMatrix4(new THREE.Matrix4().makeBasis(x, y, z));
  g.translate(pos[0] + z.x * 0.004, pos[1] + z.y * 0.004, pos[2] + z.z * 0.004);
  return clean(g);
}

// ---------- builder ----------
// Wraps a PartBuilder so part code reads like: k.paint(cbox(...)); k.glow(geo, GLOW.engine); k.decal(...)
export function kit(b) {
  const add = slot => (g, color) => { b.add(slot, finish(g), color); return g; };
  return {
    paint: add('paint'), metal: add('metal'), dark: add('dark'), trim: add('trim'), glass: add('glass'),
    glow: (g, color = GLOW.white) => { b.add('glow', finish(g), color); return g; },
    // decal(name, w, h, pos, normal, up, uRange): thin alpha-tested marking. Use uRange to take a
    // slice of a strip (hazard, chevrons) so stripes keep their real-world scale.
    decal(name, w, h, pos, normal, up, uRange) {
      const g = decalUV(quad(w, h, pos, normal, up), name, uRange);
      b.add('decal', clean(g));
      return g;
    },
    // Hazard / stripe band of length L along `up`'s perpendicular, splitting into strip slices so the
    // pattern keeps ~0.36 m per period.
    band(name, L, h, pos, normal, up, period = 2.9) {
      const k = Math.min(1, L / period);
      return this.decal(name, L, h, pos, normal, up, [0, k]);
    },
  };
}

// Small lamp: housing + lens glow, facing dir. Returns nothing; adds to kit k.
export function lamp(k, pos, dir, color, r = 0.07) {
  const d = V(...dir).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d);
  const base = V(...pos);
  const h = cyl(r * 1.35, r * 1.6, r * 0.9, 8, 'y', [0, r * 0.45, 0]).applyQuaternion(q).translate(base.x, base.y, base.z);
  k.dark(h);
  const lens = sphere(r, 8, 4, [0, r * 0.9, 0], Math.PI / 2).applyQuaternion(q).translate(base.x, base.y, base.z);
  k.glow(lens, color);
}
