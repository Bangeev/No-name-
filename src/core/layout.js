// Placement analysis for modular ship designs: occupancy, attachment graph, connectivity to the
// command part, blocked exhausts and barrels, and the editor's validation messages.
// A design is an array of placed parts { id, c: [x,y,z] anchor cell, r: rotation index, p: paint }.
import { getPart, CELL } from '../parts/api.js';
import { GRID, MAX_PARTS, inGrid, key, rot, rotSize, centerOf, footprint, attachFaces, FACE_DIRS } from './grid.js';

const isCommand = def => def.category === 'cockpit' && def.command !== false;

/**
 * Lays out a design. Unknown part ids are skipped (reported in `unknown`). Returns
 * { items, occ, overlap:Set, outside:Set, links:Array<number[]>, commands:number[], reach:Set|null, mounts }
 * where items[i] = { i, src, def, anchor, r, rs, ctr, cells:number[], paint }.
 */
export function layout(design) {
  const items = [], occ = new Map(), overlap = new Set(), outside = new Set(), unknown = [];
  for (let s = 0; s < design.length; s++) {
    const p = design[s], def = getPart(p.id);
    if (!def) { unknown.push(p.id); continue; }
    const rs = rotSize(def.size, p.r);
    const it = { i: items.length, src: s, def, id: p.id, anchor: p.c, r: p.r, rs, ctr: centerOf(p.c, rs), cells: [], paint: p.p | 0 };
    for (const c of footprint(p.c, rs)) {
      if (!inGrid(...c)) { outside.add(it.i); continue; }
      const k = key(...c);
      it.cells.push(k);
      if (occ.has(k)) { overlap.add(it.i); overlap.add(occ.get(k)); } else occ.set(k, it.i);
    }
    items.push(it);
  }
  // attachment graph: faces that touch an attachable face of a neighbour. amask: cell -> 6-bit mask of
  // attachable faces of the part occupying that cell.
  const amask = new Map(), faceLists = new Array(items.length);
  for (const it of items) {
    const list = attachFaces(it.def, it.anchor, it.r, it.rs);
    faceLists[it.i] = list;
    for (const [k, f] of list) if (occ.get(k) === it.i) amask.set(k, (amask.get(k) || 0) | (1 << f));
  }
  const links = items.map(() => []);
  for (const it of items) {
    const mine = links[it.i];
    for (const [k, f] of faceLists[it.i]) {
      const d = FACE_DIRS[f];
      const x = (k & 127) - 64 + d[0], y = ((k >> 7) & 127) - 64 + d[1], z = ((k >> 14) & 127) - 64 + d[2];
      if (!inGrid(x, y, z)) continue;
      const nk = key(x, y, z), j = occ.get(nk);
      if (j === undefined || j === it.i) continue;
      if ((amask.get(nk) || 0) & (1 << (f ^ 1)) && !mine.includes(j)) mine.push(j);
    }
  }
  const commands = items.filter(it => isCommand(it.def)).map(it => it.i);
  return { items, occ, overlap, outside, unknown, links, commands, amask };
}

// Parts reachable from `start` through attachment links, skipping dead ones (alive[i] === false).
export function reachable(L, start, alive) {
  const seen = new Set();
  if (start < 0 || start === undefined || (alive && !alive[start])) return seen;
  const stack = [start]; seen.add(start);
  while (stack.length) {
    const i = stack.pop();
    for (const j of L.links[i]) if (!seen.has(j) && (!alive || alive[j])) { seen.add(j); stack.push(j); }
  }
  return seen;
}

