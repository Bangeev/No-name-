// Procedural raider hulls, one per role. Each ship is split into sections (nose, wings, engines ...)
// so a destroyed raider breaks apart into real pieces. A section is at most two meshes (hull + glow),
// and every raider shares the same two materials, so a raider costs only a handful of draw calls.
// Geometry is built once per role and shared by every raider of that role.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const PI = Math.PI;
export const HULL_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.6, roughness: 0.4, flatShading: true });
export const GLOW_MAT = new THREE.MeshBasicMaterial({ vertexColors: true });
const C = {
  hull: new THREE.Color('#5b4f56'), plate: new THREE.Color('#a01e2c'), trim: new THREE.Color('#b9ae98'),
  dark: new THREE.Color('#1d1a20'), steel: new THREE.Color('#7c7884'),
  neon: new THREE.Color('#ff2a2a').multiplyScalar(5), eye: new THREE.Color('#ffb03a').multiplyScalar(6),
  engine: new THREE.Color('#ff5a30').multiplyScalar(5), bay: new THREE.Color('#ff7a3a').multiplyScalar(3),
  win: new THREE.Color('#ffcf7a').multiplyScalar(3),
};

function painted(g, col) {
  g = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = col.r; a[i * 3 + 1] = col.g; a[i * 3 + 2] = col.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
function section(name) {
  const body = [], glow = [];
  const s = {
    name,
    add(g, col = C.hull) { body.push(painted(g, col)); return s; },
    glow(g, col = C.neon) { glow.push(painted(g, col)); return s; },
    done(scale = 1) {
      const out = { name, body: body.length ? mergeGeometries(body) : null, glow: glow.length ? mergeGeometries(glow) : null };
      for (const k of ['body', 'glow']) if (out[k]) { out[k].scale(scale, scale, scale); out[k].computeVertexNormals(); out[k].computeBoundingSphere(); }
      out.center = (out.body || out.glow).boundingSphere.center.clone();
      return out;
    },
  };
  return s;
}
const cylZ = (r1, r2, len, seg = 8) => new THREE.CylinderGeometry(r1, r2, len, seg).rotateX(-PI / 2); // r1 at the front
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const T = (g, x, y, z) => g.translate(x, y, z);
function wedge(w1, h1, w2, h2, d) { // front face w1 x h1, back face w2 x h2
  const g = box(1, 1, d), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const f = p.getZ(i) < 0; p.setX(i, Math.sign(p.getX(i)) * (f ? w1 : w2) / 2); p.setY(i, Math.sign(p.getY(i)) * (f ? h1 : h2) / 2); }
  return g;
}
function flat(points, depth) { // a slab from a 2D outline (x, z), extruded along y
  const sh = new THREE.Shape(); sh.moveTo(points[0][0], points[0][1]);
  for (const p of points.slice(1)) sh.lineTo(p[0], p[1]);
  sh.closePath();
  return new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false }).rotateX(PI / 2).translate(0, depth / 2, 0);
}

// ---------- roles ----------
function interceptor() {
  const wing = s => new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(1.2, 3.2), new THREE.Vector2(9.5, -2.6), new THREE.Vector2(9.9, -1.2), new THREE.Vector2(3.2, 4.6)]),
    { depth: 0.35, bevelEnabled: false }).rotateX(PI / 2).scale(s, 1, 1).rotateZ(-0.38 * s);
  const core = section('core')
    .add(new THREE.ConeGeometry(2.3, 12, 6).rotateX(-PI / 2).scale(1, 0.62, 1))
    .add(T(new THREE.CylinderGeometry(1.9, 2.4, 3.2, 6).rotateX(PI / 2).scale(1, 0.7, 1), 0, 0, 5.2), C.steel)
    .glow(T(box(2.2, 0.32, 0.6), 0, 0.62, -2.6), C.eye)
    .glow(new THREE.CircleGeometry(1.4, 12).scale(1, 0.6, 1).translate(0, 0, 6.82), C.engine);
  for (const s of [1, -1]) {
    core.add(T(new THREE.ConeGeometry(0.42, 6, 4).rotateX(-PI / 2), 1.7 * s, -0.35, -5.2), C.steel)
      .add(T(new THREE.CylinderGeometry(0.7, 0.9, 3.4, 6).rotateX(PI / 2), 2.6 * s, -0.4, 4.6))
      .glow(T(new THREE.CircleGeometry(0.75, 10), 2.6 * s, -0.4, 6.32), C.engine);
  }
  const wings = [1, -1].map(s => section(s > 0 ? 'wingR' : 'wingL')
    .add(wing(s), C.plate)
    .glow(T(box(10.1, 0.24, 0.24).rotateY(0.61 * s), 5.35 * s, -0.17, 0.3).rotateZ(-0.38 * s))
    .glow(T(new THREE.SphereGeometry(0.5, 6, 4), 9.7 * s, -0.17, -1.9).rotateZ(-0.38 * s)));
  const fins = section('fins');
  for (const s of [1, -1]) fins.add(T(box(0.25, 3.0, 3.6), 0, 1.5, 0).rotateZ(-0.42 * s).translate(1.1 * s, 0.4, 3.4), C.plate);
  return { sections: [core, ...wings, fins].map(x => x.done(1.6)), engines: [[0, 0, 11], [4.2, -0.6, 10], [-4.2, -0.6, 10]], scale: 1.6 };
}

