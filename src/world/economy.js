// Station markets, refining and fabrication.
// Every station buys and sells every material. A station's price for a material is
//   mid = value * station multiplier * stock factor
// where the stock factor rises when the station runs short and falls when it is flooded. The pilot
// sells at the mid price and buys at mid * BUY_SPREAD. Stock drifts back to its target over time,
// and market events (shortages and gluts) move it around, so the best route changes.
import { MATERIALS, MATERIAL_IDS } from '../parts/api.js';
import { STATION_DEFS } from '../stations.js';

export const BUY_SPREAD = 1.25;   // stations sell to pilots 25% above what they pay
const RESTOCK_TAU = 480;          // seconds for stock to close ~63% of the gap to its target
const EVENT_EVERY = [200, 320];   // seconds between market events
const KIND_STOCK = { ore: 400, gas: 150, exotic: 8, component: 80 };

// Refinery and fabrication recipes. Each batch takes `time` play seconds and a credit fee, or can be
// rushed for RUSH_FEE x the fee. Margins grow with the rarity of the inputs.
export const RECIPES = {
  plates: { name: 'Alloy plates', in: { iron: 3, titanium: 1 }, out: { plates: 2 }, time: 12, fee: 4 },
  circuits: { name: 'Circuits', in: { copper: 3, crystal: 1 }, out: { circuits: 2 }, time: 20, fee: 8 },
  optics: { name: 'Optics', in: { crystal: 2, ice: 2 }, out: { optics: 2 }, time: 25, fee: 10 },
  cores: { name: 'Power cores', in: { iridium: 2, helium3: 2, exotic: 1 }, out: { cores: 4 }, time: 60, fee: 40 },
};
export const RUSH_FEE = 4;

export const stationDef = id => STATION_DEFS.find(s => s.id === id);

// Stock target of a material at a station.
export function stockTarget(st, k) {
  const m = MATERIALS[k];
  let t = KIND_STOCK[m.kind] ?? 100;
  if (st.sells?.includes(k)) t *= 4;
  if (k === 'exotic' && !['prism', 'anvil'].includes(st.id)) t = 2;
  if (k === 'cores' && st.id !== 'anvil') t = Math.round(t * 0.25);
  return t;
}
const stockFactor = (stock, target) => Math.min(1.4, Math.max(0.6, 1.4 - 0.4 * stock / Math.max(1, target)));

