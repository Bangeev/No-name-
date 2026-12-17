// The universe layer: resources, points of interest, scanner, salvage, radiation, economy, contracts
// and the station overlay. main.js creates one World and calls a handful of hooks (all marked
// `// [world]` there); net.js syncs the shared-world values through world.net*.
//
// Shared-world values (`ws`): key -> remaining fraction 0..1, lower-only, like mined rocks.
//   pv:<body>:<vein>      planetesimal vein
//   ax:<site>:<shard>     exotic shard at an anomaly or nova remnant
//   gp:<rock id>          helium-3 gas pocket in an ice rock
//   wc:<poi>:<container>  salvage container (0 = looted; claimed through the host)
import * as THREE from 'three';
import { MATERIALS } from '../parts/api.js';
import { hud } from '../ui/hud.js';
import { quality } from '../quality.js';
import { gasPocket } from '../asteroids.js';
import { migrateWorld, WS_KEY } from './state.js';
import { createEconomy } from './economy.js';
import { createContracts } from './contracts.js';
import { unlocks, coreDef } from './unlocks.js';
import { LOOT, rollLoot } from './loot.js';
import { ALL_POIS, depthAt, coreName } from './poi.js';
import { createPlanetesimals } from './planetesimals.js';
import { createWrecks, CRATE_ON, CRATE_CORE } from './wrecks.js';
import { createAnomalies } from './anomalies.js';
import { createScannerFx, SCAN_RANGE, SIGNAL_RANGE, DEPOSIT_RANGE, SCAN_COOLDOWN } from './scanner.js';
import { createCargoHud } from './cargohud.js';
import { createStationUI } from './stationui.js';
import './world.css';

export const WORLD_KEYS = { salvage: 'KeyG', scan: 'KeyN' };
const SALVAGE_REACH = 34, SALVAGE_TIME = 2.6, CORE_TIME = 4;
const SIPHON_RATE = 0.6; // helium-3 units per second with the starter beam

// Optional hooks from other systems (shields/power): any module in src/systems/ that exports these
// functions, at top level or on an exported object, is picked up at start.
//   spawnExoticField(pos: Vector3, radius: number, opts: { duration }) -> visual/hazard field at a nova remnant
//   drainShields(amount: number) -> amount NOT absorbed by shields (goes to hull)
const sys = {};
const SYS_MODULES = import.meta.glob('../systems/*.js');
Promise.all(Object.values(SYS_MODULES).map(f => f().catch(() => null))).then(mods => {
  for (const m of mods) if (m) for (const v of [m, ...Object.values(m)]) {
    if (!v || (typeof v !== 'object' && typeof v !== 'function')) continue;
    for (const name of ['spawnExoticField', 'drainShields']) if (typeof v[name] === 'function' && !sys[name]) sys[name] = v[name].bind(v);
  }
});

