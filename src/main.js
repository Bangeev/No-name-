import * as THREE from 'three';
import { createPost } from './post.js'; // [gfx]
import { fx } from './fx.js'; // [gfx]
import './style.css';
import './pwa.js'; // [mobile] installable app, offline cache
import { createSky, bakeSky, SUN_DIR } from './sky.js'; // [gfx] bakeSky
import { createPlanets } from './planets.js';
import { AsteroidField, ORES, ORE_IDS } from './asteroids.js';
import { createStations } from './stations.js';
import { createPlayerShip, createDrone } from './ship.js';
import { Particles, Dust } from './particles.js';
import { BuildSystem, BLOCKS, CELL, starterOutpost } from './build.js';
import { Sfx } from './audio.js';
import { Pirates } from './pirates.js';
import { Shipyard } from './shipyard.js'; // [shipyard]
import { finalStats, starterBlueprint, setActiveBlueprint, getAppearance as shipAppearance, createShipRuntime, warmPartCache } from './shipdesign.js'; // [core]
import { allParts } from './parts/api.js'; // [core]
import { createNet } from './net.js'; // [net]
import { touch, initTouch } from './touch.js'; // [mobile]
import { hud } from './ui/hud.js'; // [ui]
import { materialIcon } from './ui/icons.js'; // [ui]
import { initMenus } from './ui/menus.js'; // [ui]
import { mergeStatic } from './merge.js'; // [perf]
import { quality } from './quality.js'; // [perf]
import { Perf, graphicsSetting } from './perf.js'; // [perf]
import { power } from './systems/power.js'; // [shields]
import { shields } from './systems/shields.js'; // [shields]
import { createPowerUI, POWER_KEYS } from './systems/power-ui.js'; // [shields]
import { createForceFields } from './systems/forcefields.js'; // [shields]
import { createCosmic } from './systems/cosmic.js'; // [shields]
import { createWorld } from './world/index.js'; // [world]
import { createCombat } from './combat/weapons.js'; // [combat]
import { MATERIALS, getPart } from './parts/api.js'; // [combat] salvage names
import { combat as combatWorld } from './combat/world.js'; // [combat]

{
const $ = id => document.getElementById(id);
const SAVE_KEY = 'starforge-save-v1';
const OUTPOST_CELL = [45, 0, 30];
const OUTPOST = new THREE.Vector3(...OUTPOST_CELL).multiplyScalar(CELL);
const START = new THREE.Vector3(60, 40, 420);
const UPGRADES = {
  laser: { name: 'Mining laser', desc: 'Cuts faster, reaches further', base: 300 },
  cargo: { name: 'Cargo hold', desc: '+40 cargo space', base: 250 },
  engine: { name: 'Engines', desc: 'Higher top speed and thrust', base: 280 },
  shield: { name: 'Shields', desc: '+25 shield, faster recharge', base: 320 },
};
const HULL_MAX = 100;
const SAFE_R = 1000; // stations keep raiders away inside this radius
const MAX_UP = 5;
const upCost = (k, lvl) => Math.round(UPGRADES[k].base * Math.pow(lvl + 1, 1.6) / 10) * 10;

// ---------- renderer & scene ----------
const canvas = $('c');
// [perf] antialias off: the scene renders into the composer's targets, which have no MSAA, so context
// MSAA only multisampled the final full-screen copy (same image, extra memory and bandwidth).
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
quality.detect(renderer); // [perf] refine the automatic tier with the GPU name
renderer.setPixelRatio(Math.min(devicePixelRatio, quality.maxPixelRatio)); // [perf] tier cap; dynamic resolution scales below it
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.info.autoReset = false; // [perf] reset once per frame in frame()
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 1, 40000);
scene.add(new THREE.HemisphereLight(0x6f80b8, 0x2a1820, 0.9));
const fill = new THREE.DirectionalLight(0x9fb4ff, 0.9); // soft light from the viewer so shadowed sides stay readable
fill.position.set(0.3, 0.6, 1); camera.add(fill); camera.add(fill.target); fill.target.position.set(0, 0, -1);
scene.add(camera);
hud.setCamera(camera); // [ui]
const sunLight = new THREE.DirectionalLight(0xfff0dd, 2.8);
sunLight.position.copy(SUN_DIR).multiplyScalar(1000);
scene.add(sunLight);
const sky = createSky(); scene.add(sky);
const planets = createPlanets(scene);
const stations = createStations(scene);

// [gfx] post-processing (bloom, AA, grade, sun flare) and sky/environment bake live in post.js and sky.js
bakeSky(renderer, scene);
const composer = createPost(renderer, scene, camera);
fx.init(scene);

// ---------- game state ----------
const fresh = () => ({ v: 1, credits: 150, cargo: Object.fromEntries(ORE_IDS.map(k => [k, 0])), up: { laser: 0, cargo: 0, engine: 0, shield: 0 }, hull: HULL_MAX, kills: 0,
  blocks: starterOutpost(...OUTPOST_CELL), depleted: [], contracts: {}, ship: null, world: null }); // [world] S.world: universe state
let S;
const depleted = new Set();
const build = new BuildSystem(scene);
let field;
const particles = new Particles(scene, 6000);
const dust = new Dust(scene);
const sfx = new Sfx();
let ui = null; // [ui] menus, created once the HUD exists
const pirates = new Pirates(scene, particles, sfx);
warmPartCache(allParts().map(p => p.id)); // [core] part geometry builds in the background, a little per frame

// [core] The player ship is one ShipRuntime (parts, damage, shields, weapons, power) living in a persistent group,
// so ship.pos/quat stay valid across rebuilds. bindPlayer() wires a new runtime into every system.
const playerGroup = new THREE.Group();
scene.add(playerGroup);
const shipVel = new THREE.Vector3();
let player = createPlayerShip(undefined, { group: playerGroup, velocity: shipVel });
const ship = { pos: playerGroup.position, quat: playerGroup.quaternion, vel: shipVel, ang: new THREE.Vector3(), throttle: 0, lastDmg: -99, shake: 0 };
shields.init({ particles }); // [shields]
const forceFields = createForceFields({ scene, stations, build, cell: CELL, particles, outpostCore: OUTPOST.clone().add(new THREE.Vector3(0, CELL, 0)) });
const cosmic = createCosmic({ scene, sky });
const powerUI = createPowerUI({ parent: $('flight'), runtime: () => player, active: () => mode === 'flight' || mode === 'build', sfx });
// [/shields]