export function createEconomy({ getW, notify }) {
  const W = () => getW();
  function book(stId) {
    const w = W(), st = stationDef(stId);
    const b = (w.market[stId] ||= {});
    for (const k of MATERIAL_IDS) if (typeof b[k] !== 'number' || !Number.isFinite(b[k])) b[k] = stockTarget(st, k);
    return b;
  }
  function midAt(st, k, stock) {
    return MATERIALS[k].value * (st.prices?.[k] ?? 1) * stockFactor(stock, stockTarget(st, k));
  }
  // Price the pilot gets selling one unit now, and pays buying one.
  function quote(stId, k) {
    const st = stationDef(stId), b = book(stId);
    const mid = midAt(st, k, b[k]);
    return { sell: Math.max(1, Math.round(mid)), buy: Math.max(1, Math.round(mid * BUY_SPREAD)), stock: Math.floor(b[k]),
      trend: (st.prices?.[k] ?? 1) * stockFactor(b[k], stockTarget(st, k)) };
  }
  // Total for selling n units, walking the price down as stock rises.
  function sellValue(stId, k, n) {
    const st = stationDef(stId), b = book(stId);
    let total = 0, s = b[k];
    for (let i = 0; i < n; i++) { total += Math.max(1, Math.round(midAt(st, k, s))); s++; }
    return total;
  }
  function buyCost(stId, k, n) {
    const st = stationDef(stId), b = book(stId);
    let total = 0, s = b[k];
    for (let i = 0; i < n; i++) { total += Math.max(1, Math.round(midAt(st, k, s) * BUY_SPREAD)); s--; }
    return total;
  }
  function sell(S, stId, k, n) {
    n = Math.min(n | 0, S.cargo[k] | 0);
    if (n <= 0) return 0;
    const gain = sellValue(stId, k, n);
    S.cargo[k] -= n; S.credits += gain;
    book(stId)[k] += n;
    W().stats.earned += gain;
    return gain;
  }
  // Largest n the pilot can buy: stock, credits and free cargo space.
  function maxBuy(S, stId, k, free) {
    const b = book(stId);
    let n = Math.min(Math.floor(b[k]), Math.max(0, free | 0));
    while (n > 0 && buyCost(stId, k, n) > S.credits) n = Math.floor(n * 0.8);
    while (n >= 0 && buyCost(stId, k, n + 1) <= S.credits && n + 1 <= Math.min(Math.floor(b[k]), free)) n++;
    return Math.max(0, n);
  }
  function buy(S, stId, k, n, free) {
    n = Math.min(n | 0, maxBuy(S, stId, k, free));
    if (n <= 0) return 0;
    const cost = buyCost(stId, k, n);
    S.credits -= cost; S.cargo[k] += n;
    book(stId)[k] -= n;
    return n;
  }

  // ---------- refining ----------
  const canRun = (S, r, n) => Object.entries(RECIPES[r].in).every(([k, a]) => (S.cargo[k] | 0) >= a * n);
  function maxBatches(S, r) {
    let n = Infinity;
    for (const [k, a] of Object.entries(RECIPES[r].in)) n = Math.min(n, Math.floor((S.cargo[k] | 0) / a));
    return Math.max(0, Math.min(n, Math.floor(S.credits / RECIPES[r].fee)));
  }
  function queue(S, stId, r, n) {
    const R = RECIPES[r]; n |= 0;
    if (!R || n <= 0 || !canRun(S, r, n) || S.credits < R.fee * n) return false;
    const w = W();
    for (const [k, a] of Object.entries(R.in)) S.cargo[k] -= a * n;
    S.credits -= R.fee * n;
    const last = w.jobs.filter(j => j.st === stId).reduce((m, j) => Math.max(m, j.end), w.clock);
    w.jobs.push({ id: w.contracts.seq++, st: stId, r, n, end: last + R.time * n });
    return true;
  }
  // Rush: instant, paid in credits; outputs go straight to cargo (overflow is allowed, like refunds).
  function rush(S, r, n) {
    const R = RECIPES[r]; n |= 0;
    if (!R || n <= 0 || !canRun(S, r, n) || S.credits < R.fee * RUSH_FEE * n) return false;
    for (const [k, a] of Object.entries(R.in)) S.cargo[k] -= a * n;
    for (const [k, a] of Object.entries(R.out)) S.cargo[k] += a * n;
    S.credits -= R.fee * RUSH_FEE * n;
    return true;
  }
  // Finished jobs at this station go to cargo. Returns { got: {k: n}, waiting } .
  function collect(S, stId) {
    const w = W(), got = {};
    w.jobs = w.jobs.filter(j => {
      if (j.st !== stId || j.end > w.clock) return true;
      for (const [k, a] of Object.entries(RECIPES[j.r]?.out || {})) { S.cargo[k] += a * j.n; got[k] = (got[k] || 0) + a * j.n; }
      return false;
    });
    return { got, waiting: w.jobs.filter(j => j.st === stId).length };
  }
  const jobsAt = stId => W().jobs.filter(j => j.st === stId);

  // ---------- drift and events ----------
  let acc = 0;
  function tick(dt) {
    const w = W();
    w.clock += dt;
    acc += dt;
    if (acc < 2) return;
    const k1 = 1 - Math.exp(-acc / RESTOCK_TAU);
    acc = 0;
    for (const st of STATION_DEFS) {
      const b = book(st.id);
      for (const k of MATERIAL_IDS) b[k] += (stockTarget(st, k) - b[k]) * k1;
    }
    if (w.clock >= w.nextEvent) {
      w.nextEvent = w.clock + EVENT_EVERY[0] + Math.random() * (EVENT_EVERY[1] - EVENT_EVERY[0]);
      marketEvent();
    }
    // finished-job notice once per job
    for (const j of w.jobs) if (!j.told && j.end <= w.clock) {
      j.told = true;
      notify?.(`Refinery at ${stationDef(j.st)?.name}: ${RECIPES[j.r].name} ready to collect`, 'gold');
    }
  }
  const SHORT = ['A freighter convoy was lost', 'The smelters ran dry', 'A rival fleet bought out the stock', 'A dock strike stopped deliveries'];
  const GLUT = ['A salvage fleet dumped its haul', 'A mining guild flooded the market', 'An overstocked depot is clearing out'];
  function marketEvent() {
    const w = W();
    const st = STATION_DEFS[Math.floor(Math.random() * STATION_DEFS.length)];
    const pool = MATERIAL_IDS.filter(k => k !== 'exotic');
    const k = pool[Math.floor(Math.random() * pool.length)];
    const b = book(st.id), short = Math.random() < 0.6;
    b[k] = stockTarget(st, k) * (short ? 0.12 : 2.6);
    const why = (short ? SHORT : GLUT)[Math.floor(Math.random() * (short ? SHORT : GLUT).length)];
    const text = short ? `${st.name} is short of ${MATERIALS[k].name}: paying up to ${Math.round(quote(st.id, k).trend * 100)}% of base. ${why}.`
      : `${st.name} has a glut of ${MATERIALS[k].name}: cheap to buy. ${why}.`;
    w.news.unshift({ t: Math.round(w.clock), text });
    w.news.length = Math.min(w.news.length, 6);
    notify?.(`Market news: ${st.name} ${short ? 'needs' : 'is flooded with'} ${MATERIALS[k].name}`, short ? 'gold' : '');
  }

  return { quote, sellValue, buyCost, sell, buy, maxBuy, queue, rush, collect, jobsAt, maxBatches, canRun, tick, book, marketEvent };
}
