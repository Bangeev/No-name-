// Ship parts contract: every system that builds, renders, damages or powers modular ships
// codes against this file. Change it only by adding, never by renaming or removing.
import * as THREE from 'three';

// ---------- grid ----------
// Ships are built on a grid of 1.5 m cells. A part occupies a box of size [w,h,d] cells and is
// placed at an anchor cell (its min corner after rotation) with one of 24 orientations.
// Ship axes: -Z is forward (nose), +Z is rear, +Y is up, +X is right.
export const CELL = 1.5;

// 24 proper rotations of a cube, as quaternions. ROT[0] is identity.
export const ROT = (() => {
  const out = [], seen = new Set(), m = new THREE.Matrix4(), q = new THREE.Quaternion();
  const axes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
  const steps = [0, 1, 2, 3].map(i => i * Math.PI / 2);
  for (const a of steps) for (const b of steps) for (const c of steps) {
    q.setFromEuler(new THREE.Euler(a, b, c, 'XYZ'));
    m.makeRotationFromQuaternion(q);
    const key = m.elements.map(v => Math.round(v)).join(',');
    if (seen.has(key)) continue;
    seen.add(key); out.push(q.clone());
  }
  out.sort((x, y) => (x.equals(new THREE.Quaternion()) ? -1 : 0) - (y.equals(new THREE.Quaternion()) ? -1 : 0));
  return out; // length 24
})();
// Rotate an integer local direction/offset by orientation r (results rounded to integers).
export function rotInt(v, r) {
  const t = new THREE.Vector3(...v).applyQuaternion(ROT[r]);
  return [Math.round(t.x), Math.round(t.y), Math.round(t.z)];
}
export const FACES = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] };

// ---------- materials (cargo, costs, markets) ----------
// kind: ore (mined from rock), gas, exotic (rare finds), component (bought, salvaged or refined).
export const MATERIALS = {
  iron: { name: 'Iron', color: '#b8ada1', value: 4, kind: 'ore' },
  copper: { name: 'Copper', color: '#ef8a4c', value: 7, kind: 'ore' },
  ice: { name: 'Ice', color: '#9fdcff', value: 5, kind: 'ore' },
  titanium: { name: 'Titanium', color: '#9db4d6', value: 12, kind: 'ore' },
  crystal: { name: 'Crystal', color: '#ff5fe0', value: 28, kind: 'ore' },
  iridium: { name: 'Iridium', color: '#e8e2c8', value: 45, kind: 'ore' },
  helium3: { name: 'Helium-3', color: '#b6ffcf', value: 30, kind: 'gas' },
  exotic: { name: 'Exotic matter', color: '#a77bff', value: 120, kind: 'exotic' },
  plates: { name: 'Alloy plates', color: '#c9ced6', value: 22, kind: 'component' },
  circuits: { name: 'Circuits', color: '#6fe39a', value: 40, kind: 'component' },
  optics: { name: 'Optics', color: '#7fd8ff', value: 55, kind: 'component' },
  cores: { name: 'Power cores', color: '#ffd27a', value: 90, kind: 'component' },
};
export const MATERIAL_IDS = Object.keys(MATERIALS);
export function registerMaterial(id, def) { if (!MATERIALS[id]) { MATERIALS[id] = def; MATERIAL_IDS.push(id); } }

// ---------- part definitions ----------
// Categories, in palette order.
export const CATEGORIES = ['structure', 'cockpit', 'engine', 'wing', 'power', 'shield', 'weapon', 'cargo', 'utility', 'cosmetic'];
// Shared render material slots. Geometry is merged per slot across a whole ship, so a ship costs
// about one draw call per slot. 'paint' takes the player's paint colour; 'glow' is emissive and takes
// the vertex colour as its glow colour. Every geometry must carry position, normal and uv.
// 'decal' (added by the parts catalog) is an alpha-tested atlas of markings on thin quads with explicit UVs.
export const SLOTS = ['paint', 'metal', 'dark', 'trim', 'glass', 'glow', 'decal'];

