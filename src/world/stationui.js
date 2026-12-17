// Tabbed station overlay: Market, Supplies, Refinery, Contracts, Upgrades, Shipyard.
// Rendering is plain HTML strings into #stBody; one delegated click handler runs every action.
import { MATERIALS, MATERIAL_IDS } from '../parts/api.js';
import { STATION_DEFS } from '../stations.js';
import { RECIPES, RUSH_FEE, stationDef } from './economy.js';
import { LICENCES, DATA_CORES, unlocks } from './unlocks.js';
import { MAX_ACTIVE } from './contracts.js';
import { GROUPS, groupOf, swatch } from './cargohud.js';
import { poiById, coreName } from './poi.js';

const TABS = [['market', 'Market'], ['supplies', 'Supplies'], ['refinery', 'Refinery'], ['contracts', 'Contracts'], ['upgrades', 'Upgrades'], ['yard', 'Shipyard']];
const fmt = n => Math.floor(n).toLocaleString();
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const costList = o => Object.entries(o).map(([k, n]) => `${swatch(k)}${n} ${MATERIALS[k].name}`).join(' + ');
const dur = s => s >= 60 ? `${Math.floor(s / 60)}m ${String(Math.ceil(s % 60)).padStart(2, '0')}s` : `${Math.ceil(s)}s`;
const trendClass = t => (t > 1.12 ? 'good' : t < 0.9 ? 'bad' : '');

