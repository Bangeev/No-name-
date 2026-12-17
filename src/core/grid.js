// Integer grid maths for modular ships: the 24 orientations as integer matrices, footprints,
// attach faces, X-mirroring and rotation composition. Cell (x,y,z) is centred at (x,y,z)*CELL.
import { ROT, CELL, FACES, getPart } from '../parts/api.js';
import * as THREE from 'three';

// Build volume, in cells (inclusive). Ships up to 128 cells long, 96 wide, 64 high.
export const GRID = { min: [-48, -32, -64], max: [47, 31, 63] };
export const MAX_PARTS = 4000;
export const inGrid = (x, y, z) => x >= GRID.min[0] && x <= GRID.max[0] && y >= GRID.min[1] && y <= GRID.max[1] && z >= GRID.min[2] && z <= GRID.max[2];
export const key = (x, y, z) => (x + 64) | ((y + 64) << 7) | ((z + 64) << 14);
export const unkey = k => [(k & 127) - 64, ((k >> 7) & 127) - 64, ((k >> 14) & 127) - 64];

// ROT[r] as row-major integer 3x3 matrices.
export const RM = ROT.map(q => {
  const m = new THREE.Matrix4().makeRotationFromQuaternion(q).elements; // column-major
  return [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]].map(Math.round);
});
const mkey = m => m.join(',');
const RINDEX = new Map(RM.map((m, i) => [mkey(m), i]));
export const rotIndexOf = m => RINDEX.get(mkey(m)) ?? -1;
export const mul = (a, b) => {
  const o = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return o;
};
export const apply = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
export const rot = (v, r) => apply(RM[r], v);

// World-axis quarter turns used by the editor: yaw (Y), pitch (X), roll (Z).
const quarter = (axis) => {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...axis), Math.PI / 2);
  const m = new THREE.Matrix4().makeRotationFromQuaternion(q).elements;
  return [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]].map(Math.round);
};
export const TURN = { yaw: quarter([0, 1, 0]), pitch: quarter([1, 0, 0]), roll: quarter([0, 0, 1]) };
export const turn = (r, axis) => rotIndexOf(mul(TURN[axis], RM[r]));

export function rotSize(size, r) { const s = rot(size, r); return [Math.abs(s[0]), Math.abs(s[1]), Math.abs(s[2])]; }
// Centre of a placed part in cell units.
export function centerOf(anchor, rs) { return [anchor[0] + (rs[0] - 1) / 2, anchor[1] + (rs[1] - 1) / 2, anchor[2] + (rs[2] - 1) / 2]; }
// Ship cell of a part-local footprint cell (i,j,k in 0..size-1).
export function localCell(i, j, k, size, r, anchor, rs) {
  const d = rot([2 * i - (size[0] - 1), 2 * j - (size[1] - 1), 2 * k - (size[2] - 1)], r);
  return [anchor[0] + (d[0] + rs[0] - 1) / 2, anchor[1] + (d[1] + rs[1] - 1) / 2, anchor[2] + (d[2] + rs[2] - 1) / 2];
}
export function footprint(anchor, rs) {
  const out = [];
  for (let x = 0; x < rs[0]; x++) for (let y = 0; y < rs[1]; y++) for (let z = 0; z < rs[2]; z++) out.push([anchor[0] + x, anchor[1] + y, anchor[2] + z]);
  return out;
}
export const FACE_DIRS = Object.values(FACES); // +x -x +y -y +z -z
export const faceIndex = d => d[0] === 1 ? 0 : d[0] === -1 ? 1 : d[1] === 1 ? 2 : d[1] === -1 ? 3 : d[2] === 1 ? 4 : 5;

// Attachable faces of a placed part: array of [cellKey, faceIndex] in ship space.
export function attachFaces(def, anchor, r, rs) {
  const out = [];
  if (def.attach === 'all' || !def.attach) {
    const cells = footprint(anchor, rs);
    const inside = new Set(cells.map(c => key(...c)));
    for (const c of cells) for (let f = 0; f < 6; f++) {
      const d = FACE_DIRS[f];
      if (!inside.has(key(c[0] + d[0], c[1] + d[1], c[2] + d[2]))) out.push([key(...c), f]);
    }
    return out;
  }
  for (const a of def.attach) {
    const at = a.at || [0, 0, 0], dir = FACES[a.face];
    if (!dir) continue;
    const c = localCell(at[0], at[1], at[2], def.size, r, anchor, rs);
    out.push([key(...c), faceIndex(rot(dir, r))]);
  }
  return out;
}

// ---------- mirroring across the ship's centre plane (cell x -> -x) ----------
const M = [-1, 0, 0, 0, 1, 0, 0, 0, 1];
const LOCAL = {
  x: [-1, 0, 0, 0, 1, 0, 0, 0, 1], y: [1, 0, 0, 0, -1, 0, 0, 0, 1], z: [1, 0, 0, 0, 1, 0, 0, 0, -1],
  xy: [0, 1, 0, 1, 0, 0, 0, 0, 1], xz: [0, 0, 1, 0, 1, 0, 1, 0, 0], yz: [1, 0, 0, 0, 0, 1, 0, 1, 0],
};
/** Mirror of a placed part {id, c:[anchor], r}: returns {id, c, r} or null when it maps onto itself. */
export function mirrorPart(p) {
  const def = getPart(p.id);
  if (!def) return null;
  const m = def.mirror || 'x';
  let id = p.id, L = LOCAL[m];
  if (!L) { id = m; L = LOCAL.x; if (!getPart(id)) { id = p.id; } }
  const r2 = rotIndexOf(mul(mul(M, RM[p.r]), L));
  const rs = rotSize(def.size, p.r), ctr = centerOf(p.c, rs);
  const d2 = getPart(id), rs2 = rotSize(d2.size, r2 < 0 ? 0 : r2);
  const c2 = [-ctr[0] - (rs2[0] - 1) / 2, ctr[1] - (rs2[1] - 1) / 2, ctr[2] - (rs2[2] - 1) / 2];
  if (r2 < 0 || c2.some(v => !Number.isInteger(v))) return null;
  return { id, c: c2, r: r2 };
}
export const metres = c => c * CELL;
