// Shield and power-storage parts (ids 's-*'). Geometry is part-local metres, origin at the centre of the
// un-rotated footprint (1 cell = 1.5 m), -Z forward, +Y up. Read by systems/shields.js and systems/power.js:
//   stats.shield       shield capacity this generator adds        stats.shieldRegen  points per second
//   stats.shieldAmp    +fraction of total capacity                 stats.deflect      directional-facing bonus
//   stats.pd           fraction of explosive / missile damage removed before it reaches the shield
//   stats.capacity     energy storage (EU)                          stats.reboot       faster reboot after a collapse
//   stats.power        EU/s, negative = idle draw
import * as THREE from 'three';
import { registerPart } from './api.js';

const PI = Math.PI;
const GLOW = '#6fdcff', GLOW_HOT = '#a8f0ff', AMBER = '#ffb347', VIOLET = '#b77bff';
const cyl = (rt, rb, h, seg = 12, open = false) => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
const at = (g, x, y, z) => g.translate(x, y, z);
const torus = (r, t, rs, ts) => new THREE.TorusGeometry(r, t, rs, ts).rotateX(PI / 2); // lying flat, axis +Y
const dome = (r, ws, hs, theta = PI / 2) => new THREE.SphereGeometry(r, ws, hs, 0, PI * 2, 0, theta);
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
// inside-out copy of a geometry (for the second face of thin shells)
function flip(g) {
  const idx = g.index.array;
  for (let i = 0; i < idx.length; i += 3) { const t = idx[i]; idx[i] = idx[i + 2]; idx[i + 2] = t; }
  const n = g.attributes.normal.array;
  for (let i = 0; i < n.length; i++) n[i] = -n[i];
  return g;
}
// thin cylinder from a to b
function rod(a, b, r, seg = 4) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
  const g = cyl(r, r, d.length(), seg);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
}

// Chamfered plinth: a box with a narrower cap, reads as machined metal rather than a plain cube.
function plinth(b, w, h, d, y, slot = 'dark') {
  b.add(slot, at(box(w, h * 0.7, d), 0, y - h * 0.15, 0));
  b.add('metal', at(box(w * 0.9, h * 0.3, d * 0.9), 0, y + h * 0.35, 0));
}

function generator(b, s) {
  // s: footprint half-width in metres, H: half height
  const H = s.h;
  plinth(b, s.w * 2 - 0.06, H * 0.5, s.w * 2 - 0.06, -H + H * 0.25);
  const base = -H + H * 0.5;
  // housing drum with cooling ribs
  b.add('paint', at(cyl(s.r * 0.9, s.r, s.drum, s.seg, true), 0, base + s.drum / 2, 0));
  for (let i = 0; i < s.ribs; i++) {
    const a = (i / s.ribs) * PI * 2;
    b.add('dark', at(box(0.06, s.drum * 0.9, s.r * 0.28).rotateY(a), Math.sin(a) * s.r * 0.98, base + s.drum / 2, Math.cos(a) * s.r * 0.98));
  }
  // field coils stacked over the drum
  const top = base + s.drum;
  for (let i = 0; i < s.coils; i++) b.add('trim', at(torus(s.r * (0.86 - i * 0.1), s.r * 0.07, 4, s.seg), 0, top + 0.02 + i * s.r * 0.16, 0));
  // emitter dome with the bright field core inside
  b.add('glass', at(dome(s.r * 0.8, s.seg, 6), 0, top, 0));
  b.add('glow', at(new THREE.SphereGeometry(s.r * 0.34, 8, 5), 0, top + s.r * 0.2, 0), GLOW_HOT);
  b.add('glow', at(torus(s.r * 0.81, s.r * 0.03, 3, s.seg), 0, top + 0.01, 0), GLOW);
  // corner emitter pylons
  const c = s.w - s.w * 0.17;
  for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    b.add('metal', at(cyl(s.pr * 0.6, s.pr, s.pylon, 6), x * c, base + s.pylon / 2, z * c));
    b.add('glow', at(new THREE.OctahedronGeometry(s.pr * 1.1, 0), x * c, base + s.pylon + s.pr * 0.3, z * c), GLOW);
  }
}

