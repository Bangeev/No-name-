// Raider designs. Pure data (no three.js) so the balance script can read it in Node.
//
// Each design has a blueprint: a part list in the modular format (part id, anchor cell, orientation
// index into ROT). Until the modular runtime can build enemy ships, raiders are drawn with the
// procedural meshes in enemy-mesh.js and run on the legacy runtime with the `stats` below; the
// blueprint is kept so they can be switched to real parts. Part ids without the w- prefix name the
// generic hull, cockpit, engine, wing, shield and power parts of the other part families and may need
// mapping to their final ids. `at` on weapons is ship-local metres for the legacy runtime.

const bp = (...rows) => rows.map(([part, x, y, z, rot = 0]) => ({ part, cell: [x, y, z], rot }));

export const ROLES = {
  interceptor: {
    name: 'Raider interceptor', short: 'Interceptor',
    desc: 'Fast dogfighter. Chases your tail, breaks off when it overshoots.',
    stats: { hullMax: 70, shieldMax: 25, shieldRegen: 8, armor: 0, radius: 10, speed: 175, accel: 150, turn: 2.4 },
    weapons: [
      { weapon: 'pulse', at: [2.7, -0.6, -11], damage: 5, rate: 1.3, spread: 0.03, color: '#ff4a3a' },
      { weapon: 'pulse', at: [-2.7, -0.6, -11], damage: 5, rate: 1.3, spread: 0.03, color: '#ff4a3a' },
    ],
    ai: { kind: 'dogfight', range: [70, 520], aim: 0.985, retreat: 0.25 },
    loot: { credits: [40, 90], rolls: 2, table: { iron: 6, copper: 4, titanium: 2, plates: 2, circuits: 1 }, part: 0.03, partTier: 1 },
    blueprint: bp(['cockpit-dart', 0, 0, -3], ['hull-wedge', 0, 0, -2], ['hull-plate', 0, 0, -1], ['power-cell', 0, 0, 0],
      ['engine-small', 0, 0, 1], ['wing-blade', 1, 0, 0], ['wing-blade', -1, 0, 0, 2], ['w-pulse', 1, -1, -3], ['w-pulse', -1, -1, -3],
      ['fin-tail', 1, 1, 1], ['fin-tail', -1, 1, 1]),
  },
  gunship: {
    name: 'Raider gunship', short: 'Gunship',
    desc: 'Armored brawler with two cannon turrets. Holds the middle distance.',
    stats: { hullMax: 300, shieldMax: 100, shieldRegen: 10, armor: 2, radius: 17, speed: 85, accel: 60, turn: 0.9 },
    weapons: [
      { weapon: 'autocannon', turret: 'w-autocannon-t', at: [0, 5.2, -3], up: [0, 1, 0], damage: 4, rate: 4, spread: 0.035, color: '#ff8a3a', scale: 1.5 },
      { weapon: 'autocannon', turret: 'w-autocannon-t', at: [0, -4.0, 5], up: [0, -1, 0], damage: 4, rate: 4, spread: 0.035, color: '#ff8a3a', scale: 1.5 },
    ],
    ai: { kind: 'standoff', range: [240, 420], aim: 0.9, retreat: 0.2 },
    loot: { credits: [110, 200], rolls: 4, table: { iron: 6, titanium: 5, plates: 4, circuits: 3, optics: 1 }, part: 0.08, partTier: 2 },
    blueprint: bp(['cockpit-armored', 0, 1, -3], ['hull-block', 0, 0, -3], ['hull-block', 0, 0, -2], ['hull-block', 0, 0, -1], ['hull-block', 0, 0, 0],
      ['hull-block', 0, 0, 1], ['armor-plate', 1, 0, -2], ['armor-plate', -1, 0, -2], ['armor-plate', 1, 0, 0], ['armor-plate', -1, 0, 0],
      ['shield-gen', 0, 1, 0], ['power-reactor', 0, -1, 0], ['engine-large', 0, 0, 2], ['engine-medium', 1, 0, 2], ['engine-medium', -1, 0, 2],
      ['w-autocannon-t', 0, 2, -2], ['w-autocannon-t', 0, -2, 1, 10]),
  },
  bomber: {
    name: 'Raider bomber', short: 'Bomber',
    desc: 'Torpedo carrier. Targets you, or your outpost when you are near it. Shoot its torpedoes down.',
    stats: { hullMax: 180, shieldMax: 50, shieldRegen: 8, armor: 1, radius: 15, speed: 120, accel: 70, turn: 1.1 },
    weapons: [
      { weapon: 'torpedo', at: [0, -2.2, -6], damage: 90, splash: 30, rate: 0.1, speed: 140, turn: 0.75, color: '#ff5a2a' },
      { weapon: 'pulse', at: [0, 0.6, -10], damage: 4, rate: 1.6, spread: 0.04, color: '#ff4a3a' },
    ],
    ai: { kind: 'bomber', range: [550, 900], aim: 0.95, retreat: 0.3 },
    loot: { credits: [90, 170], rolls: 3, table: { iron: 4, titanium: 4, plates: 3, circuits: 2, helium3: 2 }, part: 0.08, partTier: 3 },
    blueprint: bp(['cockpit-dart', 0, 0, -3], ['hull-wedge', 0, 0, -2], ['hull-block', 0, 0, -1], ['hull-block', 0, 0, 0], ['cargo-bay', 0, -1, -1],
      ['wing-delta', 1, 0, 0], ['wing-delta', -1, 0, 0, 2], ['wing-delta', 2, 0, 1], ['wing-delta', -2, 0, 1, 2], ['engine-medium', 1, 0, 2], ['engine-medium', -1, 0, 2],
      ['shield-gen', 0, 1, 0], ['w-torpedo', 0, -1, -2], ['w-pulse', 0, 1, -3]),
  },
  missileboat: {
    name: 'Raider missile boat', short: 'Missile boat',
    desc: 'Keeps its distance and fires homing missile pairs. Turn hard, boost or shoot them down.',
    stats: { hullMax: 130, shieldMax: 60, shieldRegen: 10, armor: 1, radius: 13, speed: 120, accel: 80, turn: 1.3 },
    weapons: [
      { weapon: 'missile', at: [4.2, 0, -3], damage: 16, splash: 10, rate: 0.2, speed: 230, turn: 1.7, salvo: 2, color: '#ff7a4a' },
      { weapon: 'missile', at: [-4.2, 0, -3], damage: 16, splash: 10, rate: 0.2, speed: 230, turn: 1.7, salvo: 2, color: '#ff7a4a' },
    ],
    ai: { kind: 'artillery', range: [520, 850], aim: 0.8, retreat: 0.35 },
    loot: { credits: [80, 160], rolls: 3, table: { iron: 4, copper: 4, circuits: 3, optics: 2 }, part: 0.1, partTier: 2 },
    blueprint: bp(['cockpit-dart', 0, 0, -4], ['hull-block', 0, 0, -3], ['hull-block', 0, 0, -2], ['hull-block', 0, 0, -1], ['hull-block', 0, 0, 0],
      ['sensor-dish', 0, 1, -2], ['shield-gen', 0, 1, 0], ['engine-medium', 0, 0, 1], ['w-missile-pod', 2, 0, -2], ['w-missile-pod', -3, 0, -2]),
  },
  carrier: {
    name: 'Raider carrier', short: 'Carrier', boss: true, scale: 1.8, // mesh and mounts below are in unscaled metres
    desc: 'Rare capital ship. Launches interceptors from its hangar; flak and cannon turrets cover every side.',
    stats: { hullMax: 2400, shieldMax: 800, shieldRegen: 20, armor: 5, radius: 100, speed: 42, accel: 14, turn: 0.22 },
    weapons: [
      { weapon: 'autocannon', turret: 'w-autocannon-t', at: [0, 9.6, -24], up: [0, 1, 0], damage: 5, rate: 4, spread: 0.03, color: '#ff8a3a', scale: 2.6 },
      { weapon: 'autocannon', turret: 'w-autocannon-t', at: [0, 9.6, -9], up: [0, 1, 0], damage: 5, rate: 4, spread: 0.03, color: '#ff8a3a', scale: 2.6 },
      { weapon: 'flak', turret: 'w-flak', at: [22.6, 0, -6], up: [1, 0, 0], damage: 6, rate: 3, spread: 0.03, color: '#ffb060', scale: 2.6 },
      { weapon: 'flak', turret: 'w-flak', at: [-22.6, 0, -6], up: [-1, 0, 0], damage: 6, rate: 3, spread: 0.03, color: '#ffb060', scale: 2.6 },
      { weapon: 'pulse', turret: 'w-pulse-t', at: [0, -9.6, 4], up: [0, -1, 0], damage: 7, rate: 2.2, spread: 0.02, color: '#ff4a3a', scale: 2.6 },
    ],
    hangar: { at: [0, -4, -46], every: 14, max: 3 },
    ai: { kind: 'capital', range: [500, 800], aim: 0.8, retreat: 0 },
    loot: { credits: [900, 1400], rolls: 10, table: { titanium: 4, iridium: 3, plates: 4, circuits: 4, optics: 3, cores: 3, exotic: 1 }, part: 1, partTier: 4 },
    blueprint: bp(...(() => {
      const L = [['bridge-capital', 0, 4, 6]];
      for (let z = -12; z <= 10; z++) L.push(['hull-block', 0, 0, z], ['hull-block', 2, 0, z], ['hull-block', -2, 0, z]);
      for (let z = -10; z <= 6; z += 2) L.push(['armor-plate', 4, 0, z], ['armor-plate', -4, 0, z, 2]);
      L.push(['hangar-bay', 0, -2, -12], ['shield-gen-large', 0, 2, 0], ['power-reactor-large', 0, -2, 4]);
      for (const x of [-3, 0, 3]) L.push(['engine-capital', x, 0, 12]);
      L.push(['w-autocannon-t', 0, 3, -10], ['w-autocannon-t', 0, 3, 6], ['w-flak', 5, 0, -2, 16], ['w-flak', -5, 0, -2, 18], ['w-pulse-t', 0, -3, 2, 10]);
      return L;
    })()),
  },
};
export const ROLE_IDS = Object.keys(ROLES);

