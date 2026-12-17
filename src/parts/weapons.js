// Weapon parts (w-*). Fixed guns fire along their mount dir; turrets carry a rotating head that the
// weapon system animates. Geometry is part-local metres, -Z forward, origin at the centre of the
// footprint box (see api.js).
//
// Turrets: build() draws the base and, unless the builder sets `skipHeads`, the head in its rest pose
// (so palettes and previews show the whole gun). Live ships set `b.skipHeads = true` and let the weapon
// system add an animated head from def.head(b), pivoting at def.headPivot. Turret mounts carry
// data.turret, data.up (the base normal, part-local), data.arc (max degrees between aim and up) and
// data.turn (degrees per second).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { registerPart, getPart, ROT } from './api.js';
import { getSlotMaterials } from './materials.js';
import { WEAPONS } from '../combat/defs.js';

const PI = Math.PI;
// Every geometry handed to a builder is non-indexed and carries only position, normal and uv.
function prep(g) {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') n.deleteAttribute(k);
  if (!n.attributes.uv) n.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n.attributes.position.count * 2), 2));
  return n;
}
// Cylinder along Z: r1 is the front (-Z) radius.
const cylZ = (r1, r2, len, seg = 12, open = false) => new THREE.CylinderGeometry(r1, r2, len, seg, 1, open).rotateX(-PI / 2);
const cylX = (r, len, seg = 10) => new THREE.CylinderGeometry(r, r, len, seg).rotateZ(PI / 2);
const cylY = (r1, r2, len, seg = 16) => new THREE.CylinderGeometry(r1, r2, len, seg);
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const ringZ = (r, t, seg = 16, rs = 5) => new THREE.TorusGeometry(r, t, rs, seg);
// Box with chamfered long edges, extruded along Z and centred.
function chamfer(w, h, d, c = 0.12) {
  const s = new THREE.Shape(), x = w / 2, y = h / 2;
  s.moveTo(-x + c, -y); s.lineTo(x - c, -y); s.lineTo(x, -y + c); s.lineTo(x, y - c); s.lineTo(x - c, y);
  s.lineTo(-x + c, y); s.lineTo(-x, y - c); s.lineTo(-x, -y + c); s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false }).translate(0, 0, -d / 2);
}
// Wedge (tapered box) along Z: front face w1 x h1, back face w2 x h2.
function taper(w1, h1, w2, h2, d) {
  const g = box(1, 1, d), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const front = p.getZ(i) < 0;
    p.setX(i, Math.sign(p.getX(i)) * (front ? w1 : w2) / 2);
    p.setY(i, Math.sign(p.getY(i)) * (front ? h1 : h2) / 2);
  }
  g.computeVertexNormals();
  return g;
}
const at = (g, x, y, z) => g.translate(x, y, z);

// A builder wrapper that offsets everything, so heads can be drawn at their pivot.
function offset(b, x, y, z) { return { add: (slot, g, c) => b.add(slot, g.translate(x, y, z), c), skipHeads: b.skipHeads }; }
const glowOf = id => new THREE.Color(WEAPONS[id].color).multiplyScalar(3);

// ---------- shared pieces ----------
function mountPlate(b, w, d, y) { // bolted base plate
  b.add('dark', prep(at(chamfer(w, 0.16, d, 0.08), 0, y, 0)));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.add('metal', prep(at(cylY(0.07, 0.07, 0.06, 6), sx * (w / 2 - 0.14), y + 0.1, sz * (d / 2 - 0.14))));
}
function fins(b, n, x, y, z0, dz, w, h, d) { // heat-sink fins
  for (let i = 0; i < n; i++) b.add('dark', prep(at(box(w, h, d), x, y, z0 + i * dz)));
}
function turretBase(b, r, y) {
  b.add('dark', prep(at(cylY(r, r * 1.08, 0.34, 20), 0, y, 0)));
  b.add('metal', prep(at(ringZ(r * 0.92, 0.05, 20, 4).rotateX(PI / 2), 0, y + 0.18, 0)));
  b.add('paint', prep(at(cylY(r * 0.78, r * 0.86, 0.16, 20), 0, y + 0.25, 0)));
}