function gunship() {
  const core = section('core')
    .add(T(wedge(5, 3.2, 8.5, 6, 10), 0, 0, -9))                                         // armored prow
    .add(T(box(8.5, 6, 14), 0, 0, 3))                                                   // main hull
    .add(T(box(3, 1.4, 18), 0, 3.6, 1), C.steel)                                        // dorsal spine
    .add(T(wedge(3.4, 1.4, 4.6, 2.6, 5), 0, 4.2, -6), C.plate)                          // bridge
    .glow(T(box(3.2, 0.35, 0.3), 0, 4.6, -8.55), C.eye)                                 // bridge windows
    .glow(T(box(0.25, 0.25, 12), 0, 4.35, 2))
    .add(T(box(9, 0.5, 1), 0, -3.1, -2), C.dark);
  const armor = [1, -1].map(s => {
    const a = section(s > 0 ? 'armorR' : 'armorL')
      .add(T(wedge(1.2, 4.6, 1.6, 6.4, 16).rotateZ(0.12 * s), 5.1 * s, 0, -1), C.plate)
      .add(T(box(0.6, 2.2, 8), 5.9 * s, -2.4, 4), C.hull)
      .glow(T(box(0.2, 0.2, 14), 5.95 * s, 1.6, -1))
      .add(T(box(2.4, 1.2, 4), 6.6 * s, -0.8, 8), C.steel);                              // side thruster pods
    for (let i = 0; i < 4; i++) a.add(T(box(0.3, 3.6, 1.2), 5.8 * s, 0, -7 + i * 4), C.trim);
    return a;
  });
  const eng = section('engines')
    .add(T(box(10, 6.6, 4), 0, 0, 12), C.steel);
  for (const x of [-3, 0, 3]) eng.add(T(cylZ(1.4, 1.8, 2.4, 10), x, 0, 15), C.dark).glow(T(new THREE.CircleGeometry(1.25, 12), x, 0, 16.25), C.engine);
  return { sections: [core, ...armor, eng].map(x => x.done(1)), engines: [[-3, 0, 17], [0, 0, 17], [3, 0, 17]], scale: 1 };
}

function bomber() {
  const core = section('core')
    .add(new THREE.SphereGeometry(4, 10, 6).scale(1, 0.55, 2.4))
    .add(T(wedge(1.6, 1.2, 4, 2.4, 5), 0, 0.5, -10), C.steel)
    .glow(T(box(1.8, 0.3, 1.4), 0, 1.6, -8), C.eye)
    .add(T(box(3.2, 1.6, 9), 0, -2.2, -1), C.dark)                                       // torpedo bay
    .glow(T(box(2.4, 0.12, 7), 0, -3.05, -1), C.bay);
  const wings = [1, -1].map(s => section(s > 0 ? 'wingR' : 'wingL')
    .add(T(flat([[0, -6], [15 * s, 4], [15 * s, 7], [0, 6]], 0.7), 2.5 * s, 0, 0), C.plate)
    .glow(T(box(16.5, 0.22, 0.25).rotateY(-0.585 * s), 9.8 * s, 0, -1.3))
    .add(T(box(1.2, 1.6, 4.5), 9 * s, -0.9, 1), C.steel));
  const booms = section('booms');
  for (const s of [1, -1]) {
    booms.add(T(cylZ(0.9, 1.2, 14, 8), 4.5 * s, 0.2, 6), C.hull)
      .add(T(box(0.3, 3.6, 3.4), 4.5 * s, 2, 11.6), C.plate)
      .glow(T(new THREE.CircleGeometry(1.0, 10), 4.5 * s, 0.2, 13.05), C.engine);
  }
  booms.add(T(box(9.4, 0.3, 2.2), 0, 3.6, 11.8), C.plate);
  return { sections: [core, ...wings, booms].map(x => x.done(1)), engines: [[4.5, 0.2, 14], [-4.5, 0.2, 14]], scale: 1 };
}