export function createWorld(g) {
  // g: scene, camera, ship, sfx, particles, stations, pirates, getS(), toast(), cap(), used(), refreshCargo(),
  //    drain(amount), upgrades {list, cost, max, buy(k)}, save(), mode, wrecked, yardActive, net, field
  let S = null, W = null, shared = null;
  const $ = id => document.getElementById(id);
  $('hud').insertAdjacentHTML('beforeend', '<div id="wPrompt" hidden><span></span><div class="bar"><i></i></div></div>' +
    '<div id="wRad" hidden></div><div id="wRadFx"></div>' +
    '<div id="wTouch" hidden><button id="wScan" type="button">Scan</button><button id="wSalvage" type="button" hidden>Salvage</button></div>');
  const notify = (text, kind = '') => { hud.notice(text, kind); if (HUD_STUB) g.toast(text, kind); };
  const HUD_STUB = /\{\s*\}\s*,?\s*$/.test(String(hud.notice));

  const econ = createEconomy({ getW: () => W, notify });
  const grantCore = (id, how) => {
    const d = coreDef(id);
    if (unlocks.grantCore(id)) { notify(`Data core ${how || 'recovered'}: ${coreName(id)}. Unlocks ${d?.desc || 'new parts'}`, 'gold'); g.sfx.blip(880, 0.5, 'triangle', 0.25); }
    else { const v = 500 * (d?.tier || 2); S.credits += v; notify(`Duplicate data core sold to a broker for ${v} credits`, 'gold'); }
  };
  const contracts = createContracts({ getW: () => W, getS: () => S, notify, onReward: c => { if (c.reward.core) grantCore(c.reward.core, 'earned'); g.refreshCargo(); g.save(); } });
  const bodies = createPlanetesimals(g.scene);
  const wrecks = createWrecks(g.scene);
  const anomalies = createAnomalies(g.scene, { onNova: (site, n) => onNova(site, n) });
  const scanFx = createScannerFx(g.scene);
  const cargoHud = createCargoHud($('ores'));
  const containers = [...wrecks.containers, ...anomalies.caches()];

  // ---------- shared-world values ----------
  const vals = () => shared || W.ws;
  const value = k => vals()[k] ?? 1;
  const veinById = new Map(bodies.allVeins().map(v => [v.id, v]));
  const shardById = () => new Map(anomalies.allShards().map(s => [s.id, s]));
  function applyVisual(key, f) {
    if (key.startsWith('pv:')) { const v = veinById.get(key); if (v) bodies.setVein(v, f); }
    else if (key.startsWith('ax:')) { const s = shardById().get(key); if (s) anomalies.setShard(s, f); }
    else if (key.startsWith('wc:') && f <= 0) markLooted(key);
  }
  function markLooted(key) {
    const c = containers.find(x => x.key === key);
    if (!c || c.looted) return;
    c.looted = true;
    c.mesh.setColorAt(c.inst, new THREE.Color('#1a1c20')); c.mesh.instanceColor.needsUpdate = true;
  }
  // Lower-only update; returns true when something changed.
  function setValue(key, f) {
    f = Math.max(0, Math.min(1, f));
    const m = vals(), old = m[key] ?? 1;
    if (f >= old) return false;
    m[key] = f <= 0.0005 ? 0 : Math.round(f * 1e4) / 1e4;
    applyVisual(key, m[key]);
    return true;
  }
  function resetVisuals() {
    for (const v of veinById.values()) { v.hp = v.maxHp; v.taken = 0; v.dead = false; v.body.dirty.add(v); }
    for (const s of anomalies.allShards()) { s.hp = s.maxHp; s.taken = 0; s.dead = false; s.site.setShard(s); }
    for (const c of containers) if (c.looted) {
      c.looted = false; c.mesh.setColorAt(c.inst, c.core ? CRATE_CORE : CRATE_ON); c.mesh.instanceColor.needsUpdate = true;
    }
  }
  const applyAll = () => { for (const [k, f] of Object.entries(vals())) applyVisual(k, f); };
  const dirty = new Map();
  const publish = (key, f) => { const r = g.net?.role; if (r === 'host' || r === 'guest') dirty.set(key, f); };

  // ---------- attach to a save ----------
  function attach(state) {
    S = state;
    S.world = W = migrateWorld(S.world);
    unlocks.bind(W);
    const ep = anomalies.nova?.def.id;
    for (const k of Object.keys(W.ws)) if (!WS_KEY.test(k) || (k.startsWith('ax:nv') && !k.startsWith(`ax:${ep}:`))) delete W.ws[k];
    if (W.kills === null) W.kills = S.kills | 0;
    shared = null; pending.clear();
    resetVisuals(); applyAll();
    signals.clear(); deposits.length = 0;
    cargoHud.refresh(S.cargo);
  }

  // ---------- mining ----------
  // ray: a THREE.Raycaster (as main.js uses for the rocks)
  function raycast(ray, from, range, field) {
    let best = field.raycast(ray, from, range);
    for (const h of [bodies.raycast(ray.ray, from, range), anomalies.raycast(ray.ray, from, range)]) if (h && (!best || h.distance < best.distance)) best = h;
    return best;
  }
  // Extracts from whatever the beam holds. Returns { n, type, siphon }.
  function extract(it, dmg, dt, field) {
    if (it.world) {
      const n = it.kind === 'vein' ? bodies.mine(it, dmg) : anomalies.mine(it, dmg);
      const f = it.dead ? 0 : it.hp / it.maxHp;
      const m = vals();
      if (f < (m[it.id] ?? 1)) { m[it.id] = f <= 0.0005 ? 0 : Math.round(f * 1e4) / 1e4; publish(it.id, m[it.id]); }
      return { n, type: it.type };
    }
    const gp = gasPocket(it), key = 'gp:' + it.id;
    if (gp > 0 && value(key) > 0) {
      const left = Math.round(value(key) * gp);
      it._sip = (it._sip || 0) + dt * SIPHON_RATE * Math.sqrt(Math.max(0.2, dmg / Math.max(dt, 1e-4) / 22));
      let n = Math.min(left, Math.floor(it._sip));
      it._sip -= n;
      if (n > 0) { setValue(key, (left - n) / gp); publish(key, vals()[key]); }
      if (left - n <= 0) notify('Gas pocket empty: the beam bites into the ice again');
      return { n, type: 'helium3', siphon: true };
    }
    const n = field.mine(it, dmg);
    g.net?.mined(it);
    return { n, type: it.type };
  }
  function targetInfo(it) {
    if (it.world) return { name: it.label, color: MATERIALS[it.type].color, info: `${it.units - it.taken} units left` };
    const gp = gasPocket(it), left = gp ? Math.round(value('gp:' + it.id) * gp) : 0;
    if (left > 0) return { name: 'Ice asteroid · gas pocket', color: MATERIALS.helium3.color, info: `${left} Helium-3 to siphon` };
    return { name: `${MATERIALS[it.type].name} asteroid`, color: MATERIALS[it.type].color, info: `${it.units - it.taken} units left` };
  }
  const beamColor = (it, siphon) => (siphon ? MATERIALS.helium3.color : MATERIALS[it.type]?.color);

  // ---------- loot ----------
  function grantLoot(loot, where) {
    S.credits += loot.credits;
    const parts = [];
    for (const [k, n] of Object.entries(loot.items)) { S.cargo[k] = (S.cargo[k] | 0) + n; parts.push(`${n} ${MATERIALS[k].name}`); }
    notify(`${where}: +${loot.credits} credits${parts.length ? ', ' + parts.join(', ') : ''}`, 'gold');
    if (g.used() > g.cap()) notify('Hold over capacity: sell or build before mining more', 'warn');
    g.refreshCargo(Object.keys(loot.items)[0]);
  }
  function raiderLoot(l) {
    const loot = rollLoot(LOOT.raider, Math.random, depthAt(g.ship.pos));
    loot.credits = l.credits ?? loot.credits;
    grantLoot(loot, 'Cargo pod');
    g.sfx.blip(780, 0.25, 'triangle', 0.2);
  }

  // ---------- salvage ----------
  const pending = new Set();
  let salvageT = 0, holding = false, slot = null;
  function finishSalvage(c) {
    const r = g.net?.role;
    if (r === 'guest') {
      if (pending.has(c.key)) return;
      pending.add(c.key); g.net.worldClaim(c.key);
      setTimeout(() => pending.delete(c.key), 6000);
      return;
    }
    if (value(c.key) <= 0) { markLooted(c.key); return; }
    setValue(c.key, 0); if (r === 'host') g.net.worldValue(c.key, 0);
    payContainer(c);
  }
  function payContainer(c) {
    W.stats.salvaged++;
    grantLoot(c.loot, `Salvaged ${c.site || 'container'}`);
    if (c.core) grantCore(c.core, 'recovered');
    const col = new THREE.Color(c.core ? '#5fd8ff' : '#ffb347').multiplyScalar(3), v = new THREE.Vector3();
    for (let i = 0; i < 40; i++) g.particles.emit(c.pos, v.randomDirection().multiplyScalar(10 + Math.random() * 25), col, 1.6, 0.8, 0);
    g.sfx.blip(520, 0.35, 'triangle', 0.22); g.sfx.blip(780, 0.3, 'triangle', 0.18);
    g.save();
  }
  function updateSalvage(dt) {
    const can = g.mode === 'flight' && !g.wrecked;
    slot = can ? nearestContainer() : null;
    const el = $('wPrompt');
    if (!slot) { salvageT = 0; el.hidden = true; touchSalvage(false); return; }
    const need = slot.core ? CORE_TIME : SALVAGE_TIME;
    if (holding) salvageT += dt; else salvageT = Math.max(0, salvageT - dt * 2);
    const k = Math.min(1, salvageT / need);
    el.hidden = false;
    const label = `${slot.core ? 'Data core vault' : 'Cargo container'} · ${slot.site}`;
    const text = holding ? `Salvaging ${label}` : `Hold ${quality.isTouch ? 'Salvage' : 'G'} to salvage: ${label}`;
    if (el.firstChild.textContent !== text) el.firstChild.textContent = text;
    el.lastChild.firstChild.style.width = (k * 100).toFixed(1) + '%';
    touchSalvage(true);
    if (holding && Math.random() < dt * 30) {
      const v = new THREE.Vector3().subVectors(slot.pos, g.ship.pos).multiplyScalar(-0.6).add(new THREE.Vector3().randomDirection().multiplyScalar(6));
      g.particles.emit(slot.pos, v, new THREE.Color(slot.core ? '#5fd8ff' : '#ffb347').multiplyScalar(2.5), 1.2, 0.5, 0);
    }
    if (k >= 1) { salvageT = 0; holding = false; finishSalvage(slot); }
  }
  function nearestContainer() {
    let best = null, bd = SALVAGE_REACH + 8;
    const p = g.ship.pos;
    const w = wrecks.nearest(p, bd);
    if (w) { best = w; bd = w.pos.distanceTo(p); }
    for (const c of anomalies.caches()) if (!c.looted && c.pos.distanceTo(p) < bd) { best = c; bd = c.pos.distanceTo(p); }
    return best && !pending.has(best.key) ? best : null;
  }

  // ---------- discovery, scanner, markers ----------
  const signals = new Map();  // poi id -> expiry time
  const deposits = [];        // { pos (live ref), name, color, until }
  let scanCd = 0, clock = 0;
  const isFound = id => W.discovered.includes(id);
  function discover(p, how) {
    if (isFound(p.id)) return false;
    W.discovered.push(p.id);
    notify(`${how === 'scan' ? 'Scanned' : 'Discovered'} ${p.kind}: ${p.name}`, 'gold');
    return true;
  }
  function scan() {
    if (g.mode !== 'flight' || g.wrecked) return;
    if (scanCd > 0) { notify(`Scanner recharging: ${Math.ceil(scanCd)}s`); return; }
    scanCd = SCAN_COOLDOWN;
    scanFx.start(g.ship.pos);
    W.stats.scans++;
    g.sfx.blip(180, 0.9, 'sine', 0.18); setTimeout(() => g.sfx.blip(360, 0.5, 'sine', 0.1), 140);
    const p = g.ship.pos;
    let found = 0, sig = 0;
    for (const poi of ALL_POIS) {
      const d = poi.pos.distanceTo(p);
      if (d < SCAN_RANGE + (poi.r || 0)) { if (discover(poi, 'scan')) found++; }
      else if (d < SIGNAL_RANGE && !isFound(poi.id)) { signals.set(poi.id, clock + 45); sig++; }
    }
    // deposits: rare rocks and gas pockets nearby, and every live vein in range
    deposits.length = 0;
    const cand = [];
    const f = g.field;
    if (f) for (const ch of f.chunks.values()) {
      if (ch.center.distanceTo(p) > DEPOSIT_RANGE + 1000) continue;
      for (const it of ch.items) {
        if (it.dead) continue;
        const d = it.pos.distanceTo(p);
        if (d > DEPOSIT_RANGE) continue;
        const gp = gasPocket(it), gas = gp && value('gp:' + it.id) > 0;
        if (gas || it.type === 'iridium' || it.type === 'crystal') cand.push({ pos: it.pos, d, name: gas ? 'Helium-3 pocket' : MATERIALS[it.type].name, color: gas ? MATERIALS.helium3.color : MATERIALS[it.type].color, it });
      }
    }
    cand.sort((a, b) => a.d - b.d);
    for (const c of cand.slice(0, 8)) deposits.push({ ...c, until: clock + 30 });
    for (const v of veinById.values()) if (!v.dead && v.pos.distanceTo(p) < SCAN_RANGE) deposits.push({ pos: v.pos, name: `${MATERIALS[v.type].name} vein`, color: MATERIALS[v.type].color, until: clock + 40, it: v });
    contracts.onScan(p);
    const nDep = deposits.length;
    notify(`Scan: ${found ? found + ' new site' + (found > 1 ? 's' : '') + ', ' : ''}${nDep} deposit${nDep === 1 ? '' : 's'} marked${sig ? `, ${sig} unknown signal${sig > 1 ? 's' : ''}` : ''}`);
  }
  function onNova(site, n) {
    sys.spawnExoticField?.(site.def.pos.clone(), site.def.rad, { duration: n.left, id: site.def.id });
    if (n.age < 180 && S) {
      const d = g.ship.pos.distanceTo(site.def.pos);
      notify(`Nova flare detected ${(d / 1000).toFixed(1)} km away: fresh exotic matter for ${Math.round(n.left / 60)} minutes`, 'gold');
    }
  }
  // DOM markers for POIs, signals, survey targets, the nova and deposits.
  const markerEls = new Map();
  function markerEl(id, cls) {
    let m = markerEls.get(id);
    if (!m) {
      const el = document.createElement('div');
      el.className = 'marker wmk ' + cls;
      el.innerHTML = '<div class="dot"></div><b></b><span></span>';
      $('markers').appendChild(el);
      m = { el, b: el.querySelector('b'), s: el.querySelector('span'), name: '', dist: '', cls, seen: 0 };
      markerEls.set(id, m);
    }
    return m;
  }
  const _v = new THREE.Vector3();
  function place(m, pos, clamp) {
    const cam = g.camera, W2 = innerWidth, H = innerHeight;
    _v.copy(pos).project(cam);
    let x = _v.x, y = _v.y;
    const behind = _v.z > 1;
    if (behind) { x = -x; y = -y; }
    const yl = y > 0 ? 0.62 : 0.8;
    const off = behind || Math.abs(x) > 0.9 || Math.abs(y) > yl;
    if (off && !clamp) { m.el.hidden = true; return; }
    if (off) { const k = Math.max(Math.abs(x) / 0.9, Math.abs(y) / yl, 0.0001); x /= k; y /= k; }
    m.el.hidden = false;
    m.el.style.transform = `translate(${((x * 0.5 + 0.5) * W2).toFixed(1)}px,${((-y * 0.5 + 0.5) * H).toFixed(1)}px) translate(-50%,-50%)`;
    m.el.classList.toggle('off', off);
  }
  const fmtD = d => (d > 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m');
  let frameId = 0;
  function updateMarkers() {
    frameId++;
    const show = g.mode !== 'menu' && g.mode !== 'docked' && !g.yardActive;
    const p = g.ship.pos;
    const want = [];
    if (show) {
      const surveys = new Set(contracts.surveyTargets().map(x => x.id));
      for (const poi of ALL_POIS) {
        const d = poi.pos.distanceTo(p), found = isFound(poi.id), sig = (signals.get(poi.id) || 0) > clock;
        if (surveys.has(poi.id)) want.push([poi.id, 'survey', `Survey: ${poi.name}`, poi.pos, d, true]);
        else if (found && d < 14000) want.push([poi.id, poi.kind, poi.name, poi.pos, d, d < 2500]);
        else if (sig) want.push([poi.id, 'signal', 'Unknown signal', poi.pos, d, false]);
      }
      const nv = anomalies.nova;
      if (nv) { const d = nv.def.pos.distanceTo(p); if (d < 26000) want.push(['nova', 'anomaly nova', 'Nova remnant', nv.def.pos, d, false]); }
      for (let i = 0; i < deposits.length; i++) {
        const dp = deposits[i];
        if (dp.until < clock || dp.it?.dead) continue;
        const d = dp.pos.distanceTo(p);
        if (d < 5500) want.push(['dep' + i, 'deposit', dp.name, dp.pos, d, false, dp.color]);
      }
    }
    for (const [id, cls, name, pos, d, clamp, color] of want) {
      const m = markerEl(id, cls);
      if (m.cls !== cls) { m.el.className = 'marker wmk ' + cls; m.cls = cls; }
      if (m.name !== name) { m.name = name; m.b.textContent = name; }
      if (color && m.color !== color) { m.color = color; m.el.style.setProperty('--mc', color); }
      const ds = fmtD(d);
      if (ds !== m.dist) { m.dist = ds; m.s.textContent = ds; }
      m.seen = frameId;
      place(m, pos, clamp);
      // far markers shrink to a dot and distance unless they sit near the crosshair
      const mini = !clamp && d > 3000 && (Math.abs(_v.x) > 0.22 || Math.abs(_v.y) > 0.25);
      if (m.mini !== mini) { m.mini = mini; m.el.classList.toggle('mini', mini); }
    }
    for (const [id, m] of markerEls) if (m.seen !== frameId) { if (id.startsWith('dep')) { m.el.remove(); markerEls.delete(id); } else m.el.hidden = true; }
  }
  let radarT = 0;
  function updateRadar(dt) {
    if ((radarT += dt) < 0.2) return;
    radarT = 0;
    const p = g.ship.pos, out = [];
    for (const s of g.stations) out.push({ pos: s.position, kind: 'station', hostile: false, name: s.name });
    for (const r of g.pirates?.list || []) out.push({ pos: r.pos, kind: 'raider', hostile: true, name: 'Raider' });
    for (const poi of ALL_POIS) if (isFound(poi.id) || (signals.get(poi.id) || 0) > clock) out.push({ pos: poi.pos, kind: isFound(poi.id) ? poi.kind : 'signal', hostile: false, name: isFound(poi.id) ? poi.name : 'Unknown signal' });
    if (anomalies.nova) out.push({ pos: anomalies.nova.def.pos, kind: 'anomaly', hostile: false, name: 'Nova remnant' });
    for (const d of deposits) if (d.until > clock && !d.it?.dead && d.pos.distanceTo(p) < 5500) out.push({ pos: d.pos, kind: 'deposit', hostile: false, name: d.name });
    for (const c of g.radarExtra?.() || []) out.push(c);
    hud.radar(out, p, g.ship.quat);
  }

  // ---------- radiation ----------
  let radWarned = null;
  function updateRadiation(dt) {
    const el = $('wRad');
    const active = (g.mode === 'flight' || g.mode === 'build') && !g.wrecked;
    const r = active ? anomalies.radiation(g.ship.pos) : { dps: 0 };
    document.body.style.setProperty('--rad', r.dps ? Math.min(1, r.dps / 10).toFixed(2) : '0');
    if (!r.dps) { el.hidden = true; radWarned = null; return; }
    el.hidden = false;
    const txt = `Radiation · ${r.site.def.name} · ${r.dps.toFixed(1)}/s`;
    if (el.textContent !== txt) el.textContent = txt;
    if (radWarned !== r.site) { radWarned = r.site; notify(`Radiation from ${r.site.def.name}: shields draining. Get in, mine fast, get out.`, 'warn'); }
    const amount = r.dps * dt;
    if (sys.drainShields) { const rest = Math.max(0, +sys.drainShields(amount) || 0); if (rest) g.drain(rest, true); }
    else g.drain(amount, false);
  }

  // ---------- input ----------
  addEventListener('keydown', e => {
    if (e.repeat || g.yardActive || g.mode === 'menu' || e.target instanceof HTMLInputElement) return;
    if (e.code === WORLD_KEYS.salvage) holding = true;
    else if (e.code === WORLD_KEYS.scan) scan();
  });
  addEventListener('keyup', e => { if (e.code === WORLD_KEYS.salvage) holding = false; });
  addEventListener('blur', () => { holding = false; });
  // Touch: a scan button and a hold-to-salvage button.
  const tb = $('wTouch');
  $('wScan').addEventListener('click', e => { e.currentTarget.blur(); scan(); });
  const sv = $('wSalvage');
  sv.addEventListener('pointerdown', e => { e.preventDefault(); holding = true; sv.setPointerCapture?.(e.pointerId); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) sv.addEventListener(ev, () => { holding = false; });
  function touchSalvage(on) { if (quality.isTouch) sv.hidden = !on; }
  let touchShown = null;
  function updateTouch() {
    const on = quality.isTouch && g.mode === 'flight' && !g.wrecked && !g.yardActive;
    if (on !== touchShown) { touchShown = on; tb.hidden = !on; }
  }

  // ---------- station overlay ----------
  const ui = createStationUI({ econ, contracts, getS: () => S, getW: () => W, cap: g.cap, used: g.used, refreshCargo: () => g.refreshCargo(), sfx: g.sfx, notify,
    save: () => g.save(), upgrades: g.upgrades, grantCore, collect });
  function collect(stId) {
    const { got } = econ.collect(S, stId);
    const list = Object.entries(got);
    if (list.length) { notify(`Collected from the refinery: ${list.map(([k, n]) => `${n} ${MATERIALS[k].name}`).join(', ')}`, 'gold'); g.refreshCargo(list[0][0]); }
    return list.length > 0;
  }
  function onDock(st) { collect(st.id); contracts.offers(st.id); ui.render(st); }

  // ---------- per frame ----------
  let slowT = 0, uiT = 0, flushT = 0, novaT = 0;
  function update(dt, t) {
    clock = t;
    const cam = g.camera.position;
    bodies.update(cam);
    wrecks.update(cam, t);
    anomalies.update(cam, dt, t);
    scanFx.update(dt, g.ship.pos);
    if (!S || g.mode === 'menu') { updateMarkers(); updateTouch(); return; }
    econ.tick(dt);
    scanCd = Math.max(0, scanCd - dt);
    if ((slowT += dt) > 0.5) {
      slowT = 0;
      contracts.tick();
      for (const poi of ALL_POIS) if (!isFound(poi.id) && poi.pos.distanceTo(g.ship.pos) < (poi.r || 0) + 700) discover(poi, 'fly');
    }
    if ((novaT += dt) > 5) { novaT = 0; anomalies.refreshNova(); }
    updateSalvage(dt);
    updateTouch();
    updateRadiation(dt);
    updateMarkers();
    updateRadar(dt);
    if ((flushT += dt) > 0.1 && dirty.size) {
      flushT = 0;
      for (const [k, f] of dirty) g.net?.worldValue(k, f);
      dirty.clear();
    }
    if (g.mode === 'docked' && ui.tab === 'refinery' && (uiT += dt) > 1) { uiT = 0; ui.render(); }
  }
  function collide(pos, r, vel) { const a = bodies.collide(pos, r, vel); const b = wrecks.collide(pos, r, vel); return a || b; }
  const clearZones = () => [
    ...bodies.clearZones(),
    ...wrecks.list.map(w => ({ pos: w.def.pos, r: w.def.length + 80 })),
    ...anomalies.sites.map(s => ({ pos: s.def.pos, r: s.def.r * 7 })),
  ];

  return {
    attach, update, raycast, extract, targetInfo, beamColor, raiderLoot, collide, clearZones, onDock, scan,
    renderStation: st => ui.render(st),
    refreshCargo: (cargo, flash) => cargoHud.refresh(cargo, flash),
    econ, contracts, bodies, wrecks, anomalies, unlocks,
    get state() { return W; },
    // ---------- net.js hooks ----------
    netValues: () => Object.entries(vals()).filter(([k, f]) => f < 1 && WS_KEY.test(k)),
    netApply: (key, f) => WS_KEY.test(key) && typeof f === 'number' && f >= 0 && f <= 1 && setValue(key, f),
    netClaim(key) { // host: a guest asks for a container
      if (!WS_KEY.test(key) || !key.startsWith('wc:') || !containers.some(c => c.key === key) || value(key) <= 0) return false;
      setValue(key, 0);
      return true;
    },
    netClaimResult(key, ok) {
      pending.delete(key);
      const c = containers.find(x => x.key === key);
      if (!c) return;
      if (ok) { vals()[key] = 0; markLooted(key); payContainer(c); }
      else { markLooted(key); notify('Another pilot got to that container first', 'warn'); }
    },
    netEnterShared(entries) {
      shared = {}; resetVisuals();
      for (const [k, f] of entries) if (WS_KEY.test(k) && typeof f === 'number') setValue(k, f);
    },
    netLeaveShared() { shared = null; resetVisuals(); applyAll(); },
  };
}
