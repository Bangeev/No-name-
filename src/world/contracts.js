// Contract board. Every station posts three offers; a pilot holds up to MAX_ACTIVE at once.
//  deliver  bring N of a material to the issuing station (turn in there)
//  bounty   destroy N raiders anywhere (progress follows S.kills)
//  salvage  recover N cargo containers from derelict wrecks
//  survey   pulse the scanner within SURVEY_R of a named site (its bearing is marked)
// Bounty, salvage and survey pay out the moment they are complete. Rewards are credits, plus
// components or a data core on the better contracts.
import { MATERIALS } from '../parts/api.js';
import { STATION_DEFS } from '../stations.js';
import { ALL_POIS, poiById, coreName } from './poi.js';
import { DATA_CORES } from './unlocks.js';

export const MAX_ACTIVE = 4;
export const SURVEY_R = 3000;
const OFFERS = 3, STALE = 900;
const round10 = x => Math.max(10, Math.round(x / 10) * 10);
const pick = a => a[Math.floor(Math.random() * a.length)];
const rint = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

export function createContracts({ getW, getS, notify, onReward }) {
  const W = () => getW(), C = () => W().contracts;
  const tier = () => W().licence;

  function make(st) {
    const w = W(), T = tier(), id = C().seq++;
    const roll = Math.random();
    const base = { id, st: st.id, created: w.clock };
    // deliver is the backbone; the others open up as the pilot progresses
    const type = roll < 0.45 ? 'deliver' : roll < 0.65 ? 'bounty' : roll < 0.82 ? 'salvage' : 'survey';
    let c;
    if (type === 'deliver') {
      const pool = [...st.wants];
      if (T >= 2) pool.push('plates', 'circuits');
      if (T >= 3) pool.push('optics', 'iridium', 'helium3');
      if (T >= 4) pool.push('cores');
      const k = pick(pool), m = MATERIALS[k];
      const n = m.kind === 'component' ? rint(4, 10) * T : m.value >= 30 ? rint(6, 14) + 4 * T : rint(14, 30) + 10 * T;
      c = { ...base, type, k, need: n, title: `Deliver ${n} ${m.name}`, desc: `${st.name} needs ${m.name.toLowerCase()} on short notice.`,
        reward: { credits: round10(n * m.value * (1.55 + Math.random() * 0.25)) } };
    } else if (type === 'bounty') {
      const n = rint(2, 3) + T;
      c = { ...base, type, need: n, title: `Bounty: ${n} raiders`, desc: 'Raider wings hunt beyond the station safe zones. Destroy them anywhere.',
        reward: { credits: round10(n * (170 + 70 * T)) } };
    } else if (type === 'salvage') {
      const n = rint(2, 3) + (T >= 3 ? 1 : 0);
      c = { ...base, type, need: n, title: `Recover ${n} salvage containers`, desc: 'Strip cargo containers from derelict wrecks. Hold the salvage key next to one.',
        reward: { credits: round10(n * 220 * (0.8 + T * 0.3)), items: { [pick(['plates', 'circuits'])]: rint(3, 6) * T } } };
    } else {
      const done = new Set(C().active.filter(a => a.type === 'survey').map(a => a.target));
      const near = ALL_POIS.filter(p => !done.has(p.id))
        .map(p => ({ p, d: p.pos.distanceTo({ x: st.pos[0], y: st.pos[1], z: st.pos[2] }) }))
        .sort((a, b) => (w.discovered.includes(a.p.id) - w.discovered.includes(b.p.id)) || a.d - b.d).slice(0, 5);
      const t = pick(near);
      c = { ...base, type, target: t.p.id, need: 1, title: `Survey ${t.p.name}`, desc: `Fly to ${t.p.name} (${(t.d / 1000).toFixed(1)} km from here) and pulse your scanner within ${SURVEY_R / 1000} km of it.`,
        reward: { credits: round10(300 + t.d * 0.12) } };
    }
    // the better contracts carry a data core the pilot does not own yet
    const missing = DATA_CORES.filter(d => d.tier <= Math.min(4, T + 1) && !w.cores.includes(d.id));
    if (c.type !== 'deliver' && missing.length && Math.random() < 0.22) {
      c.reward.core = pick(missing).id;
      c.reward.credits = round10(c.reward.credits * 0.6);
    }
    return c;
  }
  // Fills a station's board. Old offers are replaced.
  function offers(stId) {
    const st = STATION_DEFS.find(s => s.id === stId), w = W();
    let list = (C().offers[stId] || []).filter(o => w.clock - o.created < STALE);
    while (list.length < OFFERS) list.push(make(st));
    C().offers[stId] = list;
    return list;
  }
  function accept(stId, id) {
    const list = C().offers[stId] || [], o = list.find(x => x.id === id);
    if (!o || C().active.length >= MAX_ACTIVE) return false;
    C().offers[stId] = list.filter(x => x !== o);
    const S = getS(), w = W();
    o.have = 0;
    if (o.type === 'bounty') o.base = S.kills | 0;
    if (o.type === 'salvage') o.base = w.stats.salvaged | 0;
    C().active.push(o);
    return true;
  }
  function abandon(id) { C().active = C().active.filter(a => a.id !== id); }
  function pay(c) {
    const S = getS();
    S.credits += c.reward.credits || 0;
    for (const [k, n] of Object.entries(c.reward.items || {})) S.cargo[k] = (S.cargo[k] | 0) + n;
    W().stats.earned += c.reward.credits || 0;
    C().done++;
    C().active = C().active.filter(a => a !== c);
    onReward?.(c);
    const extra = [...Object.entries(c.reward.items || {}).map(([k, n]) => `${n} ${MATERIALS[k].name}`), c.reward.core ? coreName(c.reward.core) : null].filter(Boolean);
    notify?.(`Contract complete: ${c.title}. +${c.reward.credits} credits${extra.length ? ', ' + extra.join(', ') : ''}`, 'gold');
  }
  // Delivery turn-in at the issuing station.
  function deliver(stId, id) {
    const S = getS(), c = C().active.find(a => a.id === id);
    if (!c || c.type !== 'deliver' || c.st !== stId || (S.cargo[c.k] | 0) < c.need) return false;
    S.cargo[c.k] -= c.need;
    pay(c);
    return true;
  }
  // Called every frame or so: progress for bounty and salvage, survey checks on scan.
  function tick() {
    const S = getS(), w = W();
    for (const c of [...C().active]) {
      if (c.type === 'bounty') c.have = Math.max(0, (S.kills | 0) - c.base);
      else if (c.type === 'salvage') c.have = Math.max(0, (w.stats.salvaged | 0) - c.base);
      else if (c.type === 'deliver') c.have = Math.min(c.need, S.cargo[c.k] | 0);
      if (c.type !== 'deliver' && c.type !== 'survey' && c.have >= c.need) pay(c);
    }
  }
  function onScan(pos) {
    for (const c of [...C().active]) {
      if (c.type !== 'survey') continue;
      const p = poiById(c.target);
      if (p && p.pos.distanceTo(pos) < SURVEY_R) { c.have = 1; pay(c); }
    }
  }
  const surveyTargets = () => C().active.filter(c => c.type === 'survey').map(c => poiById(c.target)).filter(Boolean);
  return { offers, accept, abandon, deliver, tick, onScan, surveyTargets, active: () => C().active };
}
