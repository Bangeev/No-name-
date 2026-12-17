// Points of interest, generated deterministically from WORLD_SEED so every player (and every friend
// in a room) shares the same universe: planetesimals, derelict wrecks, anomalies, and the rotating
// nova-remnant sites. This module is pure data; the visual modules build meshes from it.
import * as THREE from 'three';
import { mulberry32, hash3 } from '../noise.js';
import { STATION_DEFS } from '../stations.js';
import { PLANETS } from '../planets.js';
import { DATA_CORES } from './unlocks.js';
import { LOOT, rollLoot } from './loot.js';

export const WORLD_SEED = 0x5f2a91c3;
export const HAVEN = new THREE.Vector3(...STATION_DEFS[0].pos);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
// 0 near Haven Ring .. 1 in the far deep: scales loot and danger
export const depthAt = p => THREE.MathUtils.clamp((p.distanceTo(HAVEN) - 1500) / 7000, 0, 1);
export const seeded = (...k) => mulberry32(hash3(k[0] | 0, (k[1] | 0) ^ WORLD_SEED, k[2] | 0));

// ---------- planetesimals ----------
// veins: [material, count]. Units per vein come from VEIN_UNITS.
export const VEIN_UNITS = { iron: 220, copper: 180, ice: 200, titanium: 160, crystal: 70, iridium: 90, helium3: 120 };
export const PLANETESIMALS = [
  { id: 'pl-grael', name: 'Grael', pos: V(3600, -250, 700), r: 210, tint: '#7d6f63', veins: [['iron', 3], ['titanium', 2], ['copper', 2]], blurb: 'Metal-rich rubble pile' },
  { id: 'pl-vossk', name: 'Vossk Mass', pos: V(-4300, 350, -3300), r: 290, tint: '#5e5a55', veins: [['iridium', 3], ['titanium', 2], ['crystal', 1]], blurb: 'Iridium-bearing core fragment' },
  { id: 'pl-tumbril', name: 'Tumbril', pos: V(5600, -1300, -5000), r: 240, tint: '#8ea2b2', veins: [['ice', 2], ['helium3', 3], ['iridium', 1]], blurb: 'Icy body venting helium-3' },
  { id: 'pl-meridian', name: 'Old Meridian', pos: V(-2600, 900, 6200), r: 330, tint: '#6a5f6e', veins: [['crystal', 3], ['iridium', 2], ['copper', 1]], blurb: 'Crystal-veined giant' },
];

// ---------- anomalies ----------
// rad: radiation radius (m); dps: shield drain at the centre (per second).
export const ANOMALIES = [
  { id: 'an-choir', name: 'The Hollow Choir', kind: 'rift', pos: V(-1500, -1700, -5600), r: 140, rad: 950, dps: 9, shards: 34, core: 'shd-4',
    blurb: 'A tear that hums on every band. Exotic matter crystallises along its edge.' },
  { id: 'an-veil', name: 'Cinder Veil', kind: 'remnant', pos: V(6400, 2100, 3600), r: 120, rad: 1200, dps: 13, shards: 40, core: 'cap-4',
    blurb: 'The cooling shell of a dead star. Its core still pulses.' },
];
// A nova flare lights up one of these sites per NOVA_PERIOD, chosen from the wall clock so every
// player sees the same flare at the same time.
export const NOVA_PERIOD = 30 * 60 * 1000;
export const NOVA_SITES = [V(-7000, 2500, -6500), V(9000, 800, 1000), V(-3000, -2600, 8000), V(2500, 3200, -7200), V(-9000, -1500, 4500)];
export function novaNow(now = Date.now()) {
  const epoch = Math.floor(now / NOVA_PERIOD);
  const site = hash3(epoch, WORLD_SEED, 7) % NOVA_SITES.length;
  return { epoch, id: `nv${epoch % 100000}`, pos: NOVA_SITES[site], age: (now % NOVA_PERIOD) / 1000, left: (NOVA_PERIOD - now % NOVA_PERIOD) / 1000 };
}

