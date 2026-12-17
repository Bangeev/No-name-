// Persistent universe state, stored in the save as S.world. Everything here is the player's own,
// except `ws`: the shared-world values (salvaged containers, mined veins and shards, siphoned gas)
// of this player's solo universe. In a friend's room the host's values replace it for the session.
export const WORLD_V = 1;
// Valid shared-world keys (also used by net.js to validate peer messages).
export const WS_KEY = /^(pv:\d{1,2}:\d{1,2}|ax:[a-z0-9-]{2,16}:\d{1,3}|gp:-?\d{1,6},-?\d{1,6},-?\d{1,6}:\d{1,4}|wc:[a-z0-9-]{2,16}:\d{1,2})$/;

export function defaultWorld() {
  return {
    v: WORLD_V,
    clock: 0,              // play seconds: refinery jobs, market drift and contract timers run on this
    discovered: [],        // POI ids found with the scanner
    cores: [],             // data core ids owned (part unlocks)
    licence: 1,            // largest part tier the pilot may build
    market: {},            // station id -> { material id -> stock }
    nextEvent: 240,        // clock time of the next market event
    news: [],              // recent market events, newest first: { t, text }
    jobs: [],              // refinery jobs: { id, st, r, n, end }
    contracts: { offers: {}, active: [], done: 0, seq: 1 },
    ws: {},                // shared-world values for the solo universe: key -> remaining fraction (0 = gone)
    kills: null,           // S.kills seen last frame (bounty progress)
    stats: { salvaged: 0, scans: 0, earned: 0 },
  };
}

const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const arr = v => (Array.isArray(v) ? v : []);
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

// Fills in missing fields of an older or partial save. Never throws.
export function migrateWorld(w) {
  const d = defaultWorld();
  w = obj(w);
  const c = obj(w.contracts);
  return {
    ...d,
    ...w,
    v: WORLD_V,
    clock: num(w.clock, 0),
    discovered: arr(w.discovered).filter(x => typeof x === 'string'),
    cores: arr(w.cores).filter(x => typeof x === 'string'),
    licence: Math.max(1, Math.min(4, num(w.licence, 1) | 0)),
    market: obj(w.market),
    nextEvent: num(w.nextEvent, d.nextEvent),
    news: arr(w.news).slice(0, 6),
    jobs: arr(w.jobs).filter(j => j && typeof j.st === 'string' && typeof j.r === 'string'),
    contracts: { offers: obj(c.offers), active: arr(c.active), done: num(c.done, 0), seq: num(c.seq, 1) },
    ws: obj(w.ws),
    kills: w.kills ?? null,
    stats: { ...d.stats, ...obj(w.stats) },
  };
}