registerPart({
  id: 's-gen-s', name: 'Shield generator S', category: 'shield', size: [1, 1, 1], mass: 1.6, hp: 30, tier: 1,
  cost: { iron: 4, copper: 4, crystal: 2 },
  stats: { shield: 40, shieldRegen: 6, power: -3 },
  mounts: [{ kind: 'shield', pos: [0, 0.35, 0], dir: [0, 1, 0], data: { radius: 10 } }],
  desc: 'Compact field emitter for light craft. 40 shield, 6/s recharge.',
  build: b => generator(b, { w: 0.75, h: 0.75, r: 0.52, drum: 0.42, seg: 12, ribs: 6, coils: 2, pylon: 0.55, pr: 0.07 }),
});
registerPart({
  id: 's-gen-m', name: 'Shield generator M', category: 'shield', size: [2, 1, 2], mass: 5, hp: 70, tier: 2,
  cost: { titanium: 6, copper: 6, crystal: 4, circuits: 2 },
  stats: { shield: 110, shieldRegen: 14, power: -8 },
  mounts: [{ kind: 'shield', pos: [0, 0.45, 0], dir: [0, 1, 0], data: { radius: 18 } }],
  desc: 'Twin-coil generator for gunships and haulers. 110 shield, 14/s recharge.',
  build: b => generator(b, { w: 1.5, h: 0.75, r: 1.12, drum: 0.42, seg: 18, ribs: 8, coils: 3, pylon: 0.95, pr: 0.11 }),
});
registerPart({
  id: 's-gen-l', name: 'Shield generator L', category: 'shield', size: [3, 2, 3], mass: 14, hp: 160, tier: 3,
  cost: { titanium: 12, crystal: 10, circuits: 4, cores: 2 },
  stats: { shield: 260, shieldRegen: 28, power: -18 },
  mounts: [{ kind: 'shield', pos: [0, 1.1, 0], dir: [0, 1, 0], data: { radius: 34 } }],
  desc: 'Capital-grade field core. 260 shield, 28/s recharge, hungry for power.',
  build: b => {
    generator(b, { w: 2.25, h: 1.5, r: 1.7, drum: 1.05, seg: 22, ribs: 10, coils: 3, pylon: 2.2, pr: 0.16 });
    // halo ring floating over the dome on three struts
    b.add('glow', at(torus(1.05, 0.05, 3, 28), 0, 1.25, 0), GLOW_HOT);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * PI * 2;
      b.add('metal', at(box(0.08, 0.9, 0.08), Math.cos(a) * 1.05, 0.85, Math.sin(a) * 1.05));
    }
  },
});

registerPart({
  id: 's-cap', name: 'Capacitor bank', category: 'power', size: [1, 1, 2], mass: 1.8, hp: 25, tier: 1,
  cost: { copper: 6, iron: 2, circuits: 1 },
  stats: { capacity: 140, reboot: 0.35 },
  desc: 'Six cells of stored energy: rides out brownouts and reboots collapsed shields faster.',
  build: b => {
    plinth(b, 1.44, 0.24, 2.94, -0.63);
    // end frames
    // open end frames: two posts and a cross bar at each end
    for (const z of [-1.36, 1.36]) {
      for (const x of [-0.62, 0.62]) b.add('dark', at(box(0.12, 1.06, 0.12), x, -0.04, z));
      b.add('dark', at(box(1.36, 0.12, 0.12), 0, 0.46, z));
    }
    b.add('dark', at(box(0.1, 0.1, 2.7), 0.62, 0.46, 0)); b.add('dark', at(box(0.1, 0.1, 2.7), -0.62, 0.46, 0));
    // 2 x 3 cells, each with a charge band and a terminal
    for (let i = 0; i < 6; i++) {
      const x = (i % 2 ? 1 : -1) * 0.33, z = -0.88 + Math.floor(i / 2) * 0.88;
      b.add('metal', at(cyl(0.27, 0.27, 0.9, 12), x, -0.05, z));
      b.add('glow', at(cyl(0.28, 0.28, 0.08, 12, true), x, 0.15, z), GLOW);
      b.add('trim', at(cyl(0.08, 0.1, 0.14, 6), x, 0.47, z));
    }
    // bus bar
    b.add('trim', at(box(0.08, 0.06, 2.1), 0, 0.53, 0));
  },
});