const drones = [];
for (let i = 0; i < 12; i++) {
  const obj = createDrone(i); mergeStatic(obj); scene.add(obj); // [perf] mergeStatic: 3 draws per drone instead of 7
  const d = { obj, from: stations[i % 4] };
  newRoute(d); d.t = Math.random();
  drones.push(d);
}
function newRoute(d) {
  const others = stations.filter(s => s !== d.from);
  const to = others[Math.floor(Math.random() * others.length)];
  const jitter = () => new THREE.Vector3((Math.random() - 0.5) * 900, (Math.random() - 0.5) * 500, (Math.random() - 0.5) * 900);
  const a = d.from.position.clone().add(new THREE.Vector3(0, 260, 0)), b = to.position.clone().add(new THREE.Vector3(0, -200, 0));
  d.curve = new THREE.CubicBezierCurve3(a, a.clone().add(jitter()), b.clone().add(jitter()), b);
  d.speed = 70 / d.curve.getLength(); d.t = 0; d.to = to;
}

// [core] Ship stats come from the live parts of the ShipRuntime; station upgrades apply on top (finalStats).
let shipBase = player.stats, finC = null, finK = -1;
const fin = () => {
  const u = S.up, k = u.laser + u.cargo * 8 + u.engine * 64 + u.shield * 512;
  if (k !== finK || !finC) { finK = k; finC = finalStats(shipBase, u); }
  return finC;
};
// [core] Wires a new runtime into shields, weapons and the HUD. Shield parts add to the shield system on their own;
// the hull's base shield and station upgrades come in as a bonus, so the shield max matches the ship stats.
function bindPlayer(prevFacing) {
  shipBase = player.stats; finC = null;
  shields.attach(player, { player: true, persistent: true, bonus: () => {
    let max = 0;
    for (const p of player.parts) if (p.alive) max += p.def.stats?.shield || 0;
    return { max: fin().shieldMax - max, regen: fin().shieldRegen - 0.15 * max };
  } });
  if (prevFacing) shields.setFacing(player, prevFacing);
  combat.setRuntime(player); // [combat] weapon mounts (turret heads included) come from the runtime
  const sync = () => { shipBase = player.stats; finC = null; S.hull = player.stats.hull; };
  player.on('damaged', (point, dmg, opts = {}, res) => {
    sync();
    if (wrecked) return;
    ship.lastDmg = t;
    const hull = res ? res.absorbed < dmg : true;
    ship.shake = Math.max(ship.shake, hull ? 0.6 : 0.25);
    const d = $('dmg'); d.classList.toggle('shield', !hull); d.style.opacity = hull ? 1 : 0.6; dmgT = 0.25;
    sfx.hit(!hull);
    refreshVitals();
  });
  player.on('rebuilt', sync);
  player.on('partDestroyed', p => {
    const wp = p.center.clone().applyMatrix4(playerGroup.matrixWorld);
    fx.explosion(wp, 0.18 + 0.05 * Math.cbrt(p.def.mass), '#ff9a4a');
  });
  player.on('detached', list => { toast(`Hull breach: ${list.length} part${list.length > 1 ? 's' : ''} broke away`, 'warn'); ship.shake = Math.max(ship.shake, 0.8); });
  player.on('destroyed', () => destroyShip());
}
function applyBlueprint(damage) { // [core] rebuilds the player ship from S.blueprint (v2, or v1 migrated)
  const facing = shields.get(player)?.facing;
  shields.detach(player);
  player.dispose();
  player = createShipRuntime(S.blueprint, { group: playerGroup, light: true, velocity: ship.vel });
  S.blueprint = player.blueprint;
  if (damage) player.setDamage(damage);
  bindPlayer(facing);
  S.hull = player.stats.hull;
  setActiveBlueprint(S.blueprint);
  sfx.setShipSize(shipBase.radius); ui?.refreshShowcase(); // [ui]
}
const cap = () => fin().cargo;
const used = () => ORE_IDS.reduce((a, k) => a + S.cargo[k], 0);
const laserDps = () => fin().laserDps;
const laserRange = () => fin().laserRange;
const maxSpeed = () => fin().maxSpeed;
const shieldMax = () => fin().shieldMax;
const hullMax = () => fin().hullMax; // [core]
// [/shipyard]
const havenPos = () => stations[0].position;
const inSafeZone = p => stations.some(s => s.position.distanceTo(p) < SAFE_R) || p.distanceTo(OUTPOST) < 400;
const danger = p => THREE.MathUtils.clamp((p.distanceTo(havenPos()) - SAFE_R) / 3500, 0, 1);

// ---------- UI ----------
const KEYS = [
  ['Mouse', 'Steer toward the cursor'], ['W / S', 'Thrust forward / reverse'], ['A / D', 'Strafe'], ['Space / C', 'Rise / sink'],
  ['Q / E', 'Roll'], ['Shift', 'Boost'], ['Arrows', 'Turn without the mouse'], ['Left / right click', 'Fire the left / right weapon group'], // [combat]
  ['1 – 4', 'Guns, ordnance, mining beam, capital weapon on the left trigger (Shift: right)'], ['T', 'Cycle targets (missiles lock on a held target)'], // [combat]
  ['B', 'Build mode: 1–7 pick block, click place, right click remove, wheel sets distance'], ['F', 'Dock near a station (rearms missiles)'],
  ['N', 'Scanner pulse: find wrecks, planetesimals, anomalies and deposits'], ['G (hold)', 'Salvage a container next to you'], // [world]
  ['V', 'Chase or cockpit camera'], ['H', 'Controls'], ['M', 'Mute'], ['Esc', 'Pause menu'], ...POWER_KEYS, // [ui] [shields]
];
for (const id of ['keys1', 'keys2']) $(id).innerHTML = KEYS.map(([k, d]) => `<kbd>${k}</kbd><span>${d}</span>`).join('');
// [world] the cargo list (#ores) is drawn by world/cargohud.js
$('hotbar').innerHTML = BLOCKS.map((b, i) => `<div class="slot" id="slot-${i}"><kbd>${i + 1}</kbd><div class="sw" style="background:${b.color}"></div><b>${b.name}</b>${Object.entries(b.cost).map(([k, n]) => `${n} ${ORES[k].name}`).join(' + ')}</div>`).join('');

function refreshCargo(flash) {
  $('credits').textContent = Math.floor(S.credits).toLocaleString();
  const u = used(), c = cap();
  $('cargoBar').style.width = Math.min(100, (u / c) * 100) + '%';
  $('cargoBar').style.background = u >= c ? 'var(--hot)' : '';
  $('cargoText').textContent = `${u} / ${c} cargo`;
  world.refreshCargo(S.cargo, flash); // [world]
  $('upText').textContent = `Laser ${S.up.laser + 1} · Hold ${S.up.cargo + 1} · Engine ${S.up.engine + 1} · Shield ${S.up.shield + 1}`;
  refreshHotbar();
}
function toast(msg, kind = '') { hud.notice(msg, kind); } // [ui] notices live in ui/hud.js
const canAfford = cost => Object.entries(cost).every(([k, n]) => S.cargo[k] >= n);
let selBlock = 0;
function refreshHotbar() {
  BLOCKS.forEach((b, i) => {
    const el = $('slot-' + i);
    el.classList.toggle('sel', i === selBlock);
    el.classList.toggle('no', !canAfford(b.cost));
  });
}