// Wing composition by danger (0 at a safe-zone edge .. 1 deep in the belt). rnd: () => 0..1
export function pickWing(danger, rnd = Math.random) {
  const pick = list => list[Math.floor(rnd() * list.length)];
  if (danger < 0.22) return ['interceptor'];
  if (danger < 0.45) return pick([['interceptor', 'interceptor'], ['missileboat'], ['interceptor', 'missileboat'], ['interceptor']]);
  if (danger < 0.7) return pick([['gunship', 'interceptor'], ['bomber', 'interceptor'], ['interceptor', 'interceptor', 'interceptor'], ['missileboat', 'interceptor'], ['gunship']]);
  if (danger > 0.8 && rnd() < 0.1) return ['carrier', 'interceptor', 'interceptor'];
  return pick([['gunship', 'gunship', 'interceptor'], ['bomber', 'bomber', 'interceptor'], ['gunship', 'missileboat', 'interceptor'], ['interceptor', 'interceptor', 'missileboat', 'bomber']]);
}

// Salvage rolled from a wreck. Returns { credits, items: {material: n}, part: id|null }.
export function rollLoot(role, partsByTier, rnd = Math.random) {
  const L = ROLES[role].loot;
  const credits = Math.round((L.credits[0] + rnd() * (L.credits[1] - L.credits[0])) / 5) * 5;
  const items = {};
  const keys = Object.keys(L.table), total = keys.reduce((a, k) => a + L.table[k], 0);
  for (let r = 0; r < L.rolls; r++) {
    let x = rnd() * total, k = keys[0];
    for (const key of keys) { x -= L.table[key]; if (x <= 0) { k = key; break; } }
    items[k] = (items[k] || 0) + 1 + Math.floor(rnd() * 3);
  }
  let part = null;
  if (rnd() < L.part) {
    const pool = partsByTier.filter(p => p.tier <= L.partTier && p.tier >= Math.max(1, L.partTier - 1));
    if (pool.length) part = pool[Math.floor(rnd() * pool.length)].id;
  }
  return { credits, items, part };
}
