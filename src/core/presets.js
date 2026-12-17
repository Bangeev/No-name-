// Built-in designs: the starter ship and five blueprint-book presets made from core parts, plus the
// catalog's example ships.
import * as THREE from 'three';
import { getPart } from '../parts/api.js';
import { DESIGNS } from '../parts/catalog/index.js';
import { PAINTS } from './mesh.js';
import { rotSize, footprint, key, turn, mirrorPart, rot } from './grid.js';

// Rotation from world quarter turns applied in order, e.g. R('roll', 'yaw').
export const R = (...ops) => ops.reduce((r, a) => turn(r, a), 0);
// Rotation that points part-local direction `from` along `to`.
export const aim = (from, to) => { for (let r = 0; r < 24; r++) { const v = rot(from, r); if (v[0] === to[0] && v[1] === to[1] && v[2] === to[2]) return r; } return 0; };

function builder() {
  const list = [], occ = new Set();
  const put = (id, c, r, p) => {
    const def = getPart(id);
    if (!def) return false;
    const cells = footprint(c, rotSize(def.size, r)).map(x => key(...x));
    if (cells.some(k => occ.has(k))) return false;
    cells.forEach(k => occ.add(k));
    list.push({ id, c: [...c], r, p });
    return true;
  };
  const b = {
    list,
    // adds the part and its X mirror image
    add(id, c, r = 0, p = 0) {
      put(id, c, r, p);
      const m = mirrorPart({ id, c, r });
      if (m && !(m.id === id && m.c[0] === c[0] && m.c[1] === c[1] && m.c[2] === c[2] && m.r === r)) put(m.id, m.c, m.r, p);
      return b;
    },
    one(id, c, r = 0, p = 0) { put(id, c, r, p); return b; },
    // box of parts (inclusive ranges), mirrored
    fill(id, [x0, x1], [y0, y1], [z0, z1], r = 0, p = 0) {
      const def = getPart(id), rs = rotSize(def.size, r);
      for (let x = x0; x <= x1; x += rs[0]) for (let y = y0; y <= y1; y += rs[1]) for (let z = z0; z <= z1; z += rs[2]) b.add(id, [x, y, z], r, p);
      return b;
    },
  };
  return b;
}
// Rotation that maps local a1 -> b1 and a2 -> b2.
const aim2 = (a1, b1, a2, b2) => { for (let r = 0; r < 24; r++) { const u = rot(a1, r), v = rot(a2, r); if (u.every((x, i) => x === b1[i]) && v.every((x, i) => x === b2[i])) return r; } return 0; };
const Y180 = () => R('yaw', 'yaw'), ROLL90 = () => R('roll'), FLIP = () => R('roll', 'roll');
const toSide = s => aim([0, 0, -1], [s, 0, 0]); // wedge low edge facing +x (s=1) or -x
const lightOn = dir => aim([0, -1, 0], dir);    // light whose base sits on the given side

// Starter: a compact single-seat miner. Tuned to fly like the original ship.
export function starterDesign() {
  const b = builder();
  b.one('core-cockpit', [0, 0, -2]).one('core-mining-laser', [0, 0, -3]).one('w-pulse', [0, -1, -3])
    .add('core-slope', [1, 0, -3])
    .fill('core-cube', [1, 1], [0, 0], [-2, 2])
    .one('core-cube', [0, 0, -1], 0, 1).one('core-cube', [0, 0, 0], 0, 1).one('core-cube', [0, 0, 1], 0, 1).one('core-cube', [0, 0, 2], 0, 1)
    .add('core-slope-half', [1, 1, -2]).add('core-slope', [1, 1, -1]).add('core-shield', [1, 1, 0]).add('core-cube', [1, 1, 1]).add('core-slope', [1, 1, 2], Y180())
    .one('core-slope-half', [0, 1, -1], 0, 1).one('core-cube', [0, 1, 0], 0, 1)
    .fill('core-cargo', [1, 1], [-1, -1], [0, 1])
    .add('core-slope', [1, -1, -1], FLIP())
    .add('core-thruster', [1, 0, 3])
    .one('core-slope', [0, 0, 3], Y180(), 1)
    .add('core-fin', [2, 0, -1]).add('core-fin', [3, 0, 0]).add('core-fin', [4, 0, 1]).add('core-fin', [5, 0, 2], 0, 2)
    .add('core-plate', [2, 0, 0]).add('core-plate', [2, 0, 1]).add('core-plate', [2, 0, 2]).add('core-plate', [3, 0, 1]).add('core-plate', [3, 0, 2]).add('core-plate', [4, 0, 2], 0, 2)
    .one('core-fin', [0, 1, 1], ROLL90(), 2).one('core-plate', [0, 1, 2], ROLL90(), 2).one('core-fin', [0, 2, 2], ROLL90(), 2)
    .one('core-light', [6, 0, 2], lightOn([-1, 0, 0]), 5).one('core-light', [-6, 0, 2], lightOn([1, 0, 0]), 2);
  return b.list;
}