const markers = [...stations.map(s => ({ name: s.name, pos: s.position, home: false })), { name: 'Your outpost', pos: OUTPOST, home: true }];
markers.forEach(m => {
  m.el = document.createElement('div');
  m.el.className = 'marker' + (m.home ? ' home' : '');
  m.el.innerHTML = `<div class="dot"></div><b></b><span></span>`;
  m.el.querySelector('b').textContent = m.name;
  $('markers').appendChild(m.el);
});
const pirateMarkers = Array.from({ length: 8 }, () => { // [combat] up to 8 raiders
  const el = document.createElement('div');
  el.className = 'marker pirate'; el.hidden = true;
  el.innerHTML = '<div class="dot"></div><b>Raider</b><span></span>';
  $('markers').appendChild(el);
  return { el, pos: null };
});
const _v = new THREE.Vector3();
// [perf] HUD writes only on change; markers move with a composited transform, not left/top.
const setText = (el, s) => { if (el._txt !== s) { el._txt = s; el.textContent = s; } };
const setStyle = (el, k, v) => { const c = el._css || (el._css = {}); if (c[k] !== v) { c[k] = v; el.style[k] = v; } };
const setHidden = (el, h) => { if (el.hidden !== h) el.hidden = h; };
const allMarkers = [...markers, ...pirateMarkers];
allMarkers.forEach(m => { m.el.style.left = m.el.style.top = '0'; m.span = m.el.querySelector('span'); });
function updateMarkers() {
  pirateMarkers.forEach((m, i) => { const p = pirates.list[i]; m.pos = p ? p.pos : null; setHidden(m.el, !p); if (p && m.name !== p.name) m.el.querySelector('b').textContent = m.name = p.name; }); // [combat] role names
  const W = innerWidth, H = innerHeight;
  for (const m of allMarkers) {
    if (!m.pos) continue;
    _v.copy(m.pos).project(camera);
    let x = _v.x, y = _v.y;
    const behind = _v.z > 1;
    if (behind) { x = -x; y = -y; }
    const yl = y > 0 ? 0.62 : 0.8;
    const off = behind || Math.abs(x) > 0.9 || Math.abs(y) > yl;
    if (off) { const k = Math.max(Math.abs(x) / 0.9, Math.abs(y) / yl, 0.0001); x /= k; y /= k; }
    setStyle(m.el, 'transform', `translate3d(${((x * 0.5 + 0.5) * W).toFixed(1)}px,${((-y * 0.5 + 0.5) * H).toFixed(1)}px,0) translate(-50%,-50%)`);
    if (m.off !== off) { m.off = off; m.el.classList.toggle('off', off); }
    const d = m.pos.distanceTo(ship.pos);
    setText(m.span, d > 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m');
  }
}

// ---------- input ----------
const keys = new Set();
const mouse = { x: innerWidth / 2, y: innerHeight / 2, nx: 0, ny: 0, inside: false, lmb: false };
let mode = 'menu'; // menu | flight | build | docked
let cockpit = false, helpOpen = false, placeDist = 40;
addEventListener('keydown', e => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
  if (yard.active) return; // [shipyard] the editor has its own keys
  keys.add(e.code);
  if (e.repeat || mode === 'menu') return;
  switch (e.code) {
    case 'KeyH': setHelp(!helpOpen); break;
    case 'Escape': if (helpOpen) setHelp(false); else if (mode === 'docked') undock(); else if (mode === 'build') setMode('flight'); else if (mode === 'flight' && !e.target.closest?.('input,textarea')) ui.pause(!ui.paused); break; // [ui] pause menu
    case 'KeyB': if (mode === 'flight') setMode('build'); else if (mode === 'build') setMode('flight'); break;
    case 'KeyF': if (mode === 'docked') undock(); else tryDock(); break;
    case 'KeyV': cockpit = !cockpit; break;
    case 'KeyM': sfx.muted = !sfx.muted; toast(sfx.muted ? 'Sound off' : 'Sound on'); break;
    case 'KeyT': if (mode === 'flight') combat.cycleTarget(); break; // [combat]
    default: // [combat] 1–4 pick weapon groups in flight; 1–7 pick blocks in build mode (B enters it)
      if (mode === 'build' && /^Digit[1-7]$/.test(e.code)) { selBlock = +e.code.slice(5) - 1; refreshHotbar(); }
      else if (mode === 'flight' && /^Digit[1-4]$/.test(e.code)) combat.selectGroup(+e.code.slice(5), e.shiftKey);
  }
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); mouse.lmb = mouse.rmb = false; }); // [combat] rmb
canvas.addEventListener('pointermove', e => {
  mouse.x = e.clientX; mouse.y = e.clientY; mouse.inside = true;
  mouse.nx = (e.clientX / innerWidth) * 2 - 1; mouse.ny = -((e.clientY / innerHeight) * 2 - 1);
});
canvas.addEventListener('pointerleave', () => { mouse.inside = false; mouse.lmb = mouse.rmb = false; }); // [combat] rmb
canvas.addEventListener('pointerdown', e => {
  sfx.init();
  mouse.inside = true;
  if (mode === 'build') { if (e.button === 0) placeBlock(); if (e.button === 2) removeBlock(); return; }
  if (e.button === 0) mouse.lmb = true;
  if (e.button === 2) mouse.rmb = true; // [combat] secondary weapon group
});
addEventListener('pointerup', e => { if (e.button === 0) mouse.lmb = false; if (e.button === 2) mouse.rmb = false; }); // [combat]
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('wheel', e => { if (mode === 'build') placeDist = THREE.MathUtils.clamp(placeDist + Math.sign(e.deltaY) * 6, 16, 140); e.preventDefault(); }, { passive: false });