/**
 * @typedef {Object} PartDef
 * @property {string} id        short, stable id stored in blueprints (letters, digits, '-'), never reused
 * @property {string} name
 * @property {string} category  one of CATEGORIES
 * @property {[number,number,number]} size  footprint in cells, before rotation
 * @property {number} mass      tonnes
 * @property {number} hp
 * @property {Object<string,number>} cost   material id -> amount
 * @property {number} [tier]    1 small craft .. 4 capital; yards can cap the tier they sell/build
 * @property {'all'|Array<{at:[number,number,number], face:string}>} [attach]  faces that can join neighbours (default 'all').
 *   at is the cell inside the un-rotated footprint, counted from its min corner (0..size-1 per axis).
 * @property {Object<string,number>} [stats] thrust, turn, cargo, power (+ makes, - uses), shield, armor, sensor ...
 *   Catalog units: thrust kN (accel m/s2 = thrust / mass), turn kN*m of RCS torque, cargo units (one ore unit
 *   each), power MW (+ makes, - uses), battery MJ stored, armor flat damage reduction per hit, sensor range m,
 *   crew seats, dock (docking ports), tractor range m, lift (gear load t).
 * @property {Array<Mount>} [mounts]  functional points, part-local metres
 * @property {boolean} [paintable]
 * @property {boolean} [unique]  at most one per ship (e.g. a command bridge)
 * @property {string} [desc]
 * @property {'x'|'y'|'z'|'xy'|'xz'|'yz'|string} [mirror]  how the X-mirror tool reflects this part (default 'x'):
 *   an axis ('x','y','z') or axis swap ('xy','xz','yz') under which the shape is unchanged in part-local
 *   space, or the id of the chiral twin part (the twin is this part reflected across its local X)
 * @property {boolean} [command]  cockpit-category parts command the ship unless this is false (crew seats);
 *   a ship needs exactly one command part, and everything must connect to it
 * @property {boolean} [solid]   the geometry fills the whole footprint box, so fully enclosed copies can be culled
 * @property {string[]} [tags]  free-form hints for palettes and AI ('wing', 'light', 'surface' ...)
 * @property {(b: PartBuilder) => void} build  adds geometry in part-local metres, origin at the centre of the
 *   un-rotated footprint box, axes as the ship's (-Z forward)
 *
 * @typedef {Object} Mount
 * @property {'thruster'|'weapon'|'shield'|'light'|'seat'|'sensor'|'dock'|'tractor'} kind
 * @property {[number,number,number]} pos
 * @property {[number,number,number]} dir   unit vector (thrusters: exhaust direction; weapons: barrel)
 * @property {Object} [data]  kind-specific: thruster {size}, weapon {weapon:'autocannon', turret:true, arc:deg}, shield {radius}...
 *
 * @typedef {Object} PartBuilder
 * @property {(slot: string, geo: THREE.BufferGeometry, color?: THREE.ColorRepresentation) => void} add
 *   color may be PAINT_GLOW on the 'glow' slot: the glow then follows the part's paint swatch
 */
export const PAINT_GLOW = 'paint-glow';

const PARTS = new Map();
export function registerPart(def) {
  if (!/^[a-z0-9-]{1,24}$/.test(def.id)) throw new Error('bad part id ' + def.id);
  if (PARTS.has(def.id)) throw new Error('duplicate part id ' + def.id);
  if (!CATEGORIES.includes(def.category)) throw new Error('bad category ' + def.category);
  PARTS.set(def.id, Object.freeze({ attach: 'all', tier: 1, stats: {}, mounts: [], paintable: false, ...def }));
}
export const getPart = id => PARTS.get(id);
export const allParts = () => [...PARTS.values()];
export const partsIn = cat => allParts().filter(p => p.category === cat);

/**
 * Runtime ship, implemented by shipdesign.js (createShipRuntime) and consumed by flight, weapons,
 * shields, AI and multiplayer.
 *
 * @typedef {Object} ShipRuntime
 * @property {THREE.Group} group       world pose of the ship
 * @property {PartInstance[]} parts
 * @property {MountInstance[]} mounts  mounts of all parts; skip those whose part is not alive
 * @property {Object} stats            mass, accel, maxSpeed, turn, cargo, hullMax, hull, shieldMax, shieldRegen,
 *                                     powerGen, powerUse, radius, ...: recomputed when parts are lost
 * @property {number} radius           bounding radius, metres
 * @property {Array<(point: THREE.Vector3, dmg: number, opts: HitOpts) => number>} shieldHooks
 *           called first on every hit; each returns the damage it lets through
 * @property {(point: THREE.Vector3, dmg: number, opts: HitOpts) => {absorbed:number, partsDestroyed:PartInstance[]}} hit
 *           world-space hit: shields, then the nearest live part (explosive damage spreads over opts.radius),
 *           then parts no longer connected to the cockpit break off as debris
 * @property {(ray: THREE.Ray, far: number) => ({part: PartInstance, point: THREE.Vector3, distance: number}|null)} raycast
 * @property {(event: 'damaged'|'partDestroyed'|'detached'|'destroyed'|'rebuilt', fn: Function) => () => void} on
 * @property {() => void} dispose
 * Added by the core runtime (optional for other implementations):
 * @property {boolean} destroyed          the command part is gone
 * @property {() => void} repair          restores every part (docking, respawn)
 * @property {Array<{c: THREE.Vector3, r: number}>} collisionSpheres  ship-local, a few per chunk, live parts only
 * @property {THREE.Object3D[]} nozzles  exhaust points, children of group (up to 6)
 * @property {THREE.Object3D[]} flames          flames[0].scale.z sets every thruster flame length
 * @property {THREE.Vector3} laserOrigin  ship-local origin of the main mining beam
 *
 * @typedef {Object} HitOpts
 * @property {'kinetic'|'energy'|'explosive'} type
 * @property {THREE.Vector3} [dir]
 * @property {number} [radius]
 * @property {*} [source]
 *
 * @typedef {Object} PartInstance
 * @property {number} index
 * @property {PartDef} def
 * @property {[number,number,number]} cell  anchor cell
 * @property {number} rot                   index into ROT
 * @property {number} hp
 * @property {number} maxHp
 * @property {boolean} alive
 * @property {THREE.Vector3} center         ship-local metres
 * @property {THREE.Vector3} half           ship-local AABB half extents, metres
 *
 * @typedef {Object} MountInstance
 * @property {PartInstance} part
 * @property {string} kind
 * @property {THREE.Vector3} pos  ship-local
 * @property {THREE.Vector3} dir  ship-local unit
 * @property {Object} data
 * @property {boolean} [blocked]  exhaust or barrel obstructed by another part: gives no thrust / cannot fire
 * @property {number} [index]     position in ShipRuntime.mounts
 */
