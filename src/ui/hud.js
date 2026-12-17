// HUD contract. Gameplay systems push state here; the UI module renders it. Calls are cheap: every
// element is written only when its value changes, and moving elements use transforms only.
//
// Contract (unchanged):
//   weapons(groups)          [{ key: '1', name: 'Autocannons', ammo?: number, heat: 0..1, ready: 0..1, active: bool }]
//   energy(state)            power.state() shape: { gen, use, stored, capacity, alloc: {engines, weapons, shields} }
//                            alloc values are either multipliers (0..1.5, drawn as quarter pips, 4 pips = 1.0)
//                            or whole pip counts (integers > 1.5 anywhere, drawn 1:1, up to 8)
//   target(info)             { name, kind: 'raider'|'ship'|'rock'|'wreck'|'station', hull: 0..1, shield: 0..1, distance, hostile } or null
//                            optional extras: pos (THREE.Vector3, live reference: the lock reticle follows it),
//                            radius (metres, sizes the reticle), color (CSS colour for the name), sub (second line text)
//   lock(progress)           0..1 while locking, >= 1 locked, null when not locking
//   damageFrom(dir)          ship-local unit vector toward the attacker (-Z forward, +X right, +Y up)
//   radar(contacts, shipPos, shipQuat)   [{ pos: Vector3 world, kind, hostile, name, color? }]
//   notice(text, kind = '', opts?)       kind '' | 'warn' | 'gold'; opts.icon = material id (auto-detected
//                                        from "<number> <Material name>" in the text when omitted)
// Additions:
//   setCamera(camera)        once; needed for the reticle
//   frame(dt)                once per frame after the camera moves: places the reticle
//   track(worldPos | null)   the reticle follows this point (a target's pos does the same)
//   radarRange(metres)       outer ring of the scanner (default 4000); inner rings are at 1/9 and 4/9 (sqrt scale)
//   clear()                  hide combat elements (on death, docking, leaving a room)
import * as THREE from 'three';
import { MATERIALS } from '../parts/api.js';
import { materialIcon } from './icons.js';
import './hud.css';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const coarse = matchMedia('(pointer: coarse)');
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clamp01 = v => (v > 1 ? 1 : v > 0 ? v : 0);
const fmtDist = d => (d >= 1000 ? (d / 1000).toFixed(d >= 10000 ? 0 : 1) + ' km' : Math.round(d) + ' m');
const KIND_LABEL = { raider: 'Raider', ship: 'Ship', rock: 'Asteroid', wreck: 'Wreck', station: 'Station', pod: 'Cargo pod', player: 'Pilot' };
const KIND_COLOR = { raider: '#ff5d73', hostile: '#ff5d73', station: '#7fd8ff', ship: '#5fff9f', player: '#5fff9f', friend: '#5fff9f',
  rock: '#8f9bb0', wreck: '#ffb36b', pod: '#ffd27a', loot: '#ffd27a', home: '#ff9db0', outpost: '#ff9db0', beacon: '#c79bff' };

let E = null; // element refs, built on first use
const S = { // last written values
  w: '', wv: [], e: {}, t: {}, lock: null, tpos: null, cam: null, range: 4000, radarT: 0, dpr: 0, rw: 0, rh: 0,
  dmgI: 0, rx: NaN, ry: NaN, rs: NaN, rmode: '', lastNotice: null,
};