function setHelp(v) { helpOpen = v; $('help').hidden = !v; document.body.classList.toggle('menu', v || mode === 'docked'); }
$('closeHelp').onclick = () => setHelp(false);
$('resetSave').onclick = () => {
  try { localStorage.removeItem(SAVE_KEY); } catch {}
  pirates.spawnIn = 40;
  applySave(fresh()); setHelp(false); toast('Fresh start: new ship, new outpost', 'gold');
};
function setMode(m) {
  mode = m;
  document.body.dataset.mode = m; // [ui]
  if (m !== 'flight') ui.pause(false); // [ui]
  $('hotbar').hidden = m !== 'build';
  $('cursor').classList.toggle('build', m === 'build');
  $('modeText').textContent = m === 'build' ? 'Build mode' : m === 'docked' ? 'Docked' : 'Flight'; $('modeText')._mt = null; // [perf] reset the frame loop's cache
  if (m !== 'build') build.showGhost(null);
  mouse.lmb = mouse.rmb = false; // [combat]
  document.body.classList.toggle('menu', m === 'docked' || m === 'menu' || helpOpen);
  $('cursor').hidden = m === 'docked' || m === 'menu';
  if (m === 'build') toast(touch.on ? 'Build mode: tap to place, Remove to delete, Fly to leave' : 'Build mode: click to place, right click to remove, B to fly'); // [mobile] touch wording
}

// ---------- docking & market ----------
function nearestStation() {
  let best = null, bd = Infinity;
  for (const s of stations) { const d = s.position.distanceTo(ship.pos); if (d < bd) { bd = d; best = s; } }
  return { st: best, d: bd };
}
let docked = null;
function tryDock() {
  const { st, d } = nearestStation();
  if (d > st.dockR) return;
  if (ship.vel.length() > 70) { toast('Slow down to dock', 'warn'); return; }
  docked = st; ship.vel.set(0, 0, 0);
  setMode('docked'); sfx.dock(); // [ui]
  if (S.hull < hullMax()) { toast(`Hull repaired at ${st.name}`, 'gold'); player.repair(); } // [core] lost parts are rebuilt
  S.hull = player.stats.hull; shields.refill(player); power.refill(); refreshVitals(); // [shields]
  if (combat.resupply()) toast('Missiles and torpedoes rearmed', 'gold'); // [combat]
  $('station').hidden = false;
  world.onDock(st); // [world] collects refinery jobs, fills the contract board, renders the overlay
  save();
}
function undock() { $('station').hidden = true; docked = null; setMode('flight'); }
$('undock').onclick = undock;
// [shipyard] editor opened from the station overlay; ore is committed only on Save & launch
const yard = new Shipyard({
  renderer, sfx,
  render(sc, cam) { composer.renderWith(sc, cam); },
  onCancel() { $('station').hidden = false; renderStation(); },
  onLaunch(r) {
    S.blueprint = r.blueprint; S.cargo = r.cargo; S.salvage = r.salvage; // [core] salvaged parts fitted or put back
    applyBlueprint(); // [core]
    shields.refill(player); lastVit = ''; // [shields]
    refreshCargo(); refreshVitals(); save();
    undock();
    toast('New ship launched', 'gold'); sfx.blip(520, 0.4, 'triangle', 0.25);
  },
});
$('openYard').onclick = () => {
  if (!docked) return;
  $('station').hidden = true;
  yard.open({ blueprint: S.blueprint, cargo: S.cargo, up: S.up, salvage: S.salvage || (S.salvage = {}), stationName: docked.name, stationId: docked.id }); // [core]
};
// [/shipyard]
// [world] markets, contracts and the tabbed overlay live in world/stationui.js and world/economy.js
function renderStation() { if (docked) world.renderStation(docked); }
function buyUpgrade(k) {
  const cost = upCost(k, S.up[k]);
  if (S.credits >= cost && S.up[k] < MAX_UP) { S.credits -= cost; S.up[k]++; sfx.blip(660, 0.25, 'triangle', 0.2); toast(`${UPGRADES[k].name} upgraded to level ${S.up[k] + 1}`, 'gold'); }
}

// ---------- building ----------
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let buildTarget = null;
function updateBuild() {
  ndc.set(mouse.nx, mouse.ny);
  ray.setFromCamera(ndc, camera);
  ray.far = 400;
  build.rebuild(); // [mobile] fix: sync instances before raycasting, or a just-removed block's stale instance crashes the frame
  const hit = build.raycast(ray, 260);
  let cell = null, removeKey = null;
  if (hit) {
    const b = build.blocks.get(hit.key);
    const n = hit.face.normal;
    cell = [b.x + Math.round(n.x), b.y + Math.round(n.y), b.z + Math.round(n.z)];
    removeKey = b.id === 'core' ? null : hit.key;
  } else {
    const p = ray.ray.at(placeDist, new THREE.Vector3()).divideScalar(CELL);
    cell = [Math.round(p.x), Math.round(p.y), Math.round(p.z)];
  }
  const ok = !build.has(...cell) && canAfford(BLOCKS[selBlock].cost) && new THREE.Vector3(...cell).multiplyScalar(CELL).distanceTo(ship.pos) > 10;
  buildTarget = { cell, ok, removeKey };
  build.showGhost(cell, ok);
}
function placeBlock() {
  if (!buildTarget) return;
  const b = BLOCKS[selBlock];
  if (!canAfford(b.cost)) { toast(`Need ${Object.entries(b.cost).map(([k, n]) => `${n} ${ORES[k].name}`).join(' + ')}`, 'warn'); sfx.blip(160, 0.15, 'square', 0.08); return; }
  if (!buildTarget.ok) return;
  for (const [k, n] of Object.entries(b.cost)) S.cargo[k] -= n;
  build.set(...buildTarget.cell, b.id);
  net.placed(...buildTarget.cell, b.id); // [net]
  sfx.blip(420, 0.08, 'square', 0.08);
  refreshCargo();
}
function removeBlock() {
  if (!buildTarget?.removeKey) return;
  const b = build.remove(buildTarget.removeKey);
  net.removed(b); // [net]
  build.rebuild(); // [net] fix: rebuild now, or the next updateBuild raycast hits the removed block's stale instance and throws
  const def = BLOCKS.find(x => x.id === b.id);
  if (def) for (const [k, n] of Object.entries(def.cost)) S.cargo[k] += n; // refunds may exceed cargo space: that is fine
  sfx.blip(260, 0.08, 'square', 0.08);
  refreshCargo();
}

