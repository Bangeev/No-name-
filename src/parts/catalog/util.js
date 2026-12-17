// Shared building blocks for the catalog: registration helpers (mirror twins), attach-face lists and
// composite hard-surface pieces that give every part the same design language: painted armour
// panels over a dark substructure, bare-metal mechanisms, brass trim accents.
import * as THREE from 'three';
import { registerPart } from '../api.js';
import { C, GLOW, cbox, cyl, lathe, mirrorX, kit, torus, sphere, hull, fplate } from '../kit.js';

export { C, GLOW };

// ---------- registration ----------
const swapX = f => f === '+x' ? '-x' : f === '-x' ? '+x' : f;
// def.build(k, side) gets a kit and side (+1 right/starboard, -1 left/port).
export function part(def) {
  const { build } = def;
  registerPart({ ...def, build: b => build(kit(b), 1) });
}
// Registers a right-hand (+X) part and its mirrored left twin. ids/names: [right, left].
export function pair(def, [idR, idL], [nameR, nameL]) {
  const { build } = def;
  registerPart({ ...def, id: idR, name: nameR, mirror: idL, build: b => build(kit(b), 1) });
  registerPart({
    ...def, id: idL, name: nameL, mirror: idR,
    attach: def.attach === 'all' || !def.attach ? 'all' : def.attach.map(a => ({ at: [def.size[0] - 1 - a.at[0], a.at[1], a.at[2]], face: swapX(a.face) })),
    mounts: (def.mounts || []).map(m => ({ ...m, pos: [-m.pos[0], m.pos[1], m.pos[2]], dir: [-m.dir[0], m.dir[1], m.dir[2]], data: m.data && m.data.side ? { ...m.data, side: -m.data.side } : m.data })),
    build: b => build(kit({ add: (slot, g, c) => b.add(slot, mirrorX(g), c) }), -1),
  });
}

// Attach list helper: every cell of the footprint on the given faces ('+x' ...), or a cell filter.
export function faces(size, list, filter = () => true) {
  const out = [];
  const [w, h, d] = size;
  for (const f of list) {
    const ax = 'xyz'.indexOf(f[1]), hi = f[0] === '+';
    for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) for (let z = 0; z < d; z++) {
      const c = [x, y, z];
      if (c[ax] !== (hi ? size[ax] - 1 : 0)) continue;
      if (filter(c, f)) out.push({ at: c, face: f });
    }
  }
  return out;
}

// ---------- composites ----------
// Layered hull box: a dark chamfered core with painted armour plates on the listed faces. Plates stop
// short of the edges so the dark core reads as panel gaps. Faces flush with the box on every side.
export function shell(k, w, h, d, at = [0, 0, 0], o = {}) {
  const t = o.t ?? 0.09, gap = o.gap ?? 0.05, list = o.faces ?? ['+x', '-x', '+y', '-y', '+z', '-z'];
  const slot = o.slot ?? 'paint', b = Math.min(o.bevel ?? 0.06, t * 0.8);
  k.dark(cbox(w - 2 * t + 0.02, h - 2 * t + 0.02, d - 2 * t + 0.02, 0, at));
  const [x, y, z] = at;
  for (const f of list) {
    const ax = f[1], s = f[0] === '+' ? 1 : -1;
    if (ax === 'x') k[slot](fplate(f, h - 2 * gap, d - 2 * gap, t, b, [x + s * (w / 2 - t), y, z]));
    if (ax === 'y') k[slot](fplate(f, w - 2 * gap, d - 2 * gap, t, b, [x, y + s * (h / 2 - t), z]));
    if (ax === 'z') k[slot](fplate(f, w - 2 * gap, h - 2 * gap, t, b, [x, y, z + s * (d / 2 - t)]));
  }
}

// Base plate flush with a face of the footprint (for surface-mounted parts). face '-y' etc.
export function footPlate(k, w, d, t = 0.12, y = -C / 2, slot = 'dark', b = 0.04) {
  k[slot](cbox(w, t, d, b, [0, y + t / 2, 0]));
}

// Rocket bell pointing +Z: throat at z0, exit at z0 + len. Outer bell metal, inner dark, glowing throat.
export function bell(k, rIn, rOut, len, at = [0, 0, 0], o = {}) {
  const seg = o.seg ?? 16, lip = o.lip ?? Math.max(0.025, rOut * 0.06), glowCol = o.glow ?? GLOW.engine;
  const bands = 4, outer = [], inner = [];
  for (let i = 0; i <= bands; i++) {
    const t = i / bands, r = rIn + (rOut - rIn) * (1 - Math.pow(1 - t, 1.8));
    outer.push([r + lip, t * len]);
    inner.unshift([r, t * len]);
  }
  const [x, y, z] = at;
  k[o.slot ?? 'metal'](lathe(outer, seg, { smooth: true, axis: 'z', at: [x, y, z] }));
  k.dark(lathe(inner, seg, { smooth: true, axis: 'z', at: [x, y, z] }));
  k.trim(lathe([[rOut + lip * 1.6, len - lip * 2.2], [rOut + lip * 1.6, len], [rOut, len]], seg, { axis: 'z', at: [x, y, z] }));
  if (glowCol) k.glow(lathe([[0, len * 0.05], [rIn * 0.98, len * 0.05]].reverse(), seg, { axis: 'z', at: [x, y, z] }), glowCol);
}