function interceptor() {
  const b = builder();
  b.one('core-round-2', [0, 0, -6], 0, 3).one('core-cube-2', [0, 0, -4], 0, 1).one('core-cockpit', [0, 0, -2], 0, 0)
    .one('core-mining-laser', [0, -1, -4])
    .one('core-cube', [0, 0, -1], 0, 1).one('core-cube-2', [0, 0, 0], 0, 3).one('core-thruster', [0, 0, 2])
    .add('core-slope-2', [1, 0, -4], 0, 3).add('core-cube-2', [1, 0, -2], 0, 0).add('core-cube-2', [1, 0, 0], 0, 3)
    .add('core-thruster', [1, 0, 2])
    .add('core-slope-half', [1, 1, -1], 0, 1).add('core-shield', [1, 1, 0]).add('core-slope', [1, 1, 1], Y180(), 1)
    .add('core-cargo', [1, -1, 0])
    .add('core-plate', [2, 0, -1], 0, 0).add('core-plate-2', [2, 0, 0], 0, 3).add('core-fin', [4, 0, 0], 0, 3).add('core-fin', [4, 0, 1], 0, 3).add('core-fin', [5, 0, 1], 0, 2)
    .add('core-fin', [2, 0, -2], 0, 0)
    .one('core-fin', [0, 1, 1], ROLL90(), 3).one('core-light', [6, 0, 1], lightOn([-1, 0, 0]), 5).one('core-light', [-6, 0, 1], lightOn([1, 0, 0]), 2);
  return b.list;
}

function miner() {
  const b = builder();
  b.one('core-cockpit', [0, 1, -3], 0, 4).one('core-generator', [0, -1, 2])
    .fill('core-mining-laser', [1, 1], [-1, 0], [-4, -4])
    .one('core-cube', [0, 0, -4], 0, 1).one('core-cube', [0, -1, -4], 0, 1)
    .fill('core-cube', [0, 1], [-1, 0], [-3, 3], 0, 4)
    .one('core-cube', [0, 1, -2], 0, 4).add('core-round', [1, 1, -3], 0, 4).add('core-cube', [1, 1, -2], 0, 4)
    .fill('core-cargo', [2, 2], [-1, 0], [-2, 3])
    .add('core-round', [2, 1, -2], toSide(1), 1).fill('core-slope', [2, 2], [1, 1], [-1, 3], toSide(1), 1)
    .fill('core-cube', [1, 1], [1, 1], [-1, 3], 0, 1).fill('core-cube', [0, 0], [1, 1], [-1, 3], 0, 1)
    .add('core-shield', [1, 2, 0]).add('core-shield', [1, 2, 2])
    .add('core-slope', [2, 0, -3], 0, 4).add('core-slope', [2, -1, -3], 0, 4)
    .fill('core-thruster', [0, 1], [-1, 0], [4, 4])
    .fill('core-cube', [2, 2], [-1, 0], [4, 4], 0, 1).add('core-slope', [3, 0, 3], toSide(1), 1)
    .add('core-fin', [3, -1, 2], 0, 4).add('core-fin', [3, -1, 3], 0, 4)
    .one('core-light', [3, -1, 0], lightOn([-1, 0, 0]), 5).one('core-light', [-3, -1, 0], lightOn([1, 0, 0]), 2);
  return b.list;
}