// ---------- heads ----------
function pulseHead(b) {
  b.add('paint', prep(new THREE.SphereGeometry(0.42, 12, 8, 0, PI * 2, 0, PI / 2).scale(1, 0.8, 1.15)));
  b.add('dark', prep(at(cylY(0.44, 0.44, 0.1, 12), 0, -0.02, 0)));
  b.add('metal', prep(at(cylZ(0.09, 0.12, 1.1), 0, 0.12, -0.7)));
  b.add('trim', prep(at(ringZ(0.15, 0.035, 10, 4), 0, 0.12, -0.55)));
  b.add('trim', prep(at(ringZ(0.15, 0.035, 10, 4), 0, 0.12, -0.85)));
  b.add('glow', prep(at(cylZ(0.07, 0.07, 0.06, 8), 0, 0.12, -1.27)), glowOf('pulse'));
  b.add('glass', prep(at(box(0.36, 0.08, 0.16), 0, 0.3, -0.18)));
}
function cannonHead(b) {
  b.add('paint', prep(at(chamfer(1.15, 0.62, 1.2, 0.16), 0, 0.28, 0.08)));
  b.add('dark', prep(at(chamfer(1.25, 0.18, 1.05, 0.06), 0, 0.02, 0.12)));
  for (const s of [-1, 1]) {
    b.add('metal', prep(at(cylZ(0.075, 0.09, 1.5, 8), s * 0.26, 0.3, -1.1)));
    b.add('dark', prep(at(cylZ(0.13, 0.13, 0.55, 8), s * 0.26, 0.3, -0.7)));
    b.add('metal', prep(at(box(0.2, 0.2, 0.18), s * 0.26, 0.3, -1.84)));
    b.add('dark', prep(at(cylX(0.22, 0.18, 12), s * 0.68, 0.24, 0.25)));
  }
  b.add('glass', prep(at(box(0.3, 0.12, 0.08), 0, 0.5, -0.53)));
  b.add('glow', prep(at(box(0.5, 0.04, 0.04), 0, 0.42, -0.53)), glowOf('autocannon'));
}
function flakHead(b) {
  b.add('paint', prep(at(chamfer(1.3, 0.8, 1.1, 0.2), 0, 0.36, 0.05)));
  b.add('trim', prep(at(box(1.34, 0.08, 1.14), 0, 0.12, 0.05)));
  for (const sx of [-1, 1]) for (const sy of [0, 1]) {
    b.add('metal', prep(at(cylZ(0.07, 0.08, 0.9, 8), sx * 0.3, 0.22 + sy * 0.3, -0.85)));
    b.add('dark', prep(at(cylZ(0.11, 0.11, 0.14, 8), sx * 0.3, 0.22 + sy * 0.3, -1.28)));
  }
  // fire-control radar on a mast
  b.add('metal', prep(at(cylY(0.04, 0.04, 0.4, 6), 0.42, 0.95, 0.35)));
  b.add('dark', prep(at(new THREE.SphereGeometry(0.26, 10, 6, 0, PI * 2, 0, PI / 2.6).rotateX(-PI / 2).scale(1, 1, 0.5), 0.42, 1.2, 0.32)));
  b.add('glow', prep(at(new THREE.SphereGeometry(0.05, 6, 4), 0.42, 1.2, 0.2)), glowOf('flak'));
}