// Small lamp with a dark housing and a glowing lens, facing dir.
export function lamp(k, pos, dir, color, r = 0.07) {
  const d = new THREE.Vector3(...dir).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
  const p = new THREE.Vector3(...pos);
  k.dark(cyl(r * 1.25, r * 1.5, r * 0.8, 6, 'y', [0, r * 0.4, 0]).applyQuaternion(q).translate(p.x, p.y, p.z));
  k.glow(sphere(r, 6, 3, [0, r * 0.8, 0], Math.PI / 2).applyQuaternion(q).translate(p.x, p.y, p.z), color);
}

// Ring of bolts heads (short cylinders) on a plane facing axis.
export function bolts(k, pts, r = 0.035, h = 0.025, axis = 'y', slot = 'metal') {
  for (const p of pts) k[slot](cyl(r, r, h, 6, axis, p));
}

// Hydraulic piston between two points (metal rod in a dark sleeve).
export function piston(k, a, b, r = 0.05) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), L = d.length();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
  const put = (g, t0) => g.applyQuaternion(q).translate(A.x + d.x * t0, A.y + d.y * t0, A.z + d.z * t0);
  k.dark(put(cyl(r * 1.4, r * 1.4, L * 0.55, 8), 0.275));
  k.metal(put(cyl(r * 0.8, r * 0.8, L * 0.5, 8), 0.75));
}

// Arched canopy rib following an ellipsoid dome (rx, ry, rz) at z.
export function rib(k, rx, ry, rz, z, t = 0.035, at = [0, 0, 0], slot = 'dark') {
  const s = Math.sqrt(Math.max(0, 1 - (z / rz) ** 2));
  const g = new THREE.TorusGeometry(1, t / Math.max(0.05, rx * s), 4, 14, Math.PI).scale(rx * s, ry * s, rx * s * 0.6);
  k[slot](g.translate(at[0], at[1], at[2] + z));
}

// Ellipsoid dome (upper half) for canopies and domes.
export function dome(rx, ry, rz, at = [0, 0, 0], ws = 18, hs = 7) {
  return new THREE.SphereGeometry(1, ws, hs, 0, Math.PI * 2, 0, Math.PI / 2).scale(rx, ry, rz).translate(...at);
}

// Chamfered rectangle ring at z (for lofted convex hulls). cy shifts it vertically.
export function rectRing(w, h, b, z, cy = 0) {
  const x = w / 2, y = h / 2;
  return [[x, y - b], [x - b, y], [-x + b, y], [-x, y - b], [-x, -y + b], [-x + b, -y], [x - b, -y], [x, -y + b]].map(([a, c]) => [a, c + cy, z]);
}
// Convex loft through rectangle stations [[w, h, bevel, z, cy?], ...].
export function loft(stations) { return hull(stations.flatMap(st => rectRing(...st))); }

// Engine nacelle housing: full-size mounting flange flush at zFront, a cowl that keeps full width for
// the front cell then tapers toward the nozzle, raised cheek plates and a top service panel.
export function nacelle(k, w, h, len, zFront, o = {}) {
  const t = o.taper ?? 0.8, fl = Math.min(0.16, len * 0.12), full = o.full ?? Math.min(len - 0.3, C - fl);
  k.dark(cbox(w, h, fl, 0.04, [0, 0, zFront + fl / 2]));
  k.paint(loft([[w - 0.1, h - 0.1, 0.16, zFront + fl], [w - 0.1, h - 0.1, 0.16, zFront + fl + full], [(w - 0.1) * t, (h - 0.1) * t, 0.2, zFront + len]]));
  // side cheeks: flush to the footprint over the front cell (attachable), slightly proud of the cowl
  for (const s of [-1, 1]) {
    k.paint(fplate(s > 0 ? '+x' : '-x', h * 0.62, full - 0.08, 0.07, 0.03, [s * (w / 2 - 0.07), 0, zFront + fl + full / 2]));
    k.paint(fplate(s > 0 ? '+y' : '-y', w * 0.62, full - 0.08, 0.07, 0.03, [0, s * (h / 2 - 0.07), zFront + fl + full / 2]));
  }
  // dark band where the cowl starts to taper
  k.dark(loft([[w - 0.06, h - 0.06, 0.16, zFront + fl + full - 0.02], [w - 0.06, h - 0.06, 0.16, zFront + fl + full + 0.1]]));
  // zc: centre of the cheek plates (decal anchor), cheek: their length
  return { zc: zFront + fl + full / 2, cheek: full - 0.08 };
}

// Plate on an arbitrary planar quad: corners [a,b,c,d] (any winding), extruded by t along the face
// normal (sign chosen to point away from `inside`), optionally lifted off the surface by `lift`.
export function plate4(corners, t, inside = [0, 0, 0], lift = 0) {
  const P = corners.map(c => new THREE.Vector3(...c));
  const n = P[1].clone().sub(P[0]).cross(P[2].clone().sub(P[0])).normalize();
  const cen = P.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(0.25);
  if (cen.clone().sub(new THREE.Vector3(...inside)).dot(n) < 0) n.negate();
  const pts = [];
  for (const p of P) { pts.push(p.clone().addScaledVector(n, lift).toArray(), p.clone().addScaledVector(n, lift + t).toArray()); }
  return hull(pts);
}
// Point at (u, v) on a quad a-b-c-d (bilinear), for laying out frames and windows on slopes.
export function onQuad([a, b, c, d], u, v) {
  const l = (p, q, t) => p.map((x, i) => x + (q[i] - x) * t);
  return l(l(a, b, u), l(d, c, u), v);
}

export { cbox, cyl, lathe, torus, sphere, hull };