// Ship-space (design metres, before centring) mounts with blocked flags.
export function mountsOf(L) {
  const out = [];
  for (const it of L.items) {
    for (const m of it.def.mounts || []) {
      const pos = rot(m.pos, it.r).map((v, a) => v + it.ctr[a] * CELL);
      const dir = rot(m.dir, it.r);
      out.push({ item: it.i, kind: m.kind, pos, dir, data: m.data || {}, blocked: isBlocked(L, it, m, pos, dir) });
    }
  }
  return out;
}
function isBlocked(L, it, m, pos, dir) {
  if (m.kind !== 'thruster' && m.kind !== 'weapon') return false;
  if (m.kind === 'weapon' && m.data && m.data.turret) return false;
  if (m.kind === 'thruster' && !(it.def.stats && it.def.stats.thrust > 0)) return false; // RCS jets: attitude only
  const reach = m.kind === 'thruster' ? 2 : 2.5;
  for (let s = 0.35; s <= reach; s += 0.25) {
    const x = Math.round(pos[0] / CELL + dir[0] * s), y = Math.round(pos[1] / CELL + dir[1] * s), z = Math.round(pos[2] / CELL + dir[2] * s);
    if (!inGrid(x, y, z)) return false;
    const j = L.occ.get(key(x, y, z));
    if (j !== undefined && j !== it.i) return true;
  }
  return false;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/**
 * Editor checks. Returns { ok, errors[], warnings[], bad:Set<designIndex>, warn:Set<designIndex>, L, mounts }.
 * Errors: overlap, out of bounds, unknown parts, no or several command parts, disconnected parts, size.
 * Warnings: blocked thrusters and weapons (they do nothing), no thruster, no mining laser.
 */
export function validateDesign(design) {
  const L = layout(design), errors = [], warnings = [], bad = new Set(), warn = new Set();
  const src = i => L.items[i].src;
  if (L.unknown.length) errors.push(`${plural(L.unknown.length, 'part is', 'parts are')} not known to this version of the game.`);
  if (L.overlap.size) { errors.push(`${plural(L.overlap.size, 'part overlaps', 'parts overlap')} another part (shown in red).`); L.overlap.forEach(i => bad.add(src(i))); }
  if (L.outside.size) { errors.push(`${plural(L.outside.size, 'part sticks', 'parts stick')} out of the build volume.`); L.outside.forEach(i => bad.add(src(i))); }
  if (!L.commands.length) errors.push('Add a cockpit: every ship needs one command seat.');
  if (L.commands.length > 1) { errors.push(`Only one cockpit can command the ship (found ${L.commands.length}).`); L.commands.forEach(i => bad.add(src(i))); }
  if (L.commands.length >= 1) {
    const reach = reachable(L, L.commands[0]);
    const loose = L.items.filter(it => !reach.has(it.i));
    if (loose.length) {
      errors.push(`${plural(loose.length, 'part is', 'parts are')} not attached to the cockpit (shown in red). Parts join only where attachable faces touch.`);
      loose.forEach(it => bad.add(it.src));
    }
  }
  if (design.length > MAX_PARTS) errors.push(`Too many parts (${design.length} / ${MAX_PARTS}).`);
  const mounts = mountsOf(L);
  const thr = mounts.filter(m => m.kind === 'thruster'), thrB = thr.filter(m => m.blocked);
  if (!thr.length) errors.push('Add a thruster: ships need engines to fly.');
  else if (thrB.length === thr.length) errors.push('Every thruster exhaust is blocked: leave space behind at least one.');
  else if (thrB.length) warnings.push(`${plural(thrB.length, 'thruster exhaust is', 'thruster exhausts are')} blocked and give no thrust (amber).`);
  const wpn = mounts.filter(m => m.kind === 'weapon'), wpnB = wpn.filter(m => m.blocked);
  if (wpnB.length) warnings.push(`${plural(wpnB.length, 'barrel is', 'barrels are')} blocked and cannot fire (amber).`);
  if (!wpn.some(m => m.data.weapon === 'mining' && !m.blocked)) warnings.push('No working mining laser: this ship cannot mine.');
  for (const m of [...thrB, ...wpnB]) { const s = src(m.item); if (!bad.has(s)) warn.add(s); }
  return { ok: !errors.length, errors, warnings, bad, warn, L, mounts };
}

export const extentOf = L => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const it of L.items) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], it.anchor[a]); hi[a] = Math.max(hi[a], it.anchor[a] + it.rs[a] - 1); }
  return { lo, hi };
};
export { GRID };