// ---------- fixed guns ----------
function buildPulse(b) {
  mountPlate(b, 1.3, 2.4, -0.62);
  b.add('paint', prep(at(chamfer(1.05, 0.8, 1.7, 0.18), 0, -0.1, 0.45)));
  b.add('dark', prep(at(chamfer(0.75, 0.55, 0.5, 0.12), 0, -0.1, 1.4)));
  fins(b, 4, 0.6, -0.1, 0.0, 0.26, 0.16, 0.62, 0.08);
  fins(b, 4, -0.6, -0.1, 0.0, 0.26, 0.16, 0.62, 0.08);
  b.add('metal', prep(at(cylZ(0.15, 0.19, 1.6, 12), 0, -0.05, -1.0)));
  for (const z of [-0.55, -0.95, -1.35]) b.add('trim', prep(at(ringZ(0.23, 0.045, 14, 4), 0, -0.05, z)));
  b.add('dark', prep(at(cylZ(0.24, 0.2, 0.25, 12), 0, -0.05, -1.68)));
  b.add('glow', prep(at(cylZ(0.12, 0.12, 0.05, 10), 0, -0.05, -1.81)), glowOf('pulse'));
  b.add('glow', prep(at(box(0.08, 0.08, 1.2), 0, 0.33, 0.45)), glowOf('pulse')); // power conduit
  b.add('metal', prep(at(cylZ(0.09, 0.09, 1.0, 8), 0.3, 0.32, 0.6)));
}
function buildCannon(b) {
  mountPlate(b, 1.3, 2.4, -0.62);
  b.add('paint', prep(at(chamfer(0.9, 0.85, 1.6, 0.16), 0, -0.1, 0.55)));
  b.add('dark', prep(at(cylX(0.38, 0.32, 14), 0.62, -0.08, 0.7)));              // ammo drum
  b.add('metal', prep(at(cylX(0.2, 0.36, 10), 0.62, -0.08, 0.7)));
  b.add('dark', prep(at(box(0.5, 0.18, 0.3), 0.3, -0.05, 0.2)));                  // feed chute
  b.add('metal', prep(at(cylZ(0.1, 0.12, 2.0, 10), 0, 0.0, -0.95)));             // barrel
  b.add('dark', prep(at(cylZ(0.18, 0.18, 0.9, 10, true), 0, 0.0, -0.55)));       // perforated jacket
  for (const z of [-0.2, -0.45, -0.7, -0.95]) b.add('dark', prep(at(ringZ(0.18, 0.03, 10, 3), 0, 0, z)));
  b.add('metal', prep(at(chamfer(0.3, 0.26, 0.3, 0.06), 0, 0.0, -1.9)));        // muzzle brake
  b.add('dark', prep(at(box(0.36, 0.06, 0.08), 0, 0.0, -1.86)));
  b.add('glow', prep(at(box(0.04, 0.12, 0.5), -0.46, 0.05, 0.6)), glowOf('autocannon'));
}
function buildRail(b) {
  mountPlate(b, 1.3, 3.8, -0.62);
  b.add('paint', prep(at(chamfer(1.1, 0.8, 1.4, 0.18), 0, -0.12, 1.4)));            // breech
  for (const s of [-1, 1]) {
    b.add('metal', prep(at(taper(0.16, 0.38, 0.2, 0.5, 3.4), s * 0.22, 0.0, -0.75))); // rails
    b.add('dark', prep(at(box(0.08, 0.1, 3.2), s * 0.35, 0.0, -0.75)));
    b.add('dark', prep(at(chamfer(0.3, 0.5, 1.1, 0.06), s * 0.6, -0.12, 1.3)));   // capacitor banks
    b.add('glow', prep(at(box(0.04, 0.3, 0.9), s * 0.76, -0.12, 1.3)), glowOf('railgun'));
  }
  for (let i = 0; i < 6; i++) b.add('trim', prep(at(box(0.72, 0.62, 0.1), 0, 0, -0.1 - i * 0.42).translate(0, 0, 0)));
  for (let i = 0; i < 6; i++) b.add('dark', prep(at(box(0.38, 0.3, 0.12), 0, 0, -0.1 - i * 0.42)));
  b.add('glow', prep(at(box(0.06, 0.06, 3.0), 0, 0, -0.7)), glowOf('railgun'));     // field between the rails
  b.add('metal', prep(at(cylZ(0.12, 0.12, 0.9, 8), 0, 0.38, 1.4)));
}
function buildMissilePod(b) {
  mountPlate(b, 2.6, 2.6, -0.62);
  b.add('paint', prep(at(chamfer(2.5, 1.0, 2.3, 0.22), 0, -0.04, 0.12)));
  b.add('dark', prep(at(box(2.3, 0.9, 0.12), 0, -0.04, -1.04)));
  for (let ix = 0; ix < 3; ix++) for (let iy = 0; iy < 2; iy++) {
    const x = (ix - 1) * 0.74, y = -0.04 + (iy - 0.5) * 0.44;
    b.add('metal', prep(at(cylZ(0.19, 0.19, 0.16, 10), x, y, -1.12)));
    b.add('trim', prep(at(cylZ(0.02, 0.15, 0.3, 8), x, y, -1.05)));               // warhead tips in the tubes
    b.add('glow', prep(at(cylZ(0.04, 0.04, 0.02, 6), x, y, -1.21)), glowOf('missile'));
  }
  for (const s of [-1, 1]) {
    b.add('trim', prep(at(box(0.06, 0.8, 2.0), s * 1.28, -0.04, 0.2)));
    b.add('dark', prep(at(cylX(0.16, 0.3, 10), s * 1.35, -0.04, 0.9)));          // hinge
  }
  b.add('glass', prep(at(box(0.5, 0.1, 0.36), 0.7, 0.48, 0.7)));
}
function buildTorpedo(b) {
  mountPlate(b, 1.3, 4.0, -0.62);
  b.add('paint', prep(at(cylZ(0.58, 0.62, 3.6, 16), 0, -0.05, -0.1)));
  for (const z of [-1.5, -0.6, 0.3, 1.2]) b.add('dark', prep(at(ringZ(0.63, 0.06, 18, 4), 0, -0.05, z)));
  b.add('dark', prep(at(cylZ(0.48, 0.48, 0.2, 16, true), 0, -0.05, -1.95)));
  b.add('trim', prep(at(cylZ(0.0, 0.42, 0.6, 12), 0, -0.05, -1.75)));                  // torpedo nose in the tube
  b.add('glow', prep(at(ringZ(0.3, 0.05, 12, 4), 0, -0.05, -1.68)), glowOf('torpedo'));
  b.add('metal', prep(at(chamfer(1.0, 1.0, 0.8, 0.2), 0, -0.05, 1.75)));                // breech
  for (const s of [-1, 1]) b.add('dark', prep(at(box(0.14, 0.9, 1.0), s * 0.62, -0.05, 1.6)));
  b.add('glow', prep(at(box(0.08, 0.08, 0.6), 0, 0.53, 1.75)), glowOf('torpedo'));
}
function buildPlasma(b) {
  mountPlate(b, 1.3, 2.4, -0.62);
  b.add('dark', prep(at(chamfer(0.95, 0.7, 1.0, 0.14), 0, -0.15, 0.95)));
  b.add('glow', prep(at(new THREE.SphereGeometry(0.34, 12, 8), 0, 0.02, 0.15)), glowOf('plasma'));    // containment core
  for (let i = 0; i < 3; i++) b.add('metal', prep(at(ringZ(0.42, 0.06, 16, 4).rotateY(i * PI / 3), 0, 0.02, 0.15)));
  b.add('paint', prep(at(chamfer(0.9, 0.24, 0.9, 0.08), 0, -0.36, 0.15)));
  b.add('metal', prep(at(cylZ(0.2, 0.24, 1.1, 12), 0, 0.02, -0.85)));
  for (const z of [-0.55, -0.85, -1.15]) b.add('trim', prep(at(ringZ(0.3, 0.07, 14, 4), 0, 0.02, z)));
  b.add('dark', prep(at(cylZ(0.3, 0.26, 0.3, 12, true), 0, 0.02, -1.5)));
  b.add('glow', prep(at(cylZ(0.17, 0.17, 0.04, 10), 0, 0.02, -1.4)), glowOf('plasma'));
  fins(b, 3, 0.5, -0.15, 0.7, 0.22, 0.14, 0.5, 0.07);
  fins(b, 3, -0.5, -0.15, 0.7, 0.22, 0.14, 0.5, 0.07);
}
function buildMiningBeam(b) {
  mountPlate(b, 1.3, 2.4, -0.62);
  b.add('paint', prep(at(cylZ(0.46, 0.5, 1.6, 14), 0, -0.05, 0.4)));
  fins(b, 5, 0, -0.05, 0.0, 0.22, 1.15, 1.15, 0.05);
  b.add('metal', prep(at(cylZ(0.34, 0.44, 0.7, 14), 0, -0.05, -0.75)));
  b.add('dark', prep(at(cylZ(0.38, 0.38, 0.2, 14, true), 0, -0.05, -1.15)));
  b.add('glass', prep(at(new THREE.SphereGeometry(0.33, 14, 6, 0, PI * 2, 0, PI / 3).rotateX(-PI / 2), 0, -0.05, -0.95)));
  b.add('glow', prep(at(ringZ(0.3, 0.035, 16, 4), 0, -0.05, -1.08)), glowOf('mining'));
  b.add('trim', prep(at(box(0.18, 0.12, 1.2), 0, 0.52, 0.4)));
}
function buildNova(b) {
  // capital projector: a reactor sphere held in three gimbal rings, three converging prongs, a reactor block behind
  const C = glowOf('nova');
  b.add('dark', prep(at(chamfer(4.2, 0.4, 5.6, 0.3), 0, -2.0, 0.2)));
  b.add('paint', prep(at(chamfer(3.6, 3.0, 2.0, 0.5), 0, -0.4, 2.0)));                 // reactor block
  fins(b, 6, 0, -0.4, 1.1, 0.34, 4.0, 0.12, 0.16);
  b.add('glow', prep(at(new THREE.IcosahedronGeometry(1.05, 2), 0, 0, -0.6)), C);         // core
  b.add('glass', prep(at(new THREE.IcosahedronGeometry(1.25, 1), 0, 0, -0.6)));
  for (let i = 0; i < 3; i++) b.add('trim', prep(at(ringZ(1.6 + i * 0.22, 0.09, 28, 5).rotateY(i * 0.7).rotateX(i * 0.9), 0, 0, -0.6)));
  for (let i = 0; i < 3; i++) {
    const a = i / 3 * PI * 2 + PI / 2, x = Math.cos(a) * 1.55, y = Math.sin(a) * 1.55;
    const g = taper(0.28, 0.28, 0.7, 0.6, 3.6).rotateX(Math.sin(a) * 0.32).rotateY(-Math.cos(a) * 0.32);
    b.add('paint', prep(at(g, x * 0.75, y * 0.75 - 0.2, -2.6)));
    b.add('glow', prep(at(box(0.1, 0.1, 1.2).rotateX(Math.sin(a) * 0.32).rotateY(-Math.cos(a) * 0.32), x * 0.55, y * 0.55 - 0.2, -3.9)), C);
  }
  for (const s of [-1, 1]) {
    b.add('metal', prep(at(cylZ(0.18, 0.18, 3.4, 8), s * 1.55, -1.5, 0.4)));               // coolant lines
    b.add('dark', prep(at(cylX(0.5, 0.6, 12), s * 2.0, -0.4, 2.0)));
  }
}

