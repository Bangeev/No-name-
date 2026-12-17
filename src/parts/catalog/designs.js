// Example blueprints built only from catalog parts, as plain data: { part, cell: [x, y, z], rot, paint }.
// cell is the anchor (min corner of the rotated footprint) on the ship grid; rot indexes ROT in api.js;
// paint indexes the design's paints list. Ships fly toward -Z.
import * as THREE from 'three';
import { ROT } from '../api.js';

// Orientation index that turns the part's local +Y to `up` and local -Z to `fwd` (axis vectors).
export function rotFor(up = [0, 1, 0], fwd = [0, 0, -1]) {
  const U = new THREE.Vector3(...up), F = new THREE.Vector3(...fwd);
  const i = ROT.findIndex(q => new THREE.Vector3(0, 1, 0).applyQuaternion(q).distanceTo(U) < 1e-3 && new THREE.Vector3(0, 0, -1).applyQuaternion(q).distanceTo(F) < 1e-3);
  if (i < 0) throw new Error('no rotation for up ' + up + ' fwd ' + fwd);
  return i;
}

const P = (part, x, y, z, paint = 0, rot = 0) => ({ part, cell: [x, y, z], rot, paint });

// ---------- light fighter ----------
const fighter = [
  P('ck-canopy', 0, 0, -3),
  P('arm-block', 0, 0, -1), P('arm-block', 0, 0, 0),
  P('eng-s', 0, 0, 1, 1),
  P('eng-micro', 1, 0, 1, 1), P('eng-micro', -1, 0, 1, 1),
  P('wing-delta-s-r', 1, 0, -1), P('wing-delta-s-l', -2, 0, -1),
  P('wing-fin', 0, 1, 0, 1),
  P('eng-rcs', 0, 1, -1, 1),
  P('arm-panel', 0, -1, -1, 1, rotFor([0, -1, 0], [0, 0, -1])),
  P('pwr-rtg', 0, -1, 0, 1, rotFor([0, -1, 0], [0, 0, -1])),
];

// ---------- mining hauler ----------
const hauler = [
  P('ck-cab', -1, 0, -5),
  P('cargo-box-l', -1, 0, -3), P('cargo-box-l', -1, 0, 0),
  P('cargo-hopper', -1, 2, -3, 1), P('cargo-hopper', -1, 2, -1, 1),
  P('cargo-tank', 1, 0, -3, 1), P('cargo-tank', -3, 0, -3, 1),
  P('pwr-fusion-s', -1, 0, 3, 1),
  P('pwr-radiator', -1, 2, 3, 1), P('pwr-radiator', 0, 2, 3, 1),
  P('eng-m', -1, 0, 5),
  P('eng-s', 1, 0, 3), P('eng-s', -2, 0, 3),
  P('ut-gear', -1, -1, -5, 1), P('ut-gear', 0, -1, -5, 1), P('ut-gear', -1, -1, 1, 1), P('ut-gear', 0, -1, 1, 1),
  P('ut-tractor', 0, -1, -3, 1),
  P('ut-antenna', 0, 2, -4, 1),
  P('deco-flood', -1, 2, -5, 1),
  P('cargo-box-s', 1, 0, 0, 1), P('cargo-box-s', -2, 0, 0, 1), P('cargo-box-s', 1, 1, 0, 0), P('cargo-box-s', -2, 1, 0, 0),
];

// ---------- capital frigate ----------
const frigate = [];
{
  const add = (...a) => frigate.push(P(...a));
  // armoured keel 3 x 3 cells, z -10 .. 5
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -10; z <= 5; z++) add('arm-block', x, y, z, 0);
  // stepped prow
  for (let x = -1; x <= 1; x++) {
    add('arm-slope-l', x, 1, -12, 0);
    add('arm-block', x, 0, -11, 0); add('arm-slope', x, 0, -12, 0);
    add('arm-slope', x, -1, -11, 0);
  }
  // flanks: cargo modules, sloped bows, reactors and side drives
  for (const s of [1, -1]) {
    const fx = s > 0 ? 2 : -3;
    for (const z of [-8, -5, -2]) add('cargo-box-l', fx, 0, z, 1);
    for (const dx of [0, 1]) for (const y of [0, 1]) add('arm-slope-l', fx + dx, y, -10, 0);
    add('pwr-fusion-l', s > 0 ? 2 : -4, -1, 1, 1);
    add('eng-l', s > 0 ? 2 : -4, -1, 4, 0);
    add(s > 0 ? 'deco-nav-g' : 'deco-nav-r', s > 0 ? 3 : -3, 2, -7, 0);
  }
  // main drive and tail
  add('eng-capital', -1, -1, 6, 0);
  add('wing-fin', 0, 2, 6, 2);
  // superstructure along the top of the keel (y = 2)
  add('ut-clamp', -1, 2, -10, 1);
  add('ut-scanner', -1, 2, -8, 1);
  add('deco-greeble-l', -1, 2, -6, 1);
  add('deco-plate', -1, 2, -4, 1);
  add('ck-tower', -1, 2, -3, 0);
  add('deco-vents', -1, 2, 0, 1);
  add('deco-greeble', 0, 2, 0, 1);
  add('ut-dish', -1, 2, 1, 1);
  add('ut-antenna', 1, 2, 2, 1);
  for (let z = -10; z <= -5; z++) add('deco-strip', 1, 2, z, 2);
  // belly: hangar door, clamps and gear
  add('ut-hangar', -2, -2, -6, 1, rotFor([0, 0, -1], [0, -1, 0]));
  for (const z of [-9, 2]) for (const x of [-1, 1]) add('ut-gear', x, -2, z, 1);
}

export const DESIGNS = [
  { id: 'kestrel', name: 'Kestrel light fighter', desc: 'Single-seat interceptor: canopy nose, delta wings, three drives.', paints: ['#3466c2', '#d9dde2'], parts: fighter },
  { id: 'mule', name: 'Mule mining hauler', desc: 'Ore hoppers, gas tanks and a tractor emitter on a cargo spine.', paints: ['#d9962e', '#3a414b'], parts: hauler },
  { id: 'vigil', name: 'Vigil-class frigate', desc: 'Armoured keel, twin tokamaks, capital drive and a command tower.', paints: ['#5a6270', '#d9dde2', '#b8323c'], parts: frigate },
];
