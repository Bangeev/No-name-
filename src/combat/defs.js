// Weapon and damage data. Pure data (no three.js), so the balance script can import it in Node.
//
// Units: damage in hit points, rate in shots per second, speed in m/s, range in metres,
// energy in power units per shot (beams: per second), heat as a fraction of the weapon's heat
// capacity per shot. Heat bleeds off at `cool` per second; at 1 the weapon overheats and stays
// locked until it is back under 0.35.

// Fire groups. Keys 1-4 put a group on the left trigger; the group it replaces moves to the right one.
export const GROUPS = [
  { key: '1', name: 'Guns' },
  { key: '2', name: 'Ordnance' },
  { key: '3', name: 'Mining beam' },
  { key: '4', name: 'Capital' },
];

// How each damage type fares against shields and against hull plating. Armor is a flat
// reduction per hit on hull damage (never below 25% of the hit), so rapid-fire guns suffer more.
export const DAMAGE = {
  kinetic: { shield: 0.7, hull: 1.15, armor: 1 },
  energy: { shield: 1.3, hull: 0.85, armor: 0.6 },
  explosive: { shield: 0.85, hull: 1.3, armor: 0.4 },
};

/*
 * kind: beam | bolt (unguided projectile) | hitscan | missile (homing) | flak (proximity fuse) | nova
 * group: index into GROUPS. turret parts set turret/arc/turn on their mount instead.
 * splash: explosion radius (full damage at the centre, 35% at the edge).
 * ammo: magazine size (missiles, torpedoes); refilled when docked.
 * lock: seconds of keeping the target in the lock cone before guided ordnance can be fired homing.
 * hp: ordnance that point defense can shoot down.
 */
export const WEAPONS = {
  mining: {
    name: 'Mining beam', group: 2, kind: 'beam', type: 'energy', dps: 22, shipMul: 0.6, range: 360,
    energy: 3, color: '#7fe8ff', sound: 'beam',
  },
  pulse: {
    name: 'Pulse laser', group: 0, kind: 'bolt', type: 'energy', damage: 8, rate: 5, speed: 1000, range: 760,
    energy: 2, heat: 0.03, cool: 0.1, spread: 0.0035, size: [0.55, 7], color: '#5cffb4', sound: 'pulse',
  },
  autocannon: {
    name: 'Autocannon', group: 0, kind: 'bolt', type: 'kinetic', damage: 6, rate: 9, speed: 1300, range: 900,
    energy: 0.3, heat: 0.02, cool: 0.08, spread: 0.011, size: [0.35, 9], color: '#ffd27a', sound: 'cannon',
  },
  railgun: {
    name: 'Railgun', group: 0, kind: 'hitscan', type: 'kinetic', damage: 120, charge: 0.9, rate: 0.7, range: 1600,
    energy: 28, heat: 0.3, cool: 0.12, pierce: 3, color: '#bfe9ff', sound: 'rail',
  },
  missile: {
    name: 'Missile pod', group: 1, kind: 'missile', type: 'explosive', damage: 30, splash: 12, rate: 2.5, speed: 290,
    accel: 300, turn: 2.6, life: 6, range: 1300, ammo: 12, lock: 1.1, hp: 6, energy: 1, heat: 0.04, cool: 0.2,
    size: [0.6, 3.4], color: '#ffae5a', sound: 'missile',
  },
  torpedo: {
    name: 'Torpedo', group: 1, kind: 'missile', type: 'explosive', damage: 260, splash: 40, rate: 0.5, speed: 150,
    accel: 90, turn: 0.75, life: 13, range: 1800, ammo: 3, lock: 2, hp: 30, energy: 6, heat: 0.25, cool: 0.15,
    size: [1.6, 5], color: '#ff7a3a', sound: 'torpedo',
  },
  flak: {
    name: 'Flak turret', group: 0, kind: 'flak', type: 'kinetic', damage: 5, splash: 14, rate: 5, speed: 900, range: 600,
    energy: 0.4, heat: 0.018, cool: 0.12, spread: 0.02, pd: true, size: [0.45, 5], color: '#ffe08a', sound: 'flak',
  },
  plasma: {
    name: 'Plasma cannon', group: 0, kind: 'bolt', type: 'energy', damage: 34, splash: 6, rate: 1.6, speed: 520, range: 800,
    energy: 7, heat: 0.11, cool: 0.1, spread: 0.002, size: [1.7, 5], color: '#c77dff', sound: 'plasma',
  },
  nova: {
    name: 'Nova charge', group: 3, kind: 'nova', type: 'explosive', damage: 900, splash: 520, charge: 3.5, rate: 1 / 40,
    speed: 230, life: 7, range: 1500, energy: 200, heat: 1, cool: 0.05, size: [5, 5], color: '#a98bff', sound: 'nova',
  },
};
export const WEAPON_IDS = Object.keys(WEAPONS);

// Sustained damage per second of one weapon with its trigger held, before hit chance and defences.
export function weaponDps(w) {
  if (w.kind === 'beam') return w.dps * (w.shipMul ?? 1);
  if (w.kind === 'hitscan') return w.damage / (w.charge + 1 / w.rate);
  if (w.kind === 'nova') return w.damage / (w.charge + 1 / w.rate);
  let dps = w.damage * w.rate;
  if (w.heat && w.cool && w.heat * w.rate > w.cool) {
    // fires until overheated, then waits to cool from 1 to 0.35
    const on = 1 / (w.heat * w.rate - w.cool), off = 0.65 / w.cool;
    dps *= on / (on + off);
  }
  if (w.ammo) dps = Math.min(dps, w.damage * w.ammo / 30); // a magazine spread over a 30 s fight
  return dps;
}

// Damage of one hit after shields and armor. Returns { shield, hull } consumed.
export function applyDamage(dmg, type, shield, armor) {
  const m = DAMAGE[type] || DAMAGE.energy;
  let s = 0, h = 0;
  if (shield > 0) {
    const want = dmg * m.shield;
    s = Math.min(shield, want);
    dmg *= 1 - s / want;
  }
  if (dmg > 0) {
    const raw = dmg * m.hull;
    h = Math.max(raw * 0.25, raw - (armor || 0) * m.armor);
  }
  return { shield: s, hull: h };
}