function hauler() {
  const b = builder();
  b.one('core-cockpit', [0, 1, -9], 0, 6).one('core-mining-laser', [0, 0, -10])
    .one('core-round-2', [0, 1, -11], 0, 6).fill('core-cube', [0, 1], [0, 0], [-9, -8], 0, 6).one('core-cube', [0, 1, -8], 0, 1)
    .add('core-slope', [1, 0, -10], 0, 6).add('core-round', [1, 1, -9], 0, 6)
    // spine of struts carrying two rows of containers each side
    .fill('core-beam-2', [0, 0], [0, 0], [-7, 6], 0, 1)
    .fill('core-cargo', [1, 2], [-1, 0], [-7, 5])
    .fill('core-plate-2', [1, 1], [1, 1], [-7, 4], 0, 6)
    .fill('core-cube', [0, 2], [0, 0], [7, 7], 0, 1)
    .fill('core-thruster', [0, 2], [0, 0], [8, 8])
    .add('core-shield', [1, 2, 1]).add('core-fin', [3, 0, 6], 0, 6).add('core-fin', [3, 0, 7], 0, 6)
    .one('core-light', [3, 1, -7], lightOn([-1, 0, 0]), 5).one('core-light', [-3, 1, -7], lightOn([1, 0, 0]), 2);
  return b.list;
}

function gunship() {
  const b = builder();
  b.one('core-cockpit', [0, 1, -1], 0, 1).one('core-generator', [0, -1, 1])
    .fill('core-armor', [0, 1], [-1, 0], [-3, 3], 0, 1)
    .add('core-armor-slope', [0, 1, -3], 0, 1).one('core-armor-slope', [0, 1, -2], 0, 1)
    .add('core-armor-slope', [1, 1, -2], 0, 1).add('core-armor', [1, 1, -1], 0, 1).fill('core-armor', [1, 1], [1, 1], [0, 3], 0, 1)
    .fill('core-mining-laser', [2, 2], [-1, 0], [-3, -3])
    .fill('core-armor', [2, 2], [-1, 0], [-2, 2], 0, 1)
    .add('core-armor-slope', [2, 1, -2], toSide(1), 1).fill('core-armor-slope', [2, 2], [1, 1], [-1, 2], toSide(1), 1)
    .add('core-armor-slope', [1, -2, -3], FLIP(), 1).fill('core-armor', [1, 1], [-2, -2], [-2, 2], 0, 2)
    .add('core-shield', [1, 2, 1]).add('core-shield', [1, 2, 2])
    .one('core-armor', [0, 2, 1], 0, 2).one('core-armor', [0, 2, 2], 0, 2).one('core-fin', [0, 3, 2], ROLL90(), 2)
    .fill('core-thruster', [0, 2], [-1, 0], [4, 4])
    .add('core-fin', [3, 0, 1], 0, 2).add('core-fin', [3, 0, 2], 0, 2)
    .one('core-light', [3, -1, 0], lightOn([-1, 0, 0]), 5).one('core-light', [-3, -1, 0], lightOn([1, 0, 0]), 2);
  return b.list;
}