// ---------- mining ----------
const laserMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#7fe8ff').multiplyScalar(2), transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false });
const laserCore = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffffff').multiplyScalar(2) });
const laser = new THREE.Group();
laser.add(new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 1, 8, 1, true).translate(0, 0.5, 0), laserMat));
laser.add(new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 1, 6).translate(0, 0.5, 0), laserCore));
laser.visible = false; scene.add(laser);
laserMat.visible = laserCore.visible = false; // [gfx] the beam is drawn by fx.js
let fullWarn = 0; // [combat] the mining beam is now a weapon (combat/weapons.js); this part fills the hold
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Color(), UP = new THREE.Vector3(0, 1, 0);
const _rd = new THREE.Vector3(), _c2 = new THREE.Color(); // [perf] reused temporaries
// [combat] the mining beam is a weapon (combat/weapons.js); this fills the hold.
// [world] hits can be rocks, planetesimal veins, exotic shards or gas pockets: world.extract mines them.
function mineRock(hit, amount, t, dt) {
  const it = hit.item;
  if (used() >= cap()) {
    if (t - fullWarn > 3) { toast('Cargo hold full: sell at a station or build with it', 'warn'); fullWarn = t; }
    return null;
  }
  const got = world.extract(it, amount, dt, field);
  if (!got) return null;
  const n = Math.min(got.n, cap() - used()), type = got.type;
  _c.set(ORES[type].color);
  for (let i = 0; i < 3; i++) particles.emit(hit.point, _a.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(60).addScaledVector(hit.face ? hit.face.normal : UP, 20), _c2.copy(_c).multiplyScalar(3), 1.4, 0.4, 3);
  if (n > 0) {
    S.cargo[type] += n;
    for (let i = 0; i < n * 3; i++) {
      const v = _a.subVectors(ship.pos, hit.point).multiplyScalar(1.4).add(_rd.randomDirection().multiplyScalar(15));
      particles.emit(hit.point, v, _c2.copy(_c).multiplyScalar(2.5), 2.2, 0.7, 0);
    }
    sfx.blip(700 + ORE_IDS.indexOf(type) * 90, 0.07, 'sine', 0.06);
    refreshCargo(type);
    if (it.dead) toast(it.world ? `${it.label} exhausted` : `Asteroid cleared: ${ORES[it.type].name}`);
  }
  return got;
}
// [combat] weapons, raiders' shots and the player's runtime
const combat = createCombat({ scene, camera, ship, mouse, pirates, particles, sfx, laser, getField: () => field, net: () => net,
  mining: { stats: () => ({ dps: laserDps(), range: laserRange() }), mine: mineRock,
    raycast: (r, p, far) => world.raycast(r, p, far, field), beamColor: (it, siphon) => world.beamColor(it, siphon), targetInfo: it => world.targetInfo(it) }, // [world]
  shake: k => { ship.shake = Math.max(ship.shake, k); },
  remoteShips: () => net.remotes });
combatWorld.rockHit = (it, dmg) => { if (it.dead) return; field.mine(it, dmg); net.mined(it); }; // shots chip rocks (no ore)
combatWorld.enemyBlast = (p, r) => { // torpedoes that reach your outpost knock blocks off it
  if (p.distanceTo(OUTPOST) > 220) return;
  let n = 0;
  for (const [k, b] of [...build.blocks]) {
    if (n >= 3 || b.id === 'core' || _b.set(b.x, b.y, b.z).multiplyScalar(CELL).distanceTo(p) > r * 0.5) continue;
    build.remove(k); net.removed(b); n++;
  }
  if (n) { build.rebuild(); toast(`Outpost hit: ${n} block${n > 1 ? 's' : ''} destroyed`, 'warn'); }
};
pirates.onKill = p => { S.kills++; toast(p.R.boss ? `${p.R.name} destroyed! Grab the salvage` : `${p.R.name} destroyed: grab the salvage`, 'gold'); };

// ---------- combat ----------
let lastVit = '';
function refreshVitals() {
  const ss = shields.state(player), sh = ss.frac, hu = S.hull / hullMax(); // [shields]
  const k = sh.toFixed(3) + hu.toFixed(3) + ss.broken;
  if (k === lastVit) return; lastVit = k;
  $('shieldBar').style.width = (ss.broken ? 100 : sh * 100) + '%';
  $('shieldBar').classList.toggle('down', ss.broken); // [shields]
  $('hullBar').style.width = hu * 100 + '%';
  $('hullBar').classList.toggle('low', hu < 0.3);
}
let dmgT = 0;
const _dmgDir = new THREE.Vector3(), _dmgQ = new THREE.Quaternion(); // [ui]
const _hr = new THREE.Ray();
function takeDamage(dmg, from, type = 'energy', source = 'raider') { // [gfx] [shields] [combat] from: where the shot came from
  if (mode === 'docked' || mode === 'menu' || wrecked) return;
  // [core] the shot strikes the first part along its path (or grazes the nearest one); shields absorb it first
  // through the runtime's shield hooks. Feedback (shake, flash, sound, bars) runs from the 'damaged' event.
  const src = from || _rd.copy(ship.pos).addScaledVector(FWD, -10);
  _hr.origin.copy(src); _hr.direction.subVectors(ship.pos, src).normalize();
  const rh = player.raycast(_hr, src.distanceTo(ship.pos) + player.radius * 2);
  const point = rh ? rh.point : _hr.closestPointToPoint(ship.pos, new THREE.Vector3());
  player.hit(point, dmg, { type, dir: _hr.direction.clone(), source });
}
let wrecked = false;
function destroyShip() {
  if (wrecked) return;
  wrecked = true;
  pirates.explode(ship.pos, ship.vel, 1.8);
  player.group.visible = false; laser.visible = false;
  for (const k of ORE_IDS) S.cargo[k] = 0;
  mouse.lmb = mouse.rmb = false; combat.clear(); // [combat]
  $('wreck').hidden = false;
  setTimeout(() => {
    $('wreck').hidden = true; wrecked = false;
    pirates.clear(); pirates.spawnIn = 60;
    ship.pos.copy(START); ship.quat.setFromEuler(new THREE.Euler(0, 0.15, 0)); ship.vel.set(0, 0, 0);
    camQ.copy(ship.quat);
    player.repair(); S.hull = player.stats.hull; shields.refill(player); power.refill(); // [core] [shields]
    refreshCargo(); refreshVitals(); save();
    toast('Ship rebuilt at Haven Ring. Raiders keep to the deep belt.', 'warn');
  }, 2800);
  save();
}