function ensure() {
  if (E) return E;
  const root = $('hud') || document.body;
  root.insertAdjacentHTML('beforeend', `
    <div id="hudWeapons" class="hw" hidden></div>
    <div id="hudLock" class="hl" hidden aria-hidden="true">
      <div class="hl-box"><i></i><i></i><i></i><i></i></div>
      <svg class="hl-prog" viewBox="-50 -50 100 100"><circle r="46" pathLength="100"/></svg>
      <div class="hl-tag"></div>
      <div class="hl-arrow"></div>
    </div>
    <svg id="hudDmg" class="hd" viewBox="-100 -100 200 200" aria-hidden="true">
      <defs><linearGradient id="hdg" gradientUnits="userSpaceOnUse" x1="-42" y1="0" x2="42" y2="0"><stop offset="0" stop-color="#ff5d73" stop-opacity="0"/><stop offset=".5" stop-color="#ff5d73"/><stop offset="1" stop-color="#ff5d73" stop-opacity="0"/></linearGradient></defs>
      ${Array.from({ length: 8 }, () => '<path d="M-34.6 -82.1 A 89 89 0 0 1 34.6 -82.1" opacity="0"/>').join('')}
    </svg>
    <section id="hudRadar" class="panel hr" hidden aria-label="Scanner"><canvas></canvas><span class="hr-range"></span></section>`);
  // energy lives inside the flight panel
  const flight = $('flight');
  (flight || root).insertAdjacentHTML('beforeend', `
    <div id="hudEnergy" class="he" hidden>
      <div class="he-rows">
        <div class="he-row" data-c="engines"><span>ENG</span><div class="he-pips"></div></div>
        <div class="he-row" data-c="weapons"><span>WPN</span><div class="he-pips"></div></div>
        <div class="he-row" data-c="shields"><span>SHD</span><div class="he-pips"></div></div>
      </div>
      <div class="he-flow"><div class="he-bar"><i></i><u></u></div><span class="he-num"></span></div>
      <div class="he-store"><i></i></div>
      <div class="he-warn">Brownout · throttling</div>
    </div>`);
  // target panel: keep the ids main.js and others use (tName, tBar, tInfo), add kind and shield
  const tg = $('target');
  if (tg) {
    tg.className = 'panel tg';
    tg.innerHTML = `<div class="tg-head"><span class="tg-kind" id="tKind"></span><b id="tName"></b></div>
      <div class="tg-bars"><div class="tg-bar sh"><i id="tShield"></i></div><div class="tg-bar hu"><i id="tBar"></i></div></div>
      <span id="tInfo"></span>`;
  }
  const lockEl = $('hudLock');
  E = {
    weapons: $('hudWeapons'), lock: lockEl, lockBox: lockEl.querySelector('.hl-box'), lockProg: lockEl.querySelector('.hl-prog circle'),
    lockTag: lockEl.querySelector('.hl-tag'), dmg: [...$('hudDmg').querySelectorAll('path')],
    radar: $('hudRadar'), canvas: $('hudRadar').querySelector('canvas'), range: $('hudRadar').querySelector('.hr-range'),
    energy: $('hudEnergy'), target: tg, tKind: $('tKind'), tName: $('tName'), tHull: $('tBar'), tShield: $('tShield'), tInfo: $('tInfo'),
    toasts: $('toasts'),
  };
  E.dmg.forEach(p => p.setAttribute('stroke', 'url(#hdg)'));
  E.pips = {};
  for (const row of E.energy.querySelectorAll('.he-row')) E.pips[row.dataset.c] = row.querySelector('.he-pips');
  E.flowUse = E.energy.querySelector('.he-bar i'); E.flowGen = E.energy.querySelector('.he-bar u');
  E.flowNum = E.energy.querySelector('.he-num'); E.store = E.energy.querySelector('.he-store i');
  E.range.textContent = fmtDist(S.range);
  addEventListener('resize', () => { S.dpr = 0; });
  return E;
}

// write helpers: touch the DOM only on change
function setText(el, key, v) { if (S.t[key] !== v) { S.t[key] = v; el.textContent = v; } }
function setScale(el, key, v) { v = Math.round(clamp01(v) * 1000) / 1000; if (S.t[key] !== v) { S.t[key] = v; el.style.transform = `scaleX(${v})`; } }
function setHidden(el, v) { if (el.hidden !== v) el.hidden = v; }
function setClass(el, key, cls) { if (S.t[key] !== cls) { S.t[key] = cls; el.className = cls; } }