function missileboat() {
  const core = section('core')
    .add(new THREE.CylinderGeometry(2.4, 2.4, 18, 6).rotateX(PI / 2).rotateZ(PI / 6).scale(1, 0.8, 1))
    .add(T(new THREE.ConeGeometry(2.4, 6, 6).rotateX(-PI / 2).rotateZ(PI / 6).scale(1, 0.8, 1), 0, 0, -12), C.plate)
    .glow(T(box(2.4, 0.3, 0.8), 0, 1.4, -9), C.eye)
    .add(T(new THREE.CylinderGeometry(0.15, 0.15, 2, 5), 0, 2.6, -3), C.steel)
    .add(T(new THREE.SphereGeometry(1.6, 10, 5, 0, PI * 2, 0, PI / 2.5).rotateX(-PI / 2.4).scale(1, 1, 0.45), 0, 3.6, -2.6), C.trim)
    .glow(T(new THREE.SphereGeometry(0.25, 6, 4), 0, 3.6, -3.2), C.neon);
  const racks = [1, -1].map(s => {
    const r = section(s > 0 ? 'rackR' : 'rackL')
      .add(T(box(1.2, 0.8, 5), 2.6 * s, 0, -2), C.steel)
      .add(T(box(2.6, 2.4, 7), 4.2 * s, 0, -2), C.plate);
    for (let ix = 0; ix < 2; ix++) for (let iy = 0; iy < 2; iy++) {
      r.add(T(cylZ(0.45, 0.45, 0.4, 8), (3.6 + ix * 1.2) * s, -0.55 + iy * 1.1, -5.6), C.dark)
        .glow(T(new THREE.CircleGeometry(0.22, 6), (3.6 + ix * 1.2) * s, -0.55 + iy * 1.1, -5.85).rotateY(PI), C.neon);
    }
    return r;
  });
  const eng = section('engine')
    .add(T(cylZ(2.6, 3.0, 4, 8), 0, 0, 11), C.steel)
    .glow(T(new THREE.CircleGeometry(2.2, 12), 0, 0, 13.05), C.engine);
  for (const s of [1, -1]) eng.add(T(box(0.3, 4, 3), 0, 0, 10).rotateZ(PI / 2 * (s > 0 ? 0 : 1)), C.plate);
  return { sections: [core, ...racks, eng].map(x => x.done(1)), engines: [[0, 0, 14]], scale: 1 };
}

function carrier() {
  const bow = section('bow')
    .add(T(wedge(16, 8, 26, 16, 24), 0, 0, -40))
    .add(T(box(14, 8, 3), 0, -3, -51.6), C.dark)                                           // hangar mouth
    .glow(T(box(12, 0.5, 0.5), 0, 1.2, -53.2), C.bay).glow(T(box(12, 0.5, 0.5), 0, -7.2, -53.2), C.bay)
    .add(T(box(28, 1.2, 22), 0, 7.6, -40), C.plate);
  const mid = section('mid').add(T(box(26, 16, 40), 0, 0, -8));
  for (let i = 0; i < 6; i++) mid.add(T(box(27, 1.2, 2), 0, 5 - (i % 2) * 10, -24 + i * 6), C.trim);
  mid.glow(T(box(0.4, 0.4, 36), 13.3, 0, -8)).glow(T(box(0.4, 0.4, 36), -13.3, 0, -8));
  const stern = section('stern').add(T(box(30, 18, 20), 0, 0, 22), C.steel);
  for (const x of [-9, 0, 9]) for (const y of [-4, 4]) stern.add(T(cylZ(3.4, 4.2, 6, 10), x, y, 34), C.dark).glow(T(new THREE.CircleGeometry(3.1, 14), x, y, 37.05), C.engine);
  const tower = section('tower')
    .add(T(wedge(6, 10, 10, 12, 14), 0, 13, 8), C.plate)
    .add(T(box(12, 3, 8), 0, 19, 10), C.hull)
    .glow(T(box(10, 0.6, 0.3), 0, 19.6, 5.9), C.win)
    .add(T(new THREE.CylinderGeometry(0.3, 0.3, 8, 5), 3, 24, 11), C.steel)
    .glow(T(new THREE.SphereGeometry(0.6, 6, 4), 3, 28.2, 11), C.neon);
  const sponsons = [1, -1].map(s => section(s > 0 ? 'sponsonR' : 'sponsonL')
    .add(T(box(8, 10, 34), 17 * s, -1, -4), C.plate)
    .add(T(wedge(4, 6, 8, 10, 8), 17 * s, -1, -25), C.hull)
    .glow(T(box(0.3, 0.3, 30), 21.2 * s, 2.5, -4)));
  return { sections: [bow, mid, stern, tower, ...sponsons].map(x => x.done(1)), engines: [[-9, 0, 40], [0, 0, 40], [9, 0, 40]], scale: 1 };
}

const BUILDERS = { interceptor, gunship, bomber, missileboat, carrier };
const cache = {};
// Returns { group, sections: [{ name, obj, center }], engines: [Vector3 local] } for a new raider.
export function createEnemyMesh(role) {
  const def = cache[role] ||= BUILDERS[role]();
  const group = new THREE.Group();
  const sections = def.sections.map(s => {
    const obj = new THREE.Group();
    if (s.body) obj.add(new THREE.Mesh(s.body, HULL_MAT));
    if (s.glow) obj.add(new THREE.Mesh(s.glow, GLOW_MAT));
    group.add(obj);
    return { name: s.name, obj, center: s.center };
  });
  return { group, sections, engines: def.engines.map(e => new THREE.Vector3(...e)) };
}
