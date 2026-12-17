// Modular ships: the public entry for blueprints, design checks, stats and the ShipRuntime.
// Internals live in src/core/ (grid maths, layout, chunked meshes, runtime, blueprint codec, presets).
import * as THREE from 'three';
import { CELL } from './parts/api.js';
import './parts/structure.js';
import './parts/catalog/index.js';
import './parts/weapons.js';
import './parts/shields.js';
import { GRID, MAX_PARTS, inGrid, key, rotSize, footprint } from './core/grid.js';
import { layout, reachable, validateDesign, mountsOf } from './core/layout.js';
import { encodeDesign, decodeBlueprint, shareCode, decodeShareCode, migrateV1 } from './core/blueprint.js';
import { runtimeFromLayout, computeStats as statsOf } from './core/runtime.js';
import { starterDesign, PRESETS } from './core/presets.js';
import { PAINTS, partGeo } from './core/mesh.js';
import { flush as flushShipJobs, addJob } from './core/jobs.js';
import { getPart } from './parts/api.js';

export const CELL_SIZE = CELL;
export { GRID, MAX_PARTS, PAINTS, PRESETS, inGrid, key, layout, validateDesign, mountsOf, encodeDesign, decodeBlueprint, shareCode, decodeShareCode, migrateV1, starterDesign, flushShipJobs };

export const starterBlueprint = () => encodeDesign(starterDesign());
export const cloneDesign = d => d.map(p => ({ id: p.id, c: [...p.c], r: p.r, p: p.p | 0 }));

/**
 * Makes an untrusted design flyable: drops unknown parts, parts outside the grid, overlaps (first wins)
 * and anything not attached to the first command part. Returns the clean design, or null without a cockpit.
 */
export function sanitizeDesign(design) {
  const L = cleanLayout(design);
  return L ? L.items.map(it => L.design[it.src]) : null;
}
// Sanitised layout: { ...layout, design } or null without a command part. One layout pass when nothing is dropped.
function cleanLayout(design) {
  if (!Array.isArray(design)) return null;
  const occ = new Set(), kept = [];
  for (const p of design.slice(0, MAX_PARTS)) {
    if (!p || typeof p.id !== 'string' || !Array.isArray(p.c)) continue;
    const def = getPart(p.id);
    if (!def || !(p.r >= 0 && p.r < 24)) continue;
    const cells = footprint(p.c, rotSize(def.size, p.r));
    if (cells.some(c => !inGrid(...c) || occ.has(key(...c)))) continue;
    cells.forEach(c => occ.add(key(...c)));
    kept.push(p);
  }
  let L = layout(kept);
  if (!L.commands.length) return null;
  const reach = reachable(L, L.commands[0]);
  if (reach.size === L.items.length) return { ...L, design: kept };
  const final = L.items.filter(it => reach.has(it.i)).map(it => kept[it.src]);
  L = layout(final);
  return { ...L, design: final };
}
// Anything blueprint-like (v2/v1 object, JSON, share code, design array) -> clean design or null.
export function toDesign(bp) {
  if (Array.isArray(bp)) return sanitizeDesign(bp);
  const d = decodeBlueprint(bp);
  return d ? sanitizeDesign(d.design) : null;
}

/** Stats of a design (array) as the yard shows them; finalStats() adds station upgrades. */
export function computeStats(design) {
  const L = Array.isArray(design) ? layout(design) : design;
  const s = statsOf(L, null, mountsOf(L), comOf(L));
  return s;
}
function comOf(L) {
  const c = new THREE.Vector3(); let m = 0;
  for (const it of L.items) { c.x += it.ctr[0] * CELL * it.def.mass; c.y += it.ctr[1] * CELL * it.def.mass; c.z += it.ctr[2] * CELL * it.def.mass; m += it.def.mass; }
  return c.divideScalar(Math.max(m, 1e-6));
}
// Station upgrades stay multipliers or bonuses on top of the blueprint.
export function finalStats(s, up = {}) {
  const L = up.laser | 0, C = up.cargo | 0, E = up.engine | 0, S = up.shield | 0;
  return {
    ...s,
    cargo: s.cargo + 40 * C,
    laserDps: s.laserDps * (1 + 0.55 * L),
    laserRange: s.laserRange + 60 * L,
    maxSpeed: s.maxSpeed * (1 + (28 / 95) * E),
    accel: s.accel * (1 + 0.25 * E),
    shieldMax: s.shieldMax + 25 * S,
    shieldRegen: s.shieldRegen + 4 * S,
  };
}
// Total material cost of a design: { materialId: amount }.
export function designCost(design) {
  const out = {};
  for (const p of design) { const d = getPart(p.id); if (d) for (const [k, n] of Object.entries(d.cost || {})) out[k] = (out[k] || 0) + n; }
  return out;
}