// ---------- registry ----------
const up = [0, 1, 0];
const PARTS = [
  { id: 'w-mining-beam', name: 'Mining beam', weapon: 'mining', size: [1, 1, 2], mass: 1.6, hp: 30, tier: 1,
    cost: { iron: 6, copper: 4, crystal: 2 }, build: buildMiningBeam, muzzle: [0, -0.05, -1.25],
    desc: 'Continuous cutting beam. Mines ore, and burns hulls at short range.' },
  { id: 'w-pulse', name: 'Pulse laser', weapon: 'pulse', size: [1, 1, 2], mass: 1.4, hp: 30, tier: 1,
    cost: { iron: 6, copper: 6, crystal: 1 }, build: buildPulse, muzzle: [0, -0.05, -1.85],
    desc: 'Rapid energy bolts. Strong against shields.' },
  { id: 'w-autocannon', name: 'Autocannon', weapon: 'autocannon', size: [1, 1, 2], mass: 1.8, hp: 40, tier: 1,
    cost: { iron: 10, titanium: 4 }, build: buildCannon, muzzle: [0, 0, -2.05],
    desc: 'Fast kinetic tracers. Shreds bare hulls, needs almost no power.' },
  { id: 'w-railgun', name: 'Railgun', weapon: 'railgun', size: [1, 1, 3], mass: 3.2, hp: 50, tier: 3,
    cost: { titanium: 14, plates: 4, optics: 2, cores: 1 }, build: buildRail, muzzle: [0, 0, -2.45],
    desc: 'Hold to charge, then a hypersonic slug that pierces several targets.' },
  { id: 'w-missile-pod', name: 'Missile pod', weapon: 'missile', size: [2, 1, 2], mass: 2.6, hp: 45, tier: 2,
    cost: { iron: 8, titanium: 6, circuits: 3 }, build: buildMissilePod, muzzle: [0, -0.04, -1.25],
    desc: 'Lock-on homing missiles. 12 rounds, refilled when docked.' },
  { id: 'w-torpedo', name: 'Torpedo tube', weapon: 'torpedo', size: [1, 1, 3], mass: 3.6, hp: 60, tier: 3,
    cost: { titanium: 12, plates: 4, circuits: 4, helium3: 3 }, build: buildTorpedo, muzzle: [0, -0.05, -2.2],
    desc: 'Slow, heavy guided warhead with a wide blast. Can be shot down.' },
  { id: 'w-plasma', name: 'Plasma cannon', weapon: 'plasma', size: [1, 1, 2], mass: 2.4, hp: 40, tier: 3,
    cost: { copper: 10, crystal: 4, optics: 2, cores: 1 }, build: buildPlasma, muzzle: [0, 0.02, -1.7],
    desc: 'Slow, heavy plasma globs that splash on impact.' },
  { id: 'w-pulse-t', name: 'Pulse turret', weapon: 'pulse', size: [1, 1, 1], mass: 1.6, hp: 30, tier: 2, turret: { arc: 100, turn: 200 },
    cost: { iron: 8, copper: 8, circuits: 2 }, headPivot: [0, -0.18, 0], head: pulseHead, base: b => turretBase(b, 0.5, -0.55),
    muzzle: [0, 0.12, -1.3], desc: 'Self-aiming pulse laser. Tracks the locked or nearest hostile.' },
  { id: 'w-autocannon-t', name: 'Cannon turret', weapon: 'autocannon', size: [2, 1, 2], mass: 3, hp: 60, tier: 2, turret: { arc: 100, turn: 150 },
    cost: { iron: 14, titanium: 8, circuits: 2 }, headPivot: [0, -0.32, 0], head: cannonHead, base: b => turretBase(b, 0.95, -0.6),
    muzzle: [0, 0.3, -1.95], desc: 'Twin-barrel kinetic turret.' },
  { id: 'w-flak', name: 'Flak turret', weapon: 'flak', size: [2, 1, 2], mass: 3, hp: 55, tier: 2, turret: { arc: 100, turn: 260 },
    cost: { iron: 12, titanium: 6, circuits: 3, optics: 1 }, headPivot: [0, -0.32, 0], head: flakHead, base: b => turretBase(b, 0.95, -0.6),
    muzzle: [0, 0.37, -1.35], desc: 'Point defense. Fires proximity shells at incoming missiles and torpedoes on its own.' },
  { id: 'w-nova', name: 'Nova charge', weapon: 'nova', size: [3, 3, 4], mass: 22, hp: 260, tier: 4,
    cost: { iridium: 20, plates: 16, cores: 6, exotic: 4 }, build: buildNova, muzzle: [0, 0, -4.4],
    desc: 'Capital weapon. A long charge, then a slow orb that detonates into a vast shockwave.' },
];