// ---------- flight ----------
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), FWD = new THREE.Vector3(), RIGHT = new THREE.Vector3(), UPV = new THREE.Vector3();
const dz = v => Math.sign(v) * Math.max(0, (Math.abs(v) - 0.06) / 0.94);
function updateFlight(dt, t) {
  const k = c => keys.has(c) ? 1 : touch.axis[c] || 0; // [mobile] analog left stick
  let yaw = 0, pitch = 0;
  const steerMouse = mode === 'flight' && mouse.inside && !helpOpen;
  if (steerMouse) { const k = mouse.lmb || mouse.rmb ? 0.35 : 1; /* [combat] steady aim while firing */ yaw = -dz(mouse.nx) * 1.5 * k; pitch = dz(mouse.ny) * 1.2 * k; }
  if (touch.on && (mode === 'flight' || mode === 'build') && !helpOpen) { const k = mouse.lmb || mouse.rmb ? 0.5 : 1; yaw = -touch.steer.x * 1.5 * k; pitch = touch.steer.y * 1.2 * k; } // [mobile] right stick steers; mouse.nx/ny is the aim point
  yaw += (k('ArrowLeft') - k('ArrowRight')) * 1.2;
  pitch += (k('ArrowUp') - k('ArrowDown')) * 1.0;
  const roll = (k('KeyQ') - k('KeyE')) * 1.8;
  const active = mode === 'flight' || mode === 'build';
  ship.ang.lerp(_a.set(pitch, yaw, roll).multiplyScalar(active ? fin().turn : 0), 1 - Math.exp(-5 * dt));
  _q.setFromEuler(_e.set(ship.ang.x * dt, ship.ang.y * dt, ship.ang.z * dt));
  ship.quat.multiply(_q).normalize();

  FWD.set(0, 0, -1).applyQuaternion(ship.quat);
  RIGHT.set(1, 0, 0).applyQuaternion(ship.quat);
  UPV.set(0, 1, 0).applyQuaternion(ship.quat);
  const boost = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const thr = active ? k('KeyW') - k('KeyS') : 0;
  const str = active ? k('KeyD') - k('KeyA') : 0;
  const lift = active ? k('Space') - k('KeyC') : 0;
  const acc = fin().accel * (boost && thr > 0 ? 2.6 : 1) * (mode === 'build' ? 0.5 : 1)
    * power.level('engines'); // [shields] engine power pips and brownout scale thrust
  ship.vel.addScaledVector(FWD, thr * acc * dt).addScaledVector(RIGHT, str * acc * 0.6 * dt).addScaledVector(UPV, lift * acc * 0.6 * dt);
  ship.vel.multiplyScalar(Math.exp(-(mode === 'build' ? 2.5 : mode === 'docked' ? 8 : 0.55) * dt));
  const vmax = maxSpeed() * (boost ? 2.4 : 1);
  if (ship.vel.length() > vmax) ship.vel.setLength(THREE.MathUtils.lerp(ship.vel.length(), vmax, 1 - Math.exp(-3 * dt)));
  ship.pos.addScaledVector(ship.vel, dt);
  if ((collideRocks() | world.collide(ship.pos, shipBase.collideR, ship.vel)) && t - (ship.lastHit || 0) > 0.4) { ship.lastHit = t; sfx.thud(); } // [world] planetesimals, wrecks
  for (const p of planets) {
    const d = ship.pos.distanceTo(p.position), min = p.r * 1.03 + 10 + player.radius * 0.6; // [core]
    if (d < min) { _a.subVectors(ship.pos, p.position).normalize(); ship.pos.copy(p.position).addScaledVector(_a, min); const vn = ship.vel.dot(_a); if (vn < 0) ship.vel.addScaledVector(_a, -vn * 1.5); }
  }
  ship.throttle = THREE.MathUtils.lerp(ship.throttle, Math.max(0, thr) * (boost ? 1.6 : 1) + 0.15, 1 - Math.exp(-6 * dt));
  player.flames.forEach(f => { f.scale.set(1, 1, 0.2 + ship.throttle * 1.6 + Math.random() * 0.15); });
  player.light.intensity = 3 + ship.throttle * 10;
  sfx.engine(Math.min(1, ship.throttle), boost && thr > 0);
  // exhaust particles, along each thruster mount's exhaust direction [core]
  if (ship.throttle > 0.3) {
    playerGroup.updateMatrixWorld();
    for (const n of player.nozzles) {
      if (n.userData.mount && !n.userData.mount.part.alive) continue; // [core] lost thruster
      const p = n.getWorldPosition(_b);
      const ex = n.userData.mount ? _d.copy(n.userData.mount.dir).applyQuaternion(ship.quat) : _d.copy(FWD).negate(); // [core]
      particles.emit(p, _a.copy(ex).multiplyScalar(40 + ship.throttle * 40).add(ship.vel).addScaledVector(_rd.randomDirection(), 4), // [perf] _rd: no alloc
        _c.setRGB(0.12, 0.3, 0.6), 0.7 + ship.throttle * 0.5, 0.3, 1.5);
    }
  }
}

// [core] rocks collide with a few spheres per chunk of the ship; one broad sphere first skips the work when clear
const _cs = new THREE.Vector3(), _cs0 = new THREE.Vector3(), _cv = new THREE.Vector3(), _d = new THREE.Vector3();
function collideRocks() {
  const sph = player.collisionSpheres;
  _cs.copy(ship.pos); _cv.copy(ship.vel);
  if (!field.collide(_cs, player.radius, _cv)) return false;
  playerGroup.updateMatrixWorld();
  let hit = false;
  for (const s of sph) {
    _cs.copy(s.c).applyMatrix4(playerGroup.matrixWorld); _cs0.copy(_cs);
    if (field.collide(_cs, s.r, ship.vel)) { ship.pos.add(_cs.sub(_cs0)); playerGroup.updateMatrixWorld(); hit = true; }
  }
  return hit;
}

// ---------- camera ----------
const camQ = new THREE.Quaternion(), camOff = new THREE.Vector3(), tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.15);
let menuT = 0;
function updateCamera(dt) {
  if (mode === 'menu') {
    menuT += dt * 0.06;
    const c = ship.pos;
    const r = 34 * shipBase.camScale; // [shipyard]
    camera.position.set(c.x + Math.cos(menuT) * r, c.y + 9 * shipBase.camScale, c.z + Math.sin(menuT) * r);
    camera.lookAt(c.x - 6, c.y + 2, c.z);
    camera.fov = 55; camera.updateProjectionMatrix();
    return;
  }
  camQ.slerp(ship.quat, 1 - Math.exp(-(cockpit ? 20 : 6) * dt));
  if (cockpit) camOff.fromArray(shipBase.eye); else camOff.set(0, 8, 26).multiplyScalar(shipBase.camScale); // [shipyard]
  camOff.applyQuaternion(camQ);
  camera.position.copy(ship.pos).add(camOff);
  camera.quaternion.copy(camQ);
  if (!cockpit) camera.quaternion.multiply(tilt);
  if (ship.shake > 0) {
    ship.shake = Math.max(0, ship.shake - dt * 1.8);
    const k = ship.shake * ship.shake;
    camera.position.add(_b.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(k * 3));
  }
  const targetFov = 65 + Math.min(20, Math.max(0, ship.vel.length() - maxSpeed()) * 0.08);
  camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-3 * dt));
  camera.updateProjectionMatrix();
  playerGroup.visible = !cockpit && !wrecked; // [core]
}