/**
 * ShipRuntime from any blueprint (v2 object, v1 voxel blueprint, JSON, share code or design array).
 * Bad or untrusted input falls back to the starter ship. opts: { group, light, lod, sliced, velocity }.
 * Pass { light: true } only for the local player: every PointLight costs shading on every mesh.
 */
export function createShipRuntime(blueprint, opts = {}) {
  // Part order is the blueprint's encoded order, so saved per-part damage maps back after a reload.
  const given = Array.isArray(blueprint) ? blueprint : decodeBlueprint(blueprint)?.design;
  let raw = null;
  try { raw = given && decodeBlueprint(encodeDesign(given))?.design; } catch { raw = null; }
  const L = cleanLayout(raw) || cleanLayout(starterDesign());
  const design = L.items.map(it => L.design[it.src]);
  const rt = runtimeFromLayout(L, opts);
  rt.blueprint = encodeDesign(design);
  rt.designList = design;
  return rt;
}
// Older seam kept for ship.js and net.js: same runtime, which also carries flames, nozzles, light,
// laserOrigin and stats as the old mesh object did.
export const createShipFromBlueprint = (bp, opts = {}) => createShipRuntime(bp, opts);

// ---------- local player appearance for multiplayer ----------
let active = starterBlueprint();
export function setActiveBlueprint(bp) { active = bp; }
const APPEARANCE_MAX = 11500;
// Compact JSON string of the local player's blueprint. Huge designs are trimmed to fit one network
// message: hidden interior parts go first, then the parts farthest (by attachment) from the cockpit.
export function getAppearance() {
  let s = JSON.stringify(active);
  if (s.length <= APPEARANCE_MAX) return s;
  const design = toDesign(active);
  if (!design) return JSON.stringify(starterBlueprint());
  const L = layout(design);
  const solidAt = k => { const j = L.occ.get(k); return j !== undefined && L.items[j].def.solid; };
  const visible = L.items.filter(it => !it.def.solid || it.cells.some(k => {
    const x = (k & 127) - 64, y = ((k >> 7) & 127) - 64, z = ((k >> 14) & 127) - 64;
    return [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].some(d => { const nk = key(x + d[0], y + d[1], z + d[2]); return L.occ.get(nk) !== it.i && !solidAt(nk); });
  }));
  // keep culled parts that hold the visible shell together: BFS order from the cockpit over all parts
  const order = [], seen = new Set([L.commands[0]]), q = [L.commands[0]];
  while (q.length) { const i = q.shift(); order.push(i); for (const j of L.links[i]) if (!seen.has(j)) { seen.add(j); q.push(j); } }
  const vis = new Set(visible.map(it => it.i));
  let keep = order.filter(i => vis.has(i) || L.links[i].some(j => vis.has(j)));
  let lo = 1, hi = keep.length, best = 1;
  while (lo <= hi) { // largest BFS prefix that fits
    const mid = (lo + hi) >> 1;
    const str = JSON.stringify(encodeDesign(sanitizeDesign(keep.slice(0, mid).map(i => design[L.items[i].src])) || []));
    if (str.length <= APPEARANCE_MAX) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return JSON.stringify(encodeDesign(sanitizeDesign(keep.slice(0, best).map(i => design[L.items[i].src])) || starterDesign()));
}

// Builds part geometry caches in the background so the shipyard and big ships never wait on them.
export function warmPartCache(ids) {
  const list = [...ids];
  addJob(() => { const id = list.shift(); const d = id && getPart(id); if (d) partGeo(d); return !list.length; });
}