// ---------------------------------------------------------------- weapons
function weapons(groups) {
  const e = ensure();
  if (!groups || !groups.length) { setHidden(e.weapons, true); S.w = ''; return; }
  const sig = groups.map(g => g.key + ':' + g.name + ':' + (g.ammo != null)).join('|');
  if (sig !== S.w) {
    S.w = sig; S.wv = [];
    e.weapons.innerHTML = groups.map(g => `<div class="wg">
      <svg viewBox="0 0 40 40" aria-hidden="true"><circle class="wg-track" r="17" cx="20" cy="20"/><circle class="wg-heat" r="17" cx="20" cy="20" pathLength="100"/>
        <circle class="wg-track in" r="12.5" cx="20" cy="20"/><circle class="wg-ready" r="12.5" cx="20" cy="20" pathLength="100"/></svg>
      <kbd>${esc(g.key)}</kbd><div class="wg-t"><b>${esc(g.name)}</b>${g.ammo != null ? '<span class="wg-ammo"></span>' : ''}</div></div>`).join('');
    [...e.weapons.children].forEach(el => S.wv.push({ el, heat: el.querySelector('.wg-heat'), ready: el.querySelector('.wg-ready'), ammo: el.querySelector('.wg-ammo'), v: {} }));
  }
  setHidden(e.weapons, false);
  groups.forEach((g, i) => {
    const w = S.wv[i], v = w.v;
    const heat = Math.round(clamp01(g.heat || 0) * 100), ready = Math.round(clamp01(g.ready ?? 1) * 100);
    if (v.heat !== heat) { v.heat = heat; w.heat.style.strokeDashoffset = 100 - heat; }
    if (v.ready !== ready) { v.ready = ready; w.ready.style.strokeDashoffset = 100 - ready; }
    const cls = 'wg' + (g.active ? ' on' : '') + (ready >= 100 ? ' rdy' : '') + (heat >= 100 ? ' over' : heat >= 75 ? ' hot' : '') + (g.ammo === 0 ? ' dry' : '');
    if (v.cls !== cls) { v.cls = cls; w.el.className = cls; }
    if (w.ammo && v.ammo !== g.ammo) { v.ammo = g.ammo; w.ammo.textContent = g.ammo; }
  });
}

// ---------------------------------------------------------------- energy
const CH = ['engines', 'weapons', 'shields'];
function energy(st) {
  const e = ensure();
  if (!st || !(st.gen > 0 || st.capacity > 0 || st.use > 0)) { setHidden(e.energy, true); return; }
  setHidden(e.energy, false);
  const a = st.alloc || {};
  const counts = CH.map(c => +a[c] || 0);
  const mult = counts.every(v => v <= 1.5);
  const pips = counts.map(v => Math.round(mult ? v * 4 : v));
  const max = mult ? 6 : Math.min(8, Math.max(4, ...pips));
  CH.forEach((c, i) => {
    const box = e.pips[c], n = Math.min(max, pips[i]);
    if (S.e[c + 'm'] !== max) { S.e[c + 'm'] = max; box.innerHTML = '<i></i>'.repeat(max); S.e[c] = -1; }
    if (S.e[c] !== n) {
      S.e[c] = n;
      [...box.children].forEach((p, k) => { p.className = k < n ? (mult && k >= 4 ? 'on over' : 'on') : ''; });
    }
  });
  const gen = Math.max(0, +st.gen || 0), use = Math.max(0, +st.use || 0);
  const scale = Math.max(gen, use, 0.001) * 1.15;
  setScale(e.flowUse, 'eu', use / scale);
  const gx = Math.round(gen / scale * 1000) / 10;
  if (S.e.gx !== gx) { S.e.gx = gx; e.flowGen.style.transform = `translateX(${gx}cqw)`; }
  setText(e.flowNum, 'en', `${use.toFixed(1)} / ${gen.toFixed(1)}`);
  const frac = st.capacity > 0 ? clamp01(st.stored / st.capacity) : (use > gen ? 0 : 1);
  setScale(e.store, 'es', frac);
  const deficit = use > gen * 1.001;
  const brown = deficit && frac < 0.15;
  setClass(e.energy, 'ec', 'he' + (deficit ? ' deficit' : '') + (brown ? ' brown' : '') + (frac < 0.3 ? ' lowcell' : ''));
}

// ---------------------------------------------------------------- target, lock, reticle
function target(info) {
  const e = ensure();
  if (!e.target) return;
  if (!info) {
    setHidden(e.target, true);
    S.tpos = S.trackPos || null; S.tinfo = null;
    return;
  }
  setHidden(e.target, false);
  S.tinfo = info;
  if (info.pos) S.tpos = info.pos;
  const kind = info.kind || 'ship';
  setClass(e.target, 'tc', 'panel tg k-' + kind + (info.hostile ? ' hostile' : ''));
  setText(e.tKind, 'tk', info.hostile && kind !== 'raider' ? 'Hostile' : KIND_LABEL[kind] || kind);
  setText(e.tName, 'tn', info.name || KIND_LABEL[kind] || '');
  const col = info.color || '';
  if (S.t.tcol !== col) { S.t.tcol = col; e.tName.style.color = col; e.tHull.style.background = col; }
  const hasShield = info.shield != null && info.shield >= 0 && kind !== 'rock';
  if (S.t.ths !== hasShield) { S.t.ths = hasShield; e.tShield.parentNode.hidden = !hasShield; }
  if (hasShield) setScale(e.tShield, 'tsh', info.shield);
  setScale(e.tHull, 'thu', info.hull ?? 1);
  const dist = info.distance != null ? fmtDist(info.distance) : '';
  setText(e.tInfo, 'ti', info.sub ? (dist ? info.sub + ' · ' + dist : info.sub) : dist);
}
function lock(progress) {
  ensure();
  S.lock = progress == null ? null : Math.max(0, +progress || 0);
}
function track(pos) { S.trackPos = pos || null; S.tpos = pos || (S.tinfo && S.tinfo.pos) || null; }
function setCamera(cam) { S.cam = cam; }