// ---------- universe ---------- [world]
const world = createWorld({ scene, camera, ship, sfx, particles, stations, pirates, toast, save: () => save(),
  getS: () => S, cap, used, refreshCargo: f => refreshCargo(f),
  upgrades: { list: UPGRADES, cost: upCost, max: MAX_UP, buy: buyUpgrade },
  // radiation: drains shields, then hull when hullOnly or the shield is empty
  drain(a, hullOnly) {
    if (mode === 'docked' || mode === 'menu' || wrecked) return;
    ship.lastDmg = t;
    if (!hullOnly) { // [shields] radiation goes through the shield system first
      const st = shields.state(player), take = st.broken ? 0 : Math.min(st.value, a);
      shields.drain(player, take, 0.6); a -= take;
    }
    if (a > 0) { player.wear(a * 0.4, { type: 'radiation', source: 'radiation' }); S.hull = player.stats.hull; refreshVitals(); } // [core] wears every part evenly
  },
  get mode() { return mode; }, get wrecked() { return wrecked; }, get yardActive() { return yard.active; },
  get net() { return net; }, get field() { return field; },
  radarExtra: () => markers.filter(m => m.home).map(m => ({ pos: m.pos, kind: 'home', hostile: false, name: m.name })) });

// ---------- save / load ----------
// [net] multiplayer hooks. In a friend's room the world is the host's; loadWorld swaps it in and out.
const net = createNet({ scene, camera, particles, ship, get player() { return player; }, laser, build, depleted, keys, mouse, toast,
  get field() { return field; }, get mode() { return mode; }, get wrecked() { return wrecked; },
  loadWorld: w => applySave({ ...snapshot(), blocks: w.blocks, depleted: w.depleted }),
  getAppearance: shipAppearance, // [net] the local blueprint, so friends see your design
  get world() { return world; }, // [world] shared salvage, veins, shards and gas pockets
  onFire: (w, o, d) => combat.remoteFire(w, o, d) }); // [combat] friends' shots
function snapshot() {
  const w = net.soloWorld; // [net] a guest's save keeps their own solo world, never the host's
  return { ...S, blocks: w ? w.blocks : build.serialize(), depleted: w ? w.depleted : [...depleted], ship: { p: ship.pos.toArray(), q: ship.quat.toArray() } };
}
function save() { try { S.partDmg = player.damageState(); localStorage.setItem(SAVE_KEY, JSON.stringify(snapshot())); } catch {} } // [core] partDmg: lost and damaged parts
function applySave(d) {
  S = { ...fresh(), ...d };
  S.cargo = { ...fresh().cargo, ...(d.cargo || {}) };
  S.up = { ...fresh().up, ...(d.up || {}) };
  S.contracts = d.contracts || {};
  world.attach(S); // [world] migrates S.world, binds unlocks, restores shared-world visuals
  depleted.clear(); (d.depleted || []).forEach(x => depleted.add(x));
  build.load(d.blocks && d.blocks.length ? d.blocks : starterOutpost(...OUTPOST_CELL));
  if (d.ship) { ship.pos.fromArray(d.ship.p); ship.quat.fromArray(d.ship.q); }
  else { ship.pos.copy(START); ship.quat.setFromEuler(new THREE.Euler(0, 0.15, 0)); }
  camQ.copy(ship.quat); ship.vel.set(0, 0, 0);
  if (!S.blueprint) S.blueprint = starterBlueprint(); // [core] old saves without a blueprint get the starter ship; v1 blueprints migrate
  applyBlueprint(Array.isArray(d.partDmg) ? d.partDmg : null);
  shields.refill(player); lastVit = ''; // [shields]
  pirates.clear();
  if (field) field.dispose(); // [perf] the field owns shared per-type meshes
  field = new AsteroidField(scene, depleted, [
    ...stations.map(s => ({ pos: s.position, r: 520 })), { pos: OUTPOST, r: 260 }, { pos: START, r: 160 }, ...world.clearZones()]); // [world]
  field.update(ship.pos);
  refreshCargo(); refreshVitals();
}
function boot(data) {
  let d = data && data.v ? data : null;
  if (!d) { try { d = JSON.parse(localStorage.getItem(SAVE_KEY)); } catch {} }
  applySave(d && d.v ? d : fresh());
}
ui = initMenus({ sfx, getShip: () => S && fin(), onHelp: () => setHelp(true), canFreeze: () => net.role === 'solo', // [ui]
  onPause: on => { keys.clear(); mouse.lmb = false; mouse.inside = false; if (on) { sfx.laser(false); sfx.engine(0, false); } },
  onQuit: () => { save(); location.reload(); } });
boot();
setInterval(() => { if (mode !== 'menu') save(); }, 8000);
addEventListener('beforeunload', save);

$('launch').onclick = () => {
  document.body.dataset.mode = 'flight'; // [ui]
  sfx.init();
  $('start').hidden = true; $('hud').hidden = false;
  setMode('flight');
  toast(touch.on ? 'Mine the glowing rocks ahead, Fire shoots. Dock at Haven Ring to sell' : 'Right click mines the glowing rocks ahead, left click fires. Dock at Haven Ring to sell', 'gold'); // [combat] [mobile]
};
document.body.classList.add('menu');

// ---------- loop ----------
function resize() {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
  particles.setScale(innerHeight * renderer.getPixelRatio(), camera.fov);
}
addEventListener('resize', resize); resize();