registerPart({
  id: 's-amp', name: 'Shield amplifier', category: 'shield', size: [1, 1, 1], mass: 0.9, hp: 15, tier: 2,
  cost: { crystal: 6, optics: 2, copper: 2 },
  stats: { shieldAmp: 0.25, power: -4 },
  mounts: [{ kind: 'shield', pos: [0, 0.4, 0], dir: [0, 1, 0], data: { amp: 0.25 } }],
  desc: 'Focusing crystal in a resonance cage. +25 % shield capacity on the whole ship.',
  build: b => {
    plinth(b, 1.2, 0.3, 1.2, -0.6);
    b.add('metal', at(cyl(0.3, 0.42, 0.22, 8), 0, -0.34, 0));
    // the crystal: stretched octahedron, glowing
    b.add('glow', at(new THREE.OctahedronGeometry(0.26, 0).scale(1, 1.9, 1), 0, 0.12, 0), VIOLET);
    // four focusing vanes and a cage ring
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * PI * 2 + PI / 4;
      b.add('trim', at(box(0.06, 0.8, 0.22).rotateY(-a), Math.cos(a) * 0.44, 0.05, Math.sin(a) * 0.44));
    }
    b.add('metal', at(torus(0.46, 0.04, 4, 20), 0, 0.42, 0));
    b.add('metal', at(torus(0.46, 0.04, 4, 20), 0, -0.2, 0));
  },
});

registerPart({
  id: 's-deflect', name: 'Directional deflector', category: 'shield', size: [1, 1, 2], mass: 2.2, hp: 30, tier: 2,
  cost: { titanium: 4, optics: 2, copper: 3 },
  stats: { deflect: 0.6, power: -3 },
  mounts: [{ kind: 'shield', pos: [0, 0.1, -1.35], dir: [0, 0, -1], data: { deflect: 0.6 } }],
  desc: 'Forward dish that sharpens front and rear shield facing. Mount it facing forward.',
  build: b => {
    plinth(b, 1.2, 0.3, 2.6, -0.6);
    // support boom from the base to the dish
    b.add('dark', at(box(0.36, 0.5, 1.6), 0, -0.2, 0.45));
    b.add('metal', at(cyl(0.16, 0.2, 0.9, 8).rotateX(PI / 2), 0, 0.1, -0.15));
    // dish, concave side forward (-Z): a spherical cap, both faces, focus at z = -1.29
    const dish = () => new THREE.SphereGeometry(1.3, 20, 6, 0, PI * 2, 0, 0.62).rotateX(PI / 2).translate(0, 0.1, -1.94);
    b.add('paint', dish());
    b.add('dark', flip(dish()));
    b.add('glow', at(torus(0.75, 0.035, 4, 28).rotateX(PI / 2), 0, 0.1, -0.88), GLOW);
    // emitter horn at the focus on three struts
    b.add('trim', at(new THREE.ConeGeometry(0.16, 0.5, 8).rotateX(-PI / 2), 0, 0.1, -1.3));
    b.add('glow', at(new THREE.SphereGeometry(0.1, 8, 6), 0, 0.1, -1.55), GLOW_HOT);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * PI * 2 + PI / 2;
      b.add('metal', rod([Math.cos(a) * 0.72, 0.1 + Math.sin(a) * 0.72, -0.86], [0, 0.1, -1.2], 0.025));
    }
  },
});

registerPart({
  id: 's-pd', name: 'Point-defense field projector', category: 'shield', size: [1, 1, 1], mass: 1.5, hp: 25, tier: 3,
  cost: { titanium: 6, circuits: 3, optics: 3, exotic: 1 },
  stats: { pd: 0.4, power: -6 },
  mounts: [{ kind: 'shield', pos: [0, 0.6, 0], dir: [0, 1, 0], data: { pd: 0.4 } }],
  desc: 'Pulsed field that scrambles warheads: 40 % less missile and explosive damage.',
  build: b => {
    plinth(b, 1.3, 0.3, 1.3, -0.6);
    b.add('paint', at(cyl(0.46, 0.55, 0.3, 12), 0, -0.3, 0));
    b.add('dark', at(torus(0.5, 0.05, 4, 20), 0, -0.15, 0));
    b.add('metal', at(cyl(0.18, 0.28, 0.3, 8), 0, -0.02, 0));
    // three prongs leaning in over a pulsing node
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * PI * 2;
      const prong = cyl(0.035, 0.07, 0.75, 6).translate(0, 0.37, 0).rotateZ(0.42).rotateY(-a);
      b.add('trim', at(prong, Math.cos(a) * 0.38, -0.08, Math.sin(a) * 0.38));
      b.add('glow', at(new THREE.SphereGeometry(0.06, 6, 4), Math.cos(a) * 0.1, 0.6, Math.sin(a) * 0.1), AMBER);
    }
    b.add('glow', at(new THREE.IcosahedronGeometry(0.13, 1), 0, 0.3, 0), AMBER);
  },
});
