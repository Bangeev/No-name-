// Loot tables shared by wrecks, anomaly caches and combat drops.
// rollLoot(table, rng, depth) -> { credits, items: { materialId: n } }. `rng` is any () => [0,1)
// function (seeded for world loot, Math.random for combat). `depth` 0..1 scales amounts and rarity
// with distance from Haven Ring.
//
// Combat can call rollLoot(LOOT.raider, Math.random, depth) for a raider's cargo pod and
// LOOT.elite for tougher enemies.
export const LOOT = {
  // A raider's cargo pod: mostly common ore, sometimes components, rarely iridium.
  raider: { credits: [40, 90], rolls: 1, entries: [
    { k: 'iron', w: 20, n: [5, 10] }, { k: 'copper', w: 16, n: [4, 8] }, { k: 'ice', w: 12, n: [4, 9] },
    { k: 'titanium', w: 12, n: [3, 6] }, { k: 'crystal', w: 7, n: [2, 4] }, { k: 'plates', w: 8, n: [2, 4] },
    { k: 'circuits', w: 5, n: [1, 3] }, { k: 'iridium', w: 3, n: [1, 3], deep: true }] },
  elite: { credits: [150, 320], rolls: 2, entries: [
    { k: 'plates', w: 10, n: [3, 6] }, { k: 'circuits', w: 10, n: [2, 4] }, { k: 'optics', w: 6, n: [1, 3] },
    { k: 'iridium', w: 6, n: [2, 4] }, { k: 'helium3', w: 5, n: [2, 4] }, { k: 'cores', w: 2, n: [1, 2], deep: true }] },
  // Wreck cargo containers.
  wreck: { credits: [60, 200], rolls: 2, entries: [
    { k: 'plates', w: 14, n: [3, 8] }, { k: 'circuits', w: 12, n: [2, 6] }, { k: 'optics', w: 7, n: [1, 4] },
    { k: 'titanium', w: 8, n: [4, 10] }, { k: 'crystal', w: 6, n: [2, 5] }, { k: 'iridium', w: 7, n: [2, 6], deep: true },
    { k: 'helium3', w: 6, n: [2, 6], deep: true }, { k: 'cores', w: 3, n: [1, 2], deep: true }] },
  // Anomaly caches: the rare stuff.
  cache: { credits: [300, 700], rolls: 3, entries: [
    { k: 'exotic', w: 8, n: [1, 3] }, { k: 'cores', w: 6, n: [1, 3] }, { k: 'optics', w: 6, n: [2, 5] },
    { k: 'iridium', w: 6, n: [3, 8] }, { k: 'helium3', w: 5, n: [3, 8] }] },
};

const pick = (rng, [a, b]) => a + Math.floor(rng() * (b - a + 1));
export function rollLoot(table, rng = Math.random, depth = 0.5) {
  const items = {};
  const pool = table.entries.filter(e => !e.deep || depth > 0.35);
  const total = pool.reduce((s, e) => s + e.w * (e.deep ? depth : 1), 0);
  for (let r = 0; r < table.rolls; r++) {
    let t = rng() * total;
    for (const e of pool) {
      t -= e.w * (e.deep ? depth : 1);
      if (t <= 0) { items[e.k] = (items[e.k] || 0) + Math.max(1, Math.round(pick(rng, e.n) * (0.8 + depth * 0.6))); break; }
    }
  }
  const credits = Math.round(pick(rng, [table.credits[0] / 10, table.credits[1] / 10]) * (0.8 + depth * 0.8)) * 10;
  return { credits, items };
}