// [perf] Transparent double-sided materials render in two passes and force a program lookup (with
// allocations) on each pass every frame. For additive or flat (ring) meshes one pass looks the same.
scene.traverse(o => {
  const m = o.material;
  if (m && !Array.isArray(m) && m.transparent && m.side === THREE.DoubleSide && (m.blending === THREE.AdditiveBlending || o.geometry?.type === 'RingGeometry')) m.forceSinglePass = true;
});
// [perf] frame timing, dynamic resolution, tier downgrade, overlay (backquote) and the graphics setting
const perf = new Perf(renderer, pr => renderer.setPixelRatio(pr)); // post.js picks up the new ratio on its next frame
perf.THREE = THREE; // for test scripts
quality.onChange(() => perf.tierChanged());
graphicsSetting($('help').querySelector('.card'));
const _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3();
const curveTangent = (c, t, out) => out.subVectors(c.getPoint(Math.min(1, t + 0.0001), _t2), c.getPoint(Math.max(0, t - 0.0001), _t1)).normalize(); // [perf] same as Curve.getTangent, no alloc
const clock = new THREE.Clock();
let lastSpeed = '';
let t = 0;
function frame() {
  requestAnimationFrame(frame);
  if (!S) return;
  const pf0 = performance.now(); // [perf]
  const dt = Math.min(clock.getDelta(), 0.05);
  if (ui.paused && net.role === 'solo') { composer.render(); return; } // [ui] solo pause freezes the sector
  t += dt;
  if (yard.active) { yard.frame(dt); return; } // [shipyard] the editor renders its own scene
  if (touch.on) touch.update(dt); // [mobile] sticks, buttons and aim assist feed keys/mouse
  if (mode !== 'menu' && !wrecked) updateFlight(dt, t);
  if (mode !== 'menu') {
    const safe = inSafeZone(ship.pos);
    pirates.update(dt, t, { ship, safe, danger: danger(ship.pos), field, canSpawn: mode === 'flight' || mode === 'build', canBeHit: !wrecked && mode !== 'docked',
      onHit: takeDamage, hitR: shipBase.hitR, // [shipyard]
      outpost: { pos: OUTPOST, warn: () => toast('Torpedo inbound on your outpost!', 'warn') }, // [combat]
      onWing: (n, roles) => { toast(roles?.includes('carrier') ? 'Raider carrier inbound!' : n > 1 ? `${n} raiders inbound!` : 'Raider inbound!', 'warn'); sfx.blip(330, 0.35, 'square', 0.1); },
      onLoot: l => { // [world] materials from the loot tables in world/loot.js; [combat] sometimes a weapon part
        world.raiderLoot(l);
        if (l.part) { S.salvage = S.salvage || {}; S.salvage[l.part] = (S.salvage[l.part] || 0) + 1; toast(`Salvaged a weapon part: ${getPart(l.part)?.name || l.part}`, 'gold'); }
      } });
    // [shields] power, shields (regen runs on the shields channel), force fields and the cosmic event
    power.update(dt, player, { throttle: wrecked || mode === 'docked' ? 0 : Math.max(0, ship.throttle - 0.15) });
    shields.update(dt);
    forceFields.update(dt, t, { ship: wrecked ? null : ship, projectiles: combatWorld.projectiles });
    const rad = cosmic.update(dt, { ship: wrecked || mode === 'docked' ? null : ship, runtime: player, mode, isSafe: inSafeZone });
    $('shieldBar').classList.toggle('rad', rad > 0.05);
    powerUI.update(); // [shields] the power panel is the energy readout (hud.energy would duplicate it)
    refreshVitals();
    if (dmgT > 0 && (dmgT -= dt) <= 0) $('dmg').style.opacity = 0;
    const mt = mode === 'flight' ? `Flight · <span class="${safe ? 'safe' : 'hostile'}">${safe ? 'Safe zone' : 'Hostile space'}</span>` : mode === 'build' ? 'Build mode' : 'Docked';
    const mte = $('modeText'); if (mte._mt !== mt) { mte._mt = mt; mte.innerHTML = mt; } // [perf] no innerHTML read per frame
  }
  playerGroup.updateMatrixWorld(); // [core]
  field.update(ship.pos);
  updateCamera(dt);
  camera.updateMatrixWorld();
  sfx.listener(camera); // [ui] positional audio
  world.update(dt, t); // [world]
  combat.update(dt, t, { active: mode === 'flight' && !wrecked }); // [combat] weapons, mining beam, projectiles, target panel
  if (mode === 'build') updateBuild();
  build.rebuild();
  stations.forEach(s => s.update(t, dt));
  planets.forEach(p => { p.body.rotation.y += dt * 0.004; });
  for (const d of drones) {
    d.t += d.speed * dt;
    if (d.t >= 1) { d.from = d.to; newRoute(d); }
    d.curve.getPoint(d.t, d.obj.position);
    const tan = curveTangent(d.curve, Math.min(d.t, 0.999), _b); // [perf] Curve.getTangent allocates
    d.obj.quaternion.setFromUnitVectors(_a.set(0, 0, -1), tan);
  }
  particles.setScale(innerHeight * renderer.getPixelRatio(), camera.fov);
  particles.update(dt);
  dust.update(camera.position);
  sky.position.copy(camera.position);
  if (mode !== 'menu') {
    setText($('speed'), String(Math.round(ship.vel.length()))); // [perf] HUD writes only on change
    setStyle($('cursor'), 'transform', `translate3d(${mouse.x}px,${mouse.y}px,0)`);
    updateMarkers();
    // [world] the scanner feed (hud.radar) comes from world/index.js, plus radarExtra (createWorld) for the outpost
    sfx.music(pirates.list.length ? Math.min(1, 0.45 + pirates.list.length * 0.15) : 0);
    hud.frame(dt);
    const { st, d } = nearestStation();
    const pr = $('prompt'); // [ui] written only when the text changes
    const ptxt = mode === 'flight' && d < st.dockR ? `Press F to dock at ${st.name}` : mode === 'build' ? `Placing ${BLOCKS[selBlock].name} · wheel: distance ${placeDist} m` : '';
    if (pr.dataset.t !== ptxt) { pr.dataset.t = ptxt; pr.hidden = !ptxt; if (ptxt) pr.textContent = ptxt; }
  }
  net.update(dt, t); // [net]
  fx.update(dt, camera, mode === 'flight' ? THREE.MathUtils.clamp((ship.vel.length() - maxSpeed()) / (maxSpeed() * 0.8), 0, 1) : 0); // [gfx]
  const pf1 = performance.now(); // [perf]
  renderer.info.reset(); // [perf] count draw calls across all composer passes
  composer.render();
  perf.frame(pf1 - pf0, performance.now() - pf1, pf0); // [perf]
}
frame();
window.__game = { yard, get player() { return player; }, get shipStats() { return fin(); }, pirates, get field() { return field; }, camera, ship, get state() { return S; }, stations, get mode() { return mode; }, mouse, keys };
Object.assign(window.__game, { renderer, scene, post: composer, fx, net, world, combat }); // [gfx] [net] [world] [combat]
// [mobile] touch controls hook into the same keys/mouse input and a few game actions
initTouch({ keys, mouse, camera, ship, pirates, sfx, save, placeBlock, removeBlock, nearestStation, laserRange, field: () => field, mode: () => mode, placeDist: () => placeDist });
Object.assign(window.__game, { sfx, hud, ui }); // [ui]
Object.assign(window.__game, { perf, quality }); // [perf]
Object.assign(window.__game, { power, shields, forceFields, cosmic, build }); // [shields]
Object.defineProperty(window.__game, 'playerRt', { get: () => player }); // [core] one runtime: the player ship
}