for (const p of PARTS) {
  const turret = !!p.turret;
  const build = turret ? b => { p.base(b); if (!b.skipHeads) p.head(offset(b, ...p.headPivot)); } : p.build;
  const data = turret
    ? { weapon: p.weapon, turret: true, up, arc: p.turret.arc, turn: p.turret.turn, muzzle: p.muzzle }
    : { weapon: p.weapon, muzzle: p.muzzle };
  registerPart({
    id: p.id, name: p.name, category: 'weapon', size: p.size, mass: p.mass, hp: p.hp, cost: p.cost, tier: p.tier,
    stats: { power: -(WEAPONS[p.weapon].energy || 0) }, desc: p.desc, build,
    // Fixed guns: the mount sits at the muzzle. Turrets: at the head pivot, with the muzzle offset in data.
    mounts: [{ kind: 'weapon', pos: turret ? p.headPivot : p.muzzle, dir: [0, 0, -1], data }],
    ...(turret ? { head: p.head, headPivot: p.headPivot } : {}),
  });
}
export const WEAPON_PARTS = PARTS.map(p => p.id);

// ---------- standalone rendering (legacy ships, enemies, previews) ----------
// Collects a builder's geometry per slot and merges it into one mesh per slot.
export function collect(fn, { paint = '#c9ced6', skipHeads = false } = {}) {
  const per = {};
  const paintCol = new THREE.Color(paint);
  const b = {
    skipHeads,
    add(slot, g, color) {
      g = prep(g);
      const c = slot === 'glow' ? new THREE.Color(color ?? '#ffffff') : slot === 'paint' ? (color ? new THREE.Color(color) : paintCol) : new THREE.Color(1, 1, 1);
      const n = g.attributes.position.count, a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
      (per[slot] ||= []).push(g);
    },
  };
  fn(b);
  const out = {};
  for (const k in per) out[k] = mergeGeometries(per[k]);
  return out;
}
const geoCache = new Map();
function meshesFor(key, fn, opts) {
  let geos = geoCache.get(key);
  if (!geos) { geos = collect(fn, opts); geoCache.set(key, geos); }
  const mats = getSlotMaterials(), g = new THREE.Group();
  for (const k in geos) g.add(new THREE.Mesh(geos[k], mats[k]));
  return g;
}
// A ready-to-add Group for a weapon part. Turrets return { group, head } with the head as a child pivot.
export function weaponObject(id, paint = '#c9ced6') {
  const def = getPart(id);
  if (!def) return null;
  const group = meshesFor(id + '|' + paint, def.build, { paint, skipHeads: true });
  let head = null;
  if (def.head) {
    head = meshesFor(id + '|head|' + paint, def.head, { paint });
    head.position.fromArray(def.headPivot);
    group.add(head);
  }
  return { group, head };
}
export function triangleCount(id) {
  const geos = collect(getPart(id).build);
  let n = 0;
  for (const k in geos) n += geos[k].attributes.position.count / 3;
  return n;
}
export { ROT };