const _v = new THREE.Vector3(), _w = new THREE.Vector3();
function frame(dt = 0.016) {
  if (!E) return;
  const el = E.lock, pos = S.tpos, cam = S.cam;
  if (!pos || !cam || (E.target && E.target.hidden && !S.trackPos)) { setHidden(el, true); S.rmode = ''; return; }
  const W = innerWidth, H = innerHeight;
  _v.copy(pos).project(cam);
  const behind = _v.z > 1;
  let x = (_v.x * 0.5 + 0.5) * W, y = (-_v.y * 0.5 + 0.5) * H;
  const on = !behind && x > 0 && x < W && y > 0 && y < H;
  const lockP = S.lock;
  const locked = lockP != null && lockP >= 1;
  let mode, size = 0, ang = 0;
  if (on) {
    // reticle size follows the target's apparent size
    const dist = _w.copy(pos).sub(cam.position).length();
    const r = (S.tinfo && S.tinfo.radius) || 12;
    const f = H / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)));
    size = Math.max(34, Math.min(200, (r / Math.max(dist, 1)) * f * 2.3));
    mode = locked ? 'locked' : lockP != null ? 'locking' : 'track';
  } else {
    // off screen: an arrow on a ring around the crosshair points the shortest way to the target
    let dx = _v.x, dy = _v.y;
    if (behind) { dx = -dx; dy = -dy; if (Math.abs(dx) + Math.abs(dy) < 1e-4) dy = -1; }
    ang = Math.atan2(dx * W, dy * H);
    const R = Math.min(W, H) * 0.22;
    x = W / 2 + Math.sin(ang) * R; y = H / 2 - Math.cos(ang) * R;
    mode = 'off';
  }
  setHidden(el, false);
  const hostile = !!(S.tinfo && S.tinfo.hostile);
  const cls = 'hl ' + mode + (hostile ? ' hostile' : '') + (reduced.matches ? ' still' : '');
  if (S.rmode !== cls) { S.rmode = cls; el.className = cls; }
  const rx = Math.round(x * 2) / 2, ry = Math.round(y * 2) / 2;
  if (rx !== S.rx || ry !== S.ry) { S.rx = rx; S.ry = ry; el.style.transform = `translate3d(${rx}px,${ry}px,0)`; }
  if (mode === 'off') {
    const a = Math.round(ang * 57.3);
    if (S.ra !== a) { S.ra = a; el.style.setProperty('--a', a + 'deg'); }
    return;
  }
  // locking: brackets start wide and rotated, then close in; progress ring fills
  const p = lockP == null ? 0 : clamp01(lockP);
  const spin = mode === 'locking' && !reduced.matches ? (1 - p) * 90 : 0;
  const s = Math.round(size * (mode === 'locking' ? 1.9 - 0.9 * p : 1));
  const key = s + ':' + Math.round(spin);
  if (S.rs !== key) { S.rs = key; E.lockBox.style.transform = `translate(-50%,-50%) rotate(${Math.round(spin)}deg)`; E.lockBox.style.width = E.lockBox.style.height = s + 'px'; }
  const pr = Math.round(p * 100);
  if (S.rp !== pr) { S.rp = pr; E.lockProg.style.strokeDashoffset = 100 - pr; }
  const ps = Math.round(size * 0.5 + 16);
  if (S.rps !== ps) { S.rps = ps; E.lockProg.parentNode.style.width = E.lockProg.parentNode.style.height = ps * 2 + 'px'; }
  const tag = mode === 'locked' ? 'LOCKED' : mode === 'locking' ? `LOCK ${pr}%` : '';
  if (S.rtag !== tag) { S.rtag = tag; E.lockTag.textContent = tag; }
  const ty = Math.round(s / 2 + 8);
  if (S.rty !== ty) { S.rty = ty; E.lockTag.style.transform = `translate(-50%, ${ty}px)`; }
}

