// Part unlocks. The shipyard palette and part dealers ask here whether the pilot may build a part.
//
// A part is buildable when all of these hold:
//   1. its id starts with 'core-' (basic parts are always unlocked), or
//   2. its tier (part.tier, default 1) is within the pilot's licence tier, and
//   3. if a data core covers the part (DATA_CORES rules or PART_CORES), the pilot owns that core.
// Separately, a station's yard can only build parts up to yardTier(stationId).
//
// Licences are bought in the station overlay (Upgrades tab). Data cores are salvaged from derelict
// wrecks and anomaly caches, bought from Prism Exchange's broker (tier 2-3 only) or paid out by
// contracts.
//
// Extending:
//   - a new family of parts behind a core: add a rule to DATA_CORES (match by id prefix or category),
//     or call unlocks.registerCore({ id, name, tier, desc, match: part => bool }).
//   - one specific part behind a core: PART_CORES['w-nova-lance'] = 'wpn-4', or
//     unlocks.requireCore('w-nova-lance', 'wpn-4').
//   - add ?unlockall to the page URL to unlock everything while testing.
import { getPart } from '../parts/api.js';
import { STATION_DEFS } from '../stations.js';

export const LICENCES = [
  { tier: 2, name: 'Tier 2 licence', desc: 'Light frigate parts', credits: 2500, mats: {} },
  { tier: 3, name: 'Tier 3 licence', desc: 'Heavy frigate parts', credits: 9000, mats: { plates: 20, circuits: 12 } },
  { tier: 4, name: 'Capital licence', desc: 'Capital-ship parts', credits: 30000, mats: { cores: 8, exotic: 4 }, station: 'anvil' },
];

const isWeapon = p => p.id.startsWith('w-') || p.category === 'weapon';
const isShield = p => p.id.startsWith('s-') || p.category === 'shield';
// Data cores. `tier` is the tier the core is first useful at; `price` is what Prism's broker asks
// (cores without a price are only salvaged or earned).
export const DATA_CORES = [
  { id: 'wpn-2', name: 'Weapon schematics Mk II', tier: 2, price: 1800, desc: 'Tier 2 weapons', match: p => isWeapon(p) && p.tier === 2 },
  { id: 'shd-2', name: 'Shield lattice Mk II', tier: 2, price: 1800, desc: 'Tier 2 shields', match: p => isShield(p) && p.tier === 2 },
  { id: 'wpn-3', name: 'Weapon schematics Mk III', tier: 3, price: 5200, desc: 'Tier 3 weapons', match: p => isWeapon(p) && p.tier === 3 },
  { id: 'shd-3', name: 'Shield lattice Mk III', tier: 3, price: 5200, desc: 'Tier 3 shields', match: p => isShield(p) && p.tier === 3 },
  { id: 'eng-3', name: 'Drive core schematics', tier: 3, price: 4200, desc: 'Tier 3 and 4 engines', match: p => p.category === 'engine' && p.tier >= 3 },
  { id: 'pwr-3', name: 'Reactor schematics', tier: 3, price: 4200, desc: 'Tier 3 and 4 power plants', match: p => p.category === 'power' && p.tier >= 3 },
  { id: 'wpn-4', name: 'Capital battery schematics', tier: 4, desc: 'Tier 4 weapons', match: p => isWeapon(p) && p.tier >= 4 },
  { id: 'shd-4', name: 'Capital shield lattice', tier: 4, desc: 'Tier 4 shields', match: p => isShield(p) && p.tier >= 4 },
  { id: 'cap-4', name: 'Capital frame schematics', tier: 4, desc: 'Tier 4 hulls, bridges, wings, holds and utilities',
    match: p => p.tier >= 4 && !isWeapon(p) && !isShield(p) && !['engine', 'power'].includes(p.category) },
];
// Specific part id -> data core id (wins over DATA_CORES rules).
export const PART_CORES = {};
export const coreDef = id => DATA_CORES.find(c => c.id === id);

const unlockAll = typeof location !== 'undefined' && /[?&]unlockall\b/.test(location.search);
let W = { licence: 1, cores: [] };

function coreFor(p) {
  if (PART_CORES[p.id]) return coreDef(PART_CORES[p.id]) || { id: PART_CORES[p.id], name: PART_CORES[p.id] };
  return DATA_CORES.find(c => c.match(p)) || null;
}

export const unlocks = {
  isUnlocked(partId) {
    if (unlockAll || typeof partId !== 'string' || partId.startsWith('core-')) return true;
    const p = getPart(partId);
    if (!p) return true; // legacy blocks and unknown ids are not gated
    if ((p.tier || 1) > W.licence) return false;
    const c = coreFor({ ...p, tier: p.tier || 1 });
    return !c || W.cores.includes(c.id);
  },
  // Why a part is locked, for the palette tooltip, or '' when it is unlocked.
  reason(partId) {
    if (this.isUnlocked(partId)) return '';
    const p = getPart(partId), tier = p.tier || 1;
    if (tier > W.licence) {
      const l = LICENCES.find(x => x.tier === tier);
      return `Needs the ${l ? l.name : 'tier ' + tier + ' licence'} (station Upgrades tab${l?.station ? ', Anvil Yards' : ''})`;
    }
    const c = coreFor({ ...p, tier });
    return c ? `Needs data core: ${c.name} (salvage wrecks${coreDef(c.id)?.price ? ' or buy at Prism Exchange' : ''})` : '';
  },
  // Largest part tier a station's yard can build (1 small craft .. 4 capital).
  yardTier(stationId) { return STATION_DEFS.find(s => s.id === stationId)?.yardTier ?? 2; },

  // ---------- universe side ----------
  bind(worldState) { W = worldState; },
  get licence() { return W.licence; },
  hasCore(id) { return W.cores.includes(id); },
  grantCore(id) { if (!W.cores.includes(id)) { W.cores.push(id); return true; } return false; },
  registerCore(def) { if (!coreDef(def.id)) DATA_CORES.push(def); },
  requireCore(partId, coreId) { PART_CORES[partId] = coreId; },
  // Which core a part needs, or null (for UI).
  coreFor(partId) { const p = getPart(partId); return p ? coreFor({ ...p, tier: p.tier || 1 }) : null; },
};