// ---------- wrecks ----------
const CLASSES = ['Ore hauler', 'Survey barge', 'Courier', 'Colony tender', 'Dredger', 'Gunboat', 'Bulk freighter', 'Picket frigate'];
const NAMES = ['Kestrel Lament', 'Patience', 'Vigil of Oru', 'Saltmarch', 'Low Tide', 'Amberline', 'Ninth Lantern', 'Graywater',
  'Callow Star', 'Tessaly', 'Driftmoor', 'Hesper Nine', 'Quiet Margin', 'Ostrel'];
const CORE_ORDER = ['wpn-2', 'shd-2', 'eng-3', 'pwr-3', 'wpn-3', 'shd-3', 'cap-4', 'wpn-4', 'shd-4'];
const CORE_SLOTS = [0, 2, 4, 5, 6, 7, 9, 10, 11]; // wreck indices by distance that carry a core

function farFromEverything(p, placed) {
  for (const s of STATION_DEFS) if (p.distanceTo(V(...s.pos)) < 1300) return false;
  for (const pl of PLANETS) if (p.distanceTo(V(...pl.pos)) < pl.r * (pl.ring ? 2.6 : 1.6) + 500) return false;
  for (const b of PLANETESIMALS) if (p.distanceTo(b.pos) < b.r + 900) return false;
  for (const a of ANOMALIES) if (p.distanceTo(a.pos) < a.rad + 400) return false;
  for (const q of placed) if (p.distanceTo(q) < 1300) return false;
  return true;
}
function makeWrecks() {
  const rng = mulberry32(WORLD_SEED ^ 0x9e3779b9);
  const pos = [V(1500, -120, 900)]; // the nearest one teaches salvage
  let tries = 0;
  while (pos.length < 12 && tries++ < 4000) {
    const i = pos.length, a = rng() * Math.PI * 2;
    const d = 1900 + Math.pow(i / 11, 1.1) * 7200 + rng() * 600;
    const p = V(HAVEN.x + Math.cos(a) * d, (rng() - 0.5) * 1400, HAVEN.z + Math.sin(a) * d);
    if (farFromEverything(p, pos)) pos.push(p);
  }
  pos.sort((a, b) => a.distanceTo(HAVEN) - b.distanceTo(HAVEN));
  return pos.map((p, i) => {
    const r = seeded(i, 101, 3);
    const cls = CLASSES[Math.floor(r() * CLASSES.length)], nm = NAMES[(i * 5 + Math.floor(r() * 3)) % NAMES.length];
    const depth = depthAt(p), slot = CORE_SLOTS.indexOf(i);
    const length = 70 + r() * 90 + depth * 70;
    const nCont = 3 + Math.floor(r() * 3) + (depth > 0.5 ? 1 : 0);
    const containers = [];
    for (let c = 0; c < nCont; c++) {
      const cr = seeded(i, 211 + c, 5);
      containers.push({ key: `wc:wk${i}:${c}`, idx: c, loot: rollLoot(LOOT.wreck, cr, depth), core: null });
    }
    if (slot >= 0) containers[0].core = CORE_ORDER[slot];
    return { id: `wk${i}`, kind: 'wreck', name: `${cls} ${nm}`, cls, pos: p, r: length * 0.6, length, depth, seed: hash3(i, WORLD_SEED, 17), containers,
      blurb: depth > 0.6 ? 'Gutted deep in raider space. Something valuable may still be aboard.' : 'A derelict drifting without power.' };
  });
}
export const WRECKS = makeWrecks();

// Anomaly caches (one salvageable container each) carry a data core and the 'cache' loot table.
for (const a of ANOMALIES) a.cache = { key: `wc:${a.id}:0`, idx: 0, loot: rollLoot(LOOT.cache, seeded(a.pos.x, 307, a.pos.z), 1), core: a.core };

export const ALL_POIS = [
  ...PLANETESIMALS.map(p => ({ ...p, kind: 'planetesimal' })),
  ...WRECKS,
  ...ANOMALIES.map(a => ({ ...a, kind: 'anomaly' })),
];
export const poiById = id => ALL_POIS.find(p => p.id === id);
export const coreName = id => DATA_CORES.find(c => c.id === id)?.name || id;