// ---------------------------------------------------------------- damage direction
function damageFrom(dir) {
  const e = ensure();
  if (!dir) return;
  const l = Math.hypot(dir.x, dir.y, dir.z) || 1;
  const x = dir.x / l, y = dir.y / l, z = dir.z / l;
  // forward and above read as "top", behind and below as "bottom", sides as sides
  const ang = Math.atan2(x, y - z) * 57.2958;
  const p = e.dmg[S.dmgI++ % e.dmg.length];
  p.setAttribute('transform', `rotate(${ang.toFixed(1)})`);
  p.getAnimations?.().forEach(a => a.cancel());
  const frames = reduced.matches ? [{ opacity: 0.95 }, { opacity: 0 }] : [{ opacity: 1, strokeWidth: 9 }, { opacity: 0.85, strokeWidth: 6, offset: 0.25 }, { opacity: 0, strokeWidth: 4 }];
  if (p.animate) p.animate(frames, { duration: 1300, easing: 'ease-in' });
}

// ---------------------------------------------------------------- scanner
const _inv = new THREE.Quaternion(), _l = new THREE.Vector3();
const _pts = [];
function radar(contacts, shipPos, shipQuat) {
  const e = ensure();
  setHidden(e.radar, false);
  const now = performance.now();
  if (now - S.radarT < (coarse.matches ? 50 : 33)) return; // 20 or 30 Hz is plenty for a scanner
  S.radarT = now;
  const cv = e.canvas;
  if (!S.dpr) {
    const r = cv.getBoundingClientRect();
    S.rw = r.width; S.rh = r.height; S.dpr = Math.min(3, devicePixelRatio || 1);
    cv.width = Math.round(S.rw * S.dpr); cv.height = Math.round(S.rh * S.dpr);
  }
  const W = S.rw, H = S.rh;
  if (!W || !H) return;
  const g = cv.getContext('2d');
  g.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const cx = W / 2, cy = H * 0.58, rx = W * 0.47, ry = rx * 0.4;
  const R = S.range;
  // disc
  const grd = g.createRadialGradient(cx, cy, 0, cx, cy, rx);
  grd.addColorStop(0, 'rgba(127,216,255,.16)'); grd.addColorStop(1, 'rgba(127,216,255,.03)');
  g.fillStyle = grd;
  g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); g.fill();
  g.lineWidth = 1;
  for (const k of [1 / 3, 2 / 3, 1]) {
    g.strokeStyle = k === 1 ? 'rgba(127,216,255,.45)' : 'rgba(127,216,255,.18)';
    g.beginPath(); g.ellipse(cx, cy, rx * k, ry * k, 0, 0, Math.PI * 2); g.stroke();
  }
  g.strokeStyle = 'rgba(127,216,255,.14)';
  g.beginPath(); g.moveTo(cx - rx, cy); g.lineTo(cx + rx, cy); g.moveTo(cx, cy - ry); g.lineTo(cx, cy + ry); g.stroke();
  // forward view cone
  g.fillStyle = 'rgba(127,216,255,.07)';
  g.beginPath(); g.moveTo(cx, cy); g.ellipse(cx, cy, rx, ry, 0, -Math.PI / 2 - 0.62, -Math.PI / 2 + 0.62); g.closePath(); g.fill();
  // own ship
  g.fillStyle = '#eaf2ff';
  g.beginPath(); g.moveTo(cx, cy - 5); g.lineTo(cx + 3.6, cy + 3); g.lineTo(cx, cy + 1.6); g.lineTo(cx - 3.6, cy + 3); g.closePath(); g.fill();
  if (!contacts || !contacts.length || !shipPos || !shipQuat) return;
  _inv.copy(shipQuat).invert();
  _pts.length = 0;
  for (let i = 0; i < contacts.length; i++) {
    const c = contacts[i];
    if (!c || !c.pos) continue;
    _l.copy(c.pos).sub(shipPos).applyQuaternion(_inv);
    const d = _l.length();
    if (d < 1) continue;
    const edge = d > R;
    const k = Math.sqrt(Math.min(d, R) / R) / d;
    _pts.push({ x: cx + _l.x * k * rx, y: cy + _l.z * k * ry, h: _l.y * k * rx * 0.55, z: _l.z * k, c, d, edge });
  }
  _pts.sort((a, b) => a.z - b.z || b.d - a.d); // far side first, nearer contacts drawn on top
  const n = Math.min(_pts.length, 80);
  for (let i = 0; i < n; i++) {
    const p = _pts[i], c = p.c;
    const col = c.color || (c.hostile ? KIND_COLOR.hostile : KIND_COLOR[c.kind] || '#cfe3ff');
    const below = p.h < 0;
    g.globalAlpha = p.edge ? 0.55 : below ? 0.7 : 1;
    // stalk from the disc to the contact's height
    g.strokeStyle = col; g.lineWidth = 1;
    if (Math.abs(p.h) > 1.5) {
      g.globalAlpha *= 0.65;
      g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x, p.y - p.h); g.stroke();
      g.globalAlpha = p.edge ? 0.55 : below ? 0.7 : 1;
    }
    g.fillStyle = col;
    g.beginPath(); g.ellipse(p.x, p.y, 1.8, 0.8, 0, 0, Math.PI * 2); g.fill(); // foot on the disc
    const x = p.x, y = p.y - p.h;
    g.beginPath();
    const kind = c.hostile ? 'raider' : c.kind;
    if (kind === 'station' || kind === 'outpost' || kind === 'home') g.rect(x - 3, y - 3, 6, 6);
    else if (kind === 'raider') { g.moveTo(x, y - 4.2); g.lineTo(x + 3.8, y + 2.6); g.lineTo(x - 3.8, y + 2.6); g.closePath(); }
    else if (kind === 'rock') g.arc(x, y, 1.8, 0, Math.PI * 2);
    else if (kind === 'pod' || kind === 'loot' || kind === 'wreck') { g.moveTo(x, y - 3.5); g.lineTo(x + 3.5, y); g.lineTo(x, y + 3.5); g.lineTo(x - 3.5, y); g.closePath(); }
    else g.arc(x, y, 2.8, 0, Math.PI * 2);
    if (p.edge) { g.lineWidth = 1.2; g.stroke(); } else g.fill();
  }
  g.globalAlpha = 1;
}
function radarRange(m) {
  ensure();
  S.range = Math.max(200, +m || 4000);
  E.range.textContent = fmtDist(S.range);
}