export function createStationUI(ctx) {
  // ctx: { econ, contracts, getS, getW, cap, used, refreshCargo, sfx, notify, save, upgrades, grantCore }
  const $ = id => document.getElementById(id);
  let tab = 'market', st = null;
  const body = $('stBody'), tabs = $('stTabs');
  tabs.innerHTML = TABS.map(([id, name]) => `<button type="button" role="tab" data-tab="${id}">${name}</button>`).join('');
  tabs.addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) { tab = b.dataset.tab; render(); } });

  const free = () => Math.max(0, ctx.cap() - ctx.used());
  function head() {
    const S = ctx.getS();
    $('stName').textContent = st.name; $('stBlurb').textContent = st.blurb;
    $('stCredits').textContent = fmt(S.credits) + ' cr';
    $('stHold').textContent = `Hold ${ctx.used()} / ${ctx.cap()}`;
    for (const b of tabs.children) { const on = b.dataset.tab === tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); }
    const active = ctx.contracts.active();
    const ready = active.filter(c => c.type === 'deliver' && c.st === st.id && c.have >= c.need).length;
    tabs.querySelector('[data-tab="contracts"]').dataset.badge = ready ? ready : '';
    const done = ctx.econ.jobsAt(st.id).filter(j => j.end <= ctx.getW().clock).length;
    tabs.querySelector('[data-tab="refinery"]').dataset.badge = done ? done : '';
  }

  // ---------- tabs ----------
  function market() {
    const S = ctx.getS(), W = ctx.getW();
    const rows = GROUPS.map(g => {
      const ids = MATERIAL_IDS.filter(k => groupOf(k) === g);
      return `<tr class="grp"><td colspan="4">${g.name}</td></tr>` + ids.map(k => {
        const q = ctx.econ.quote(st.id, k), n = S.cargo[k] | 0;
        return `<tr class="${n ? '' : 'none'}"><td>${swatch(k)}${MATERIALS[k].name}</td><td class="${trendClass(q.trend)}">${fmt(q.sell)}</td><td>${n}</td>
          <td class="acts"><button data-a="sell" data-k="${k}" data-n="1" ${n ? '' : 'disabled'}>1</button><button data-a="sell" data-k="${k}" data-n="${n}" ${n ? '' : 'disabled'}>All</button></td></tr>`;
      }).join('');
    }).join('');
    const oreValue = MATERIAL_IDS.filter(k => ['ore', 'gas'].includes(MATERIALS[k].kind)).reduce((a, k) => a + ctx.econ.sellValue(st.id, k, S.cargo[k] | 0), 0);
    return `<div class="st-cols"><section><h3>Sell cargo</h3>
      <p class="small">Green prices beat the usual rate. Selling a lot at once lowers the price; stock recovers over time.</p>
      <table class="mkt"><tr class="th"><td>Material</td><td>Pays</td><td>Hold</td><td></td></tr>${rows}</table>
      <button class="primary" data-a="sellOre" ${oreValue ? '' : 'disabled'}>Sell all ore and gas · ${fmt(oreValue)} cr</button></section>
      <section><h3>Market news</h3>${W.news.length ? '<ul class="news">' + W.news.map(n => `<li>${esc(n.text)}</li>`).join('') + '</ul>' : '<p class="small">Quiet markets. Events come every few minutes.</p>'}
      <h3>Best buyers</h3>${bestBuyers()}</section></div>`;
  }
  function bestBuyers() {
    const S = ctx.getS();
    const ids = MATERIAL_IDS.filter(k => (S.cargo[k] | 0) > 0);
    if (!ids.length) return '<p class="small">Carry something to compare stations.</p>';
    return '<table class="mkt">' + ids.map(k => {
      const best = STATION_DEFS.map(s => ({ s, p: ctx.econ.quote(s.id, k).sell })).sort((a, b) => b.p - a.p)[0];
      return `<tr><td>${swatch(k)}${MATERIALS[k].name}</td><td>${fmt(best.p)}</td><td class="small">${best.s.id === st.id ? 'here' : esc(best.s.name)}</td></tr>`;
    }).join('') + '</table>';
  }
  function supplies() {
    const S = ctx.getS(), W = ctx.getW(), f = free();
    const rows = GROUPS.map(g => `<tr class="grp"><td colspan="4">${g.name}</td></tr>` + MATERIAL_IDS.filter(k => groupOf(k) === g).map(k => {
      const q = ctx.econ.quote(st.id, k), max = ctx.econ.maxBuy(S, st.id, k, f), spec = st.sells?.includes(k);
      return `<tr><td>${swatch(k)}${MATERIALS[k].name}${spec ? ' <em class="tag">made here</em>' : ''}</td><td class="${trendClass(2 - q.trend)}">${fmt(q.buy)}</td><td>${q.stock}</td>
        <td class="acts"><button data-a="buy" data-k="${k}" data-n="1" ${max >= 1 ? '' : 'disabled'}>+1</button><button data-a="buy" data-k="${k}" data-n="10" ${max >= 10 ? '' : 'disabled'}>+10</button><button data-a="buy" data-k="${k}" data-n="${max}" ${max ? '' : 'disabled'}>Max</button></td></tr>`;
    }).join('')).join('');
    let broker = '';
    if (st.coreBroker) {
      broker = `<section><h3>Data core broker</h3><p class="small">Recovered blueprint data. Each core unlocks a family of ship parts for good. Capital cores are never sold; find them in deep wrecks and anomalies.</p>` +
        DATA_CORES.filter(c => c.price).map(c => {
          const own = W.cores.includes(c.id);
          return `<div class="up"><div><b>${esc(c.name)}</b><small>${esc(c.desc)}</small></div><button data-a="buyCore" data-id="${c.id}" ${own || S.credits < c.price ? 'disabled' : ''}>${own ? 'Owned' : fmt(c.price) + ' cr'}</button></div>`;
        }).join('') + '</section>';
    }
    return `<div class="st-cols"><section><h3>Buy supplies</h3><p class="small">Free hold space: ${f}. Stations sell at a markup; their own products are cheapest.</p>
      <table class="mkt"><tr class="th"><td>Material</td><td>Costs</td><td>Stock</td><td></td></tr>${rows}</table></section>${broker}</div>`;
  }
  function refinery() {
    const S = ctx.getS(), W = ctx.getW();
    const here = st.refinery || [];
    const cards = Object.entries(RECIPES).map(([id, r]) => {
      if (!here.includes(id)) {
        const where = STATION_DEFS.filter(s => s.refinery?.includes(id)).map(s => s.name).join(', ');
        return `<div class="rcp off"><b>${esc(r.name)}</b><small>${costList(r.in)} → ${costList(r.out)}</small><small>Made at ${esc(where)}</small></div>`;
      }
      const max = ctx.econ.maxBatches(S, id), can = ctx.econ.canRun(S, id, 1);
      return `<div class="rcp"><b>${esc(r.name)}</b><small>${costList(r.in)} → ${costList(r.out)}</small>
        <small>${r.time}s and ${r.fee} cr per batch, or rush for ${r.fee * RUSH_FEE} cr</small>
        <div class="row"><button data-a="queue" data-r="${id}" data-n="1" ${can && S.credits >= r.fee ? '' : 'disabled'}>Queue 1</button>
        <button data-a="queue" data-r="${id}" data-n="${max}" ${max > 1 ? '' : 'disabled'}>Queue ${max > 1 ? max : 'all'}</button>
        <button data-a="rush" data-r="${id}" data-n="1" ${can && S.credits >= r.fee * RUSH_FEE ? '' : 'disabled'}>Rush 1</button></div></div>`;
    }).join('');
    const jobs = ctx.econ.jobsAt(st.id);
    const jl = jobs.length ? jobs.map(j => {
      const R = RECIPES[j.r], total = R.time * j.n, left = Math.max(0, j.end - W.clock);
      return `<li><span>${j.n} × ${esc(R.name)}</span><div class="bar"><i style="width:${Math.min(100, (1 - left / Math.max(1, total)) * 100)}%"></i></div><small>${left > 0 ? dur(left) : 'ready'}</small></li>`;
    }).join('') : '<li class="small">No jobs running here.</li>';
    const away = W.jobs.filter(j => j.st !== st.id);
    return `<div class="st-cols"><section><h3>Refinery and fabrication</h3><p class="small">Turn ore into components worth more than their inputs. Queued jobs keep running while you fly; collect them here.</p>${cards}</section>
      <section><h3>Jobs here</h3><ul class="jobs">${jl}</ul><button class="primary" data-a="collect" ${jobs.some(j => j.end <= W.clock) ? '' : 'disabled'}>Collect finished</button>
      ${away.length ? `<h3>Elsewhere</h3><ul class="jobs">${away.map(j => `<li><span>${j.n} × ${esc(RECIPES[j.r].name)}</span><small>${esc(stationDef(j.st)?.name)} · ${j.end <= W.clock ? 'ready' : dur(j.end - W.clock)}</small></li>`).join('')}</ul>` : ''}</section></div>`;
  }
  function rewardText(r) {
    return [`<b class="gold">${fmt(r.credits)} cr</b>`, ...Object.entries(r.items || {}).map(([k, n]) => `${swatch(k)}${n} ${MATERIALS[k].name}`), r.core ? `<em class="tag core">${esc(coreName(r.core))}</em>` : ''].filter(Boolean).join(' · ');
  }
  function contracts() {
    const S = ctx.getS();
    const active = ctx.contracts.active();
    const al = active.length ? active.map(c => {
      const here = c.type === 'deliver' && c.st === st.id, issuer = stationDef(c.st)?.name;
      const prog = `${Math.min(c.have | 0, c.need)} / ${c.need}`;
      const where = c.type === 'deliver' ? (here ? 'Deliver here' : `Deliver at ${esc(issuer)}`) : c.type === 'survey' ? `Target marked: ${esc(poiById(c.target)?.name || '')}` : 'Pays out when complete';
      return `<div class="ct"><div><b>${esc(c.title)}</b><small>${esc(c.desc)}</small><small>${where} · ${prog}</small><small>${rewardText(c.reward)}</small>
        <div class="bar"><i style="width:${Math.min(100, (c.have | 0) / c.need * 100)}%"></i></div></div>
        <div class="col">${here ? `<button class="primary" data-a="deliver" data-id="${c.id}" ${(S.cargo[c.k] | 0) >= c.need ? '' : 'disabled'}>Deliver</button>` : ''}<button class="ghost" data-a="abandon" data-id="${c.id}">Drop</button></div></div>`;
    }).join('') : '<p class="small">No active contracts.</p>';
    const offers = ctx.contracts.offers(st.id);
    const full = active.length >= MAX_ACTIVE;
    const ol = offers.map(c => `<div class="ct"><div><b>${esc(c.title)}</b><small>${esc(c.desc)}</small><small>${rewardText(c.reward)}</small></div>
      <div class="col"><button data-a="accept" data-id="${c.id}" ${full ? 'disabled' : ''}>Accept</button></div></div>`).join('');
    return `<div class="st-cols"><section><h3>Board at ${esc(st.name)}</h3>${ol}${full ? `<p class="small">You hold ${MAX_ACTIVE} contracts: finish or drop one first.</p>` : ''}</section>
      <section><h3>Your contracts (${active.length}/${MAX_ACTIVE})</h3>${al}</section></div>`;
  }
  function upgrades() {
    const S = ctx.getS(), W = ctx.getW(), U = ctx.upgrades;
    const ups = Object.entries(U.list).map(([k, u]) => {
      const lvl = S.up[k], cost = U.cost(k, lvl), maxed = lvl >= U.max;
      return `<div class="up"><div><b>${esc(u.name)}</b><small>${esc(u.desc)}</small><div class="pips">${Array.from({ length: U.max + 1 }, (_, i) => `<i class="${i <= lvl ? 'on' : ''}"></i>`).join('')}</div></div>
        <button data-a="up" data-k="${k}" ${maxed || S.credits < cost ? 'disabled' : ''}>${maxed ? 'Max' : fmt(cost) + ' cr'}</button></div>`;
    }).join('');
    const lic = LICENCES.map(l => {
      const own = W.licence >= l.tier, prev = W.licence >= l.tier - 1, wrongSt = l.station && l.station !== st.id;
      const can = !own && prev && !wrongSt && S.credits >= l.credits && Object.entries(l.mats).every(([k, n]) => (S.cargo[k] | 0) >= n);
      const price = [`${fmt(l.credits)} cr`, ...Object.entries(l.mats).map(([k, n]) => `${n} ${MATERIALS[k].name}`)].join(' + ');
      return `<div class="up"><div><b>${esc(l.name)}</b><small>${esc(l.desc)}${wrongSt && !own ? ` · issued at ${esc(stationDef(l.station).name)}` : ''}</small><small>${price}</small></div>
        <button data-a="licence" data-t="${l.tier}" ${can ? '' : 'disabled'}>${own ? 'Held' : !prev ? 'Locked' : 'Buy'}</button></div>`;
    }).join('');
    return `<div class="st-cols"><section><h3>Ship upgrades</h3>${ups}</section><section><h3>Licences</h3>
      <p class="small">Part tiers you may build. Tier 1 is free. Weapons, shields and capital parts also need data cores.</p>${lic}</section></div>`;
  }
  function yard() {
    const W = ctx.getW(), yt = unlocks.yardTier(st.id);
    const cores = DATA_CORES.map(c => `<li class="${W.cores.includes(c.id) ? 'own' : ''}"><b>${esc(c.name)}</b><small>${esc(c.desc)} · ${W.cores.includes(c.id) ? 'owned' : c.price ? 'salvage or Prism broker' : 'salvage only'}</small></li>`).join('');
    const yards = STATION_DEFS.map(s => `<li><b>${esc(s.name)}</b><small>builds up to tier ${s.yardTier}</small></li>`).join('');
    return `<div class="st-cols"><section><h3>${esc(st.name)} shipyard</h3>
      <p>This yard builds parts up to <b>tier ${yt}</b>. Your licence covers <b>tier ${W.licence}</b>.</p>
      <p class="small">Parts cost materials from your hold. Big hulls need plates and circuits; capital parts need power cores, iridium and exotic matter.</p>
      <button class="primary" data-a="yard">Open the shipyard</button><h3>Yards</h3><ul class="cores">${yards}</ul></section>
      <section><h3>Data cores (${W.cores.length}/${DATA_CORES.length})</h3><ul class="cores">${cores}</ul></section></div>`;
  }
  const VIEWS = { market, supplies, refinery, contracts, upgrades, yard };

  function render(station) {
    if (station) st = stationDef(station.id) || station;
    if (!st) return;
    head();
    const y = body.scrollTop;
    body.innerHTML = VIEWS[tab]();
    body.scrollTop = y;
  }
  body.addEventListener('click', e => {
    const b = e.target.closest('button[data-a]'); if (!b || !st || b.disabled) return;
    const S = ctx.getS(), W = ctx.getW(), a = b.dataset.a, k = b.dataset.k, n = +b.dataset.n || 0, sfx = ctx.sfx;
    switch (a) {
      case 'sell': { const g = ctx.econ.sell(S, st.id, k, n); if (g) { sfx.blip(990, 0.15); ctx.notify(`Sold ${n} ${MATERIALS[k].name} for ${fmt(g)} credits`, 'gold'); } break; }
      case 'sellOre': {
        let total = 0;
        for (const id of MATERIAL_IDS) if (['ore', 'gas'].includes(MATERIALS[id].kind)) total += ctx.econ.sell(S, st.id, id, S.cargo[id] | 0);
        if (total) { sfx.blip(990, 0.2); ctx.notify(`Sold ore and gas for ${fmt(total)} credits`, 'gold'); }
        break;
      }
      case 'buy': { const got = ctx.econ.buy(S, st.id, k, n, free()); if (got) sfx.blip(620, 0.12, 'triangle', 0.15); break; }
      case 'buyCore': {
        const c = DATA_CORES.find(x => x.id === b.dataset.id);
        if (c?.price && S.credits >= c.price && !W.cores.includes(c.id)) { S.credits -= c.price; ctx.grantCore(c.id, 'bought'); }
        break;
      }
      case 'queue': if (ctx.econ.queue(S, st.id, b.dataset.r, n)) { sfx.blip(520, 0.2, 'triangle', 0.18); ctx.notify(`Queued ${n} × ${RECIPES[b.dataset.r].name}`); } break;
      case 'rush': if (ctx.econ.rush(S, b.dataset.r, n)) { sfx.blip(760, 0.25, 'triangle', 0.2); ctx.notify(`Rushed ${RECIPES[b.dataset.r].name}`, 'gold'); } break;
      case 'collect': ctx.collect(st.id); break;
      case 'accept': if (ctx.contracts.accept(st.id, +b.dataset.id)) sfx.blip(660, 0.2, 'triangle', 0.18); break;
      case 'abandon': ctx.contracts.abandon(+b.dataset.id); break;
      case 'deliver': if (ctx.contracts.deliver(st.id, +b.dataset.id)) sfx.blip(520, 0.4, 'triangle', 0.25); break;
      case 'up': ctx.upgrades.buy(k); break;
      case 'licence': {
        const l = LICENCES.find(x => x.tier === +b.dataset.t);
        if (!l || W.licence !== l.tier - 1 || (l.station && l.station !== st.id) || S.credits < l.credits || !Object.entries(l.mats).every(([m, c]) => (S.cargo[m] | 0) >= c)) break;
        S.credits -= l.credits;
        for (const [m, c] of Object.entries(l.mats)) S.cargo[m] -= c;
        W.licence = l.tier;
        sfx.blip(440, 0.5, 'triangle', 0.25);
        ctx.notify(`${l.name} granted: you may build tier ${l.tier} parts`, 'gold');
        break;
      }
      case 'yard': $('openYard')?.click(); return;
    }
    ctx.refreshCargo(); render(); ctx.save();
  });
  return { render, get tab() { return tab; }, get station() { return st; }, setTab(t) { if (VIEWS[t]) { tab = t; render(); } } };
}