function frigate() {
  const b = builder();
  const roundOut = aim2([0, 0, -1], [1, 0, 0], [0, 1, 0], [0, 1, 0]);   // rounded top edge facing +x
  const roundLow = aim2([0, 0, -1], [1, 0, 0], [0, 1, 0], [0, -1, 0]);  // rounded bottom edge facing +x
  b.one('core-generator', [0, 0, -2]).one('core-generator', [0, 0, 2]).one('core-generator', [0, 0, 6]).one('core-generator', [0, 0, 10])
    .fill('core-cube-2', [0, 2], [-1, 2], [-13, 12], 0, 0)
    .fill('core-cube-2', [0, 2], [3, 3], [-9, 12], 0, 1)
    .fill('core-slope-2', [0, 2], [3, 3], [-11, -10], 0, 1)
    .fill('core-slope-2', [0, 2], [2, 2], [-15, -14], 0, 0)
    .fill('core-cube-2', [0, 2], [0, 1], [-15, -14], 0, 6)
    .fill('core-slope-2', [0, 2], [-1, -1], [-15, -14], FLIP(), 0)
    .add('core-mining-laser', [1, 1, -16]).add('core-mining-laser', [2, 0, -16])
    .fill('core-armor', [3, 3], [0, 2], [-11, 12], 0, 1)
    .fill('core-round', [3, 3], [3, 3], [-9, 12], roundOut, 1).fill('core-round', [3, 3], [-1, -1], [-11, 12], roundLow, 1)
    .fill('core-slope', [3, 3], [0, 2], [-12, -12], 0, 1)
    .fill('core-cargo', [4, 4], [0, 1], [-6, 5])
    .fill('core-slope', [4, 4], [2, 2], [-6, 5], toSide(1), 6).add('core-slope', [4, 0, -7], 0, 6).add('core-slope', [4, 1, -7], 0, 6)
    // superstructure and bridge
    .fill('core-cube', [0, 1], [4, 4], [-6, 2], 0, 1).fill('core-slope', [0, 1], [4, 4], [-7, -7], 0, 1)
    .one('core-cockpit', [0, 5, -5], 0, 6).one('core-slope-half', [0, 5, -6], 0, 1).add('core-slope', [1, 5, -5], toSide(1), 1)
    .fill('core-cube', [0, 1], [5, 5], [-4, -1], 0, 6).fill('core-slope', [0, 1], [5, 5], [0, 0], Y180(), 6)
    .fill('core-shield', [2, 2], [4, 4], [-4, 4])
    .one('core-fin', [0, 4, 9], ROLL90(), 2).one('core-plate', [0, 4, 10], ROLL90(), 2).one('core-plate', [0, 4, 11], ROLL90(), 2).one('core-fin', [0, 5, 10], ROLL90(), 2).one('core-plate', [0, 5, 11], ROLL90(), 2).one('core-fin', [0, 6, 11], ROLL90(), 2)
    .fill('core-thruster', [0, 2], [-1, 3], [13, 13])
    .fill('core-thruster', [3, 3], [0, 2], [13, 13])
    .fill('core-plate', [4, 6], [1, 1], [8, 12], 0, 0).add('core-fin', [4, 1, 7], 0, 0).add('core-fin', [5, 1, 7], 0, 0).add('core-fin', [6, 1, 7], 0, 0)
    .add('core-fin', [7, 1, 10], 0, 2).fill('core-plate', [7, 7], [1, 1], [11, 12], 0, 2)
    .one('core-light', [8, 1, 12], lightOn([-1, 0, 0]), 5).one('core-light', [-8, 1, 12], lightOn([1, 0, 0]), 2)
    .one('core-light', [0, 7, 11], lightOn([0, -1, 0]), 0);
  return b.list;
}

export const PRESETS = [
  { id: 'interceptor', name: 'Dart interceptor', blurb: 'Light and very fast. One laser, small hold.', make: interceptor },
  { id: 'miner', name: 'Prospector miner', blurb: 'Four lasers cut rock fast; a deep hold.', make: miner },
  { id: 'hauler', name: 'Ox hauler', blurb: 'A long strut spine lined with cargo pods.', make: hauler },
  { id: 'gunship', name: 'Warden gunship', blurb: 'Armour plate, twin shields, four lasers.', make: gunship },
  { id: 'frigate', name: 'Bastion frigate', blurb: 'A small capital ship. Slow, tough, roomy.', make: frigate },
  ...DESIGNS.map(d => ({ id: 'cat-' + d.id, name: d.name, blurb: d.desc, make: () => fromCatalog(d) })),
];

// Nearest shipyard swatch for each of a catalog design's paint colours.
const _a = new THREE.Color(), _b = new THREE.Color();
function nearestPaint(hex) {
  _a.set(hex);
  let best = 0, bd = Infinity;
  PAINTS.forEach((p, i) => { _b.set(p.body); const d = (_a.r - _b.r) ** 2 + (_a.g - _b.g) ** 2 + (_a.b - _b.b) ** 2; if (d < bd) { bd = d; best = i; } });
  return best;
}
/** A catalog design ({part, cell, rot, paint} entries indexing its paints list) as shipyard entries. */
export function fromCatalog(d) {
  const pal = (d.paints || []).map(nearestPaint);
  return d.parts.map(e => ({ id: e.part, c: [...e.cell], r: e.rot | 0, p: pal[e.paint] ?? 0 }));
}