// ---------------------------------------------------------------- notices
const MAT_RE = (() => {
  const names = Object.entries(MATERIALS).map(([id, m]) => [m.name, id]).sort((a, b) => b[0].length - a[0].length);
  return { re: new RegExp('\\b\\d+\\s+(' + names.map(n => n[0].replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')).join('|') + ')\\b'), map: Object.fromEntries(names) };
})();
function notice(text, kind = '', opts = {}) {
  const e = ensure();
  const box = e.toasts;
  if (!box) return;
  text = String(text);
  const last = S.lastNotice;
  // repeated notices merge into one with a counter instead of stacking up
  if (last && last.text === text && last.kind === kind && last.el.isConnected && !last.el.classList.contains('out')) {
    last.n++;
    last.badge.textContent = '×' + last.n; last.badge.hidden = false;
    clearTimeout(last.t1); clearTimeout(last.t2);
    schedule(last);
    last.el.animate?.([{ transform: 'scale(1.04)' }, { transform: 'none' }], { duration: 180 });
    return;
  }
  let icon = opts.icon;
  if (!icon) { const m = MAT_RE.re.exec(text); if (m) icon = MAT_RE.map[m[1]]; }
  const d = document.createElement('div');
  d.className = 'toast ' + kind;
  d.setAttribute('role', kind === 'warn' ? 'alert' : 'status');
  d.innerHTML = (icon && MATERIALS[icon] ? `<img src="${materialIcon(icon)}" alt="">` : `<i class="ti"></i>`) + `<span></span><b class="tx" hidden></b>`;
  d.querySelector('span').textContent = text;
  box.prepend(d);
  while (box.children.length > 5) box.lastChild.remove();
  const rec = { text, kind, el: d, n: 1, badge: d.querySelector('.tx') };
  S.lastNotice = rec;
  schedule(rec);
}
function schedule(rec) {
  const life = rec.kind === 'warn' ? 4200 : 3200;
  rec.t1 = setTimeout(() => rec.el.classList.add('out'), life);
  rec.t2 = setTimeout(() => rec.el.remove(), life + 450);
}

function clear() {
  if (!E) return;
  weapons(null); lock(null); target(null); track(null);
  setHidden(E.lock, true);
}

export const hud = { weapons, energy, target, lock, damageFrom, radar, notice, setCamera, frame, track, radarRange, clear };
if (import.meta.env?.DEV) window.__hud = hud;
