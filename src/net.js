// Multiplayer: WebRTC peer-to-peer through PeerJS, no backend of our own.
// Star topology: the host owns the shared world (outpost blocks, depleted rocks) and relays
// every message. Each player keeps their own credits, cargo and upgrades in their own save.
// Every peer message is untrusted: it is validated, clamped and rate limited before use.
import * as THREE from 'three';
import { Peer } from 'peerjs';
import { createShipRuntime } from './shipdesign.js';
import { BLOCKS } from './build.js';
import { WS_KEY } from './world/state.js'; // [world]
import './net.css';
import { WEAPON_IDS } from './combat/defs.js'; // [combat]
import { combat } from './combat/world.js'; // [combat] friendly-fire setting

export const NET = {
  prefix: 'starforge-',   // PeerJS id of a room: starforge-<code>
  maxPlayers: 8,
  sendHz: 15,             // ship state rate
  delay: 100,             // interpolation buffer, ms
  extrapolate: 350,       // dead reckoning when packets are late, ms
  // WebRTC ICE servers. Some strict NATs need a TURN relay; add one here, e.g.
  // { urls: 'turn:turn.example.com:3478', username: 'user', credential: 'secret' }
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }],
};
const PROTO = 1;
const COLORS = ['#7fd8ff', '#ffd27a', '#5fff9f', '#ff7ae6', '#ff9f5a', '#b08cff', '#ff6a7d', '#e6f0ff'];
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const NAME_KEY = 'starforge-name';
const BLOCK_IDS = new Set(BLOCKS.map(b => b.id));
const ROCK_ID = /^-?\d{1,6},-?\d{1,6},-?\d{1,6}:\d{1,4}$/;
const CTRL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;
const FF_KEY = 'starforge-ff'; // [combat]
const STATE_CH = 77; // id of the extra unordered, no-retransmit data channel used for ship state

// ---------- small helpers ----------
const $ = id => document.getElementById(id);
const now = () => performance.now();
const clean = (s, n) => typeof s === 'string' ? s.replace(CTRL, '').trim().slice(0, n) : '';
const isInt = (v, lim) => Number.isInteger(v) && Math.abs(v) <= lim;
const r2 = x => Math.round(x * 100) / 100, r4 = x => Math.round(x * 1e4) / 1e4;
const wire = v => [r2(v.x), r2(v.y), r2(v.z)], wireDir = v => [r4(v.x), r4(v.y), r4(v.z)]; // [combat]
const bucket = (rate, burst) => ({ rate, burst, n: burst, t: now() });
function take(b) {
  const t = now();
  b.n = Math.min(b.burst, b.n + (t - b.t) / 1000 * b.rate); b.t = t;
  if (b.n < 1) return false;
  b.n--; return true;
}
const enc = new TextEncoder();
function cleanAppearance(a) { // opaque, but bounded so it always fits in one message
  if (a === undefined || a === null) return null;
  try { const s = JSON.stringify(a); return s && enc.encode(s).length <= 12000 ? JSON.parse(s) : null; } catch { return null; }
}
const cleanCode = s => (String(s || '').toUpperCase().match(/[A-Z0-9]/g) || []).join('').slice(0, 4);
function makeCode() {
  const r = crypto.getRandomValues(new Uint8Array(4));
  return [...r].map(x => CODE_CHARS[x % CODE_CHARS.length]).join('');
}
function brokerOptions() {
  const base = { config: { iceServers: NET.iceServers }, debug: 0 };
  const q = new URLSearchParams(location.search).get('broker');
  if (!q) return base; // PeerJS free cloud broker
  const m = /^(?:(wss?|https?):\/\/)?([\w.-]+)(?::(\d{1,5}))?(\/[\w./-]*)?$/.exec(q.trim());
  if (!m) return base;
  const secure = m[1] ? m[1].endsWith('s') : location.protocol === 'https:';
  return { ...base, host: m[2], port: +(m[3] || (secure ? 443 : 80)), path: m[4] || '/', secure };
}
// Splits a list into parts whose JSON stays well under PeerJS's 16 KB JSON message limit.
function parts(list, max = 11000) {
  const out = []; let cur = [], size = 2;
  for (const x of list) {
    const n = JSON.stringify(x).length + 1;
    if (cur.length && size + n > max) { out.push(cur); cur = []; size = 2; }
    cur.push(x); size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}
function errorText(e, code) {
  switch (e?.type) {
    case 'peer-unavailable': return `Room ${code} not found. Check the code; a room closes when its host leaves.`;
    case 'browser-incompatible': return 'This browser does not support WebRTC multiplayer.';
    case 'webrtc': case 'negotiation-failed': return 'Could not open a direct connection (strict NAT or firewall). A TURN server may be needed.';
    case 'unavailable-id': return 'That room code is taken. Try again.';
    default: return 'Matchmaking server unreachable. Check your connection, or play solo.';
  }
}

// ---------- remote ship look ----------
// The one place remote ships are built. `appearance` is the opaque, untrusted JSON a peer sent from its
// getAppearance() hook: a v2 blueprint. Returns a ShipRuntime ({ group, flames, nozzles, laserOrigin, ... }).
export function makeRemoteShipMesh(appearance) {
  // createShipRuntime validates untrusted blueprints and falls back to the starter ship. No point light
  // per remote ship (every light adds shading cost to the whole scene); far LOD and time-sliced building
  // keep big remote ships cheap.
  return createShipRuntime(appearance, { light: false, lod: true, sliced: true });
}
// Ship meshes share materials with the local player's ship: free only their own geometry.
const freeShip = mesh => mesh.dispose?.();
let beamGeo, beamMat, beamCore;
function makeBeam() {
  beamGeo ||= [new THREE.CylinderGeometry(0.35, 0.35, 1, 8, 1, true).translate(0, 0.5, 0), new THREE.CylinderGeometry(0.15, 0.15, 1, 6).translate(0, 0.5, 0)];
  beamMat ||= new THREE.MeshBasicMaterial({ color: new THREE.Color('#7fe8ff').multiplyScalar(2), transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false });
  beamCore ||= new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffffff').multiplyScalar(2) });
  const b = new THREE.Group();
  b.add(new THREE.Mesh(beamGeo[0], beamMat), new THREE.Mesh(beamGeo[1], beamCore));
  b.visible = false;
  return b;
}

// [combat] Weapon fire: [w, ox,oy,oz, dx,dy,dz] where w indexes WEAPON_IDS (combat/defs.js), o is the muzzle
// (world metres) and d the unit direction. Guests send ['f', ...]; the host relays ['f', pid, ...]. Shots are
// drawn on every screen; they damage another player only if that player turned friendly fire on.
function parseFire(a, o) {
  if (a.length !== o + 7 || !isInt(a[o], 64) || a[o] < 0 || a[o] >= WEAPON_IDS.length) return null;
  for (let i = o + 1; i < o + 7; i++) if (typeof a[i] !== 'number' || !Number.isFinite(a[i])) return null;
  const c = x => Math.max(-1e6, Math.min(1e6, x));
  const d = new THREE.Vector3(a[o + 4], a[o + 5], a[o + 6]), l = d.length();
  if (l < 0.5 || l > 1.5) return null;
  return { w: a[o], p: new THREE.Vector3(c(a[o + 1]), c(a[o + 2]), c(a[o + 3])), d: d.divideScalar(l) };
}

// Ship state wire format (16 numbers): [t, px,py,pz, qx,qy,qz,qw, vx,vy,vz, throttle, flags, hx,hy,hz]
// flags: 1 laser firing (h = beam end), 2 docked, 4 hidden (wrecked or in menu)
function parseState(a, o) {
  if (a.length !== o + 16) return null;
  for (let i = o; i < o + 16; i++) if (typeof a[i] !== 'number' || !Number.isFinite(a[i])) return null;
  const P = 1e6, V = 5000, c = (x, m) => Math.max(-m, Math.min(m, x));
  const q = new THREE.Quaternion(a[o + 4], a[o + 5], a[o + 6], a[o + 7]);
  const l = q.length(); if (l < 0.5 || l > 1.5) return null;
  return {
    t: a[o], q: q.normalize(),
    p: new THREE.Vector3(c(a[o + 1], P), c(a[o + 2], P), c(a[o + 3], P)),
    v: new THREE.Vector3(c(a[o + 8], V), c(a[o + 9], V), c(a[o + 10], V)),
    thr: Math.max(0, Math.min(3, a[o + 11])), f: a[o + 12] & 7,
    h: new THREE.Vector3(c(a[o + 13], P), c(a[o + 14], P), c(a[o + 15], P)),
  };
}

// g: hooks from main.js (scene, camera, particles, ship, player, laser, build, depleted, field,
// mode, wrecked, keys, mouse, toast, loadWorld, getAppearance).
export function createNet(g) {
  let role = 'solo'; // solo | connecting | host | guest
  let peer = null, room = '', myPid = 0, myName = '', soloWorld = null, pending = null;
  const remotes = new Map();   // pid -> remote ship
  const clients = new Map();   // host only: peer id -> client record
  let hostConn = null, hostDc = null, hostSeen = 0, rtt = 0;
  const dmg = new Map();       // rock id -> hp fraction (0..1) for partly mined rocks
  const dirtyRocks = new Map();
  let sendAcc = 0, rockAcc = 0, apAcc = 0, lastAp = 'null', lastField = null, lastChunk = '', pingTimer = 0;
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Quaternion(), _c = new THREE.Color();
  const UP = new THREE.Vector3(0, 1, 0);

  // ---------- DOM ----------
  const hud = $('hud');
  hud.insertAdjacentHTML('beforeend', `
    <section id="netPanel" class="panel" hidden>
      <div class="nethead"><b id="netRoom"></b><span id="netPing"></span></div>
      <ul id="netPlayers"></ul>
      <div class="netbtns"><button id="netInvite" type="button">Invite</button><button id="netChat" type="button">Chat</button><button id="netLeave" type="button" class="ghost">Leave</button></div>
      <button id="netFF" type="button" class="ghost" title="Whether friends' shots can damage your ship">Friendly fire: off</button>
      <input id="netLink" readonly hidden aria-label="Invite link">
    </section>
    <div id="chatLog" aria-live="polite"></div>
    <form id="chatForm" hidden autocomplete="off"><input id="chatInput" maxlength="140" placeholder="Say something · Enter to send · Esc to close" aria-label="Chat message"></form>
    <div id="netBanner" role="alert" hidden></div>`);
  const status = $('netStatus');
  function setStatus(msg, kind = '') { if (status) { status.textContent = msg; status.className = 'small ' + kind; } }
  function setLobbyBusy(b) { for (const id of ['hostBtn', 'joinBtn']) if ($(id)) $(id).disabled = b; }
  let bannerT = 0;
  function banner(msg) {
    const b = $('netBanner'); b.textContent = msg; b.hidden = false;
    clearTimeout(bannerT); bannerT = setTimeout(() => { b.hidden = true; }, 7000);
  }
  function chatLine(name, color, text) {
    const log = $('chatLog'), d = document.createElement('div');
    if (name !== null) { const b = document.createElement('b'); b.textContent = name + ': '; b.style.color = color; d.append(b); }
    else d.className = 'sys';
    d.append(document.createTextNode(text));
    log.append(d);
    while (log.children.length > 30) log.firstChild.remove();
    setTimeout(() => d.classList.add('old'), 12000);
  }
  function renderPlayers() {
    const ul = $('netPlayers'); ul.textContent = '';
    const add = (name, color, extra) => {
      const li = document.createElement('li'), i = document.createElement('i'), s = document.createElement('span');
      i.style.background = color; s.textContent = name;
      li.append(i, s);
      if (extra) { const sm = document.createElement('small'); sm.textContent = extra; li.append(sm); }
      ul.append(li);
    };
    add(myName + ' (you)', COLORS[role === 'host' ? 0 : myColor % COLORS.length], role === 'host' ? 'host' : '');
    for (const r of remotes.values()) {
      const c = role === 'host' ? [...clients.values()].find(x => x.pid === r.pid) : null;
      add(r.name, r.color, r.pid === 0 ? 'host' : c?.rtt ? Math.round(c.rtt) + ' ms' : '');
    }
    $('netRoom').textContent = `Room ${room} · ${remotes.size + 1}/${NET.maxPlayers}`;
    $('netPing').textContent = role === 'guest' && rtt ? Math.round(rtt) + ' ms' : '';
  }
  let myColor = 0;
  function showPanel(v) {
    $('netPanel').hidden = !v;
    const rs = $('resetSave'); if (rs) { rs.disabled = v; rs.title = v ? 'Leave multiplayer first' : ''; }
  }

  // ---------- lobby ----------
  const nameIn = $('pname'), codeIn = $('joinCode');
  let stored = ''; try { stored = localStorage.getItem(NAME_KEY) || ''; } catch {}
  if (nameIn) nameIn.value = clean(stored, 16) || 'Pilot-' + makeCode().slice(0, 2);
  const getName = () => {
    const n = clean(nameIn?.value, 16) || 'Pilot';
    try { localStorage.setItem(NAME_KEY, n); } catch {}
    return n;
  };
  for (const el of [nameIn, codeIn]) el?.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && el === codeIn) join(); });
  codeIn?.addEventListener('input', () => { const v = codeIn.value; const m = /#join-([a-z0-9]{4})/i.exec(v); codeIn.value = cleanCode(m ? m[1] : v); });
  const inv = /^#join-([A-Za-z0-9]{4})$/.exec(location.hash);
  if (inv && codeIn) { codeIn.value = cleanCode(inv[1]); setStatus(`You're invited to room ${codeIn.value}. Pick a name and press Join.`, 'good'); $('joinBtn')?.classList.add('primary'); }
  $('hostBtn')?.addEventListener('click', host);
  $('joinBtn')?.addEventListener('click', join);
  let netLaunch = false;
  $('launch')?.addEventListener('click', () => { if (!netLaunch && role === 'connecting') abort(''); });
  function launchGame() { netLaunch = true; $('launch').click(); netLaunch = false; }

  function abort(msg) {
    if (pending) { clearTimeout(pending.timer); pending = null; }
    if (peer) { try { peer.destroy(); } catch {} peer = null; }
    hostConn = hostDc = null; role = 'solo';
    setLobbyBusy(false);
    setStatus(msg, msg ? 'bad' : '');
  }
  function newPeer(id) {
    try { return new Peer(id, brokerOptions()); }
    catch (e) { abort(errorText(e)); return null; }
  }

  // ---------- hosting ----------
  function host(_, attempt = 0) {
    if (role !== 'solo') return;
    if (!window.RTCPeerConnection) { setStatus(errorText({ type: 'browser-incompatible' }), 'bad'); return; }
    role = 'connecting'; myName = getName(); setLobbyBusy(true);
    setStatus('Connecting to the matchmaking server…');
    const code = makeCode();
    const p = peer = newPeer(NET.prefix + code.toLowerCase());
    if (!p) return;
    pending = { timer: setTimeout(() => abort(errorText({ type: 'network' })), 12000) };
    p.on('open', () => {
      if (peer !== p) return;
      clearTimeout(pending?.timer); pending = null;
      role = 'host'; room = code; myPid = 0; myColor = 0;
      setLobbyBusy(false); setStatus('');
      startPings();
      launchGame();
      showPanel(true); renderPlayers();
      banner(`Hosting room ${code}. Press Invite to copy a link for friends.`);
      chatLine(null, '', `Room ${code} is open. Friends join with this code or your invite link.`);
    });
    p.on('connection', onIncoming);
    p.on('disconnected', () => { // lost the broker: friends stay connected, new joins wait for a reconnect
      if (peer !== p || role !== 'host') return;
      chatLine(null, '', 'Matchmaking server lost. Players in the room stay connected; reconnecting…');
      setTimeout(() => { if (peer === p && p.disconnected && !p.destroyed) try { p.reconnect(); } catch {} }, 3000);
    });
    p.on('error', e => {
      if (peer !== p) return;
      if (role === 'connecting') {
        if (e.type === 'unavailable-id' && attempt < 4) { abort(''); host(null, attempt + 1); return; }
        abort(errorText(e, code));
      } else if (role === 'host' && ['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type)) {
        setTimeout(() => { if (peer === p && p.disconnected && !p.destroyed) try { p.reconnect(); } catch {} }, 5000);
      }
    });
  }
  let nextPid = 1;
  function onIncoming(conn) {
    if (role !== 'host') { conn.close(); return; }
    const c = { conn, dc: null, pid: 0, name: '', ci: 0, ready: false, seen: now(), rtt: 0,
      b: { state: bucket(40, 40), rock: bucket(30, 60), block: bucket(20, 30), chat: bucket(1.5, 4), misc: bucket(5, 10), fire: bucket(30, 40) } }; // [combat] fire
    conn.on('open', () => {
      if (role !== 'host') { conn.close(); return; }
      clients.set(conn.peer, c);
      c.dc = stateChannel(conn, data => onClientMsg(c, data, true));
    });
    conn.on('data', d => onClientMsg(c, d, false));
    conn.on('close', () => dropClient(c, 'left'));
    conn.on('error', () => {});
  }
  function hostSendAll(msg, except) { for (const c of clients.values()) if (c.ready && c !== except) safeSend(c.conn, msg); }
  function hostStateAll(msg, except) {
    const s = JSON.stringify(msg);
    for (const c of clients.values()) if (c.ready && c !== except) rawSend(c.dc, c.conn, s, msg);
  }
  function onClientMsg(c, m, raw) {
    if (role !== 'host' || !Array.isArray(m) || typeof m[0] !== 'string') return;
    c.seen = now();
    const t = m[0];
    if (!c.ready) {
      if (t !== 'hi' || raw || !take(c.b.misc)) return;
      if (m[1] !== PROTO) { safeSend(c.conn, ['err', 'version']); setTimeout(() => c.conn.close(), 400); return; }
      if ([...clients.values()].filter(x => x.ready).length >= NET.maxPlayers - 1) { safeSend(c.conn, ['full']); setTimeout(() => c.conn.close(), 400); return; }
      c.name = clean(m[2], 16) || 'Pilot';
      const used = new Set([0, ...[...clients.values()].filter(x => x.ready).map(x => x.ci)]);
      c.ci = [...COLORS.keys()].find(i => !used.has(i)) ?? 1;
      c.pid = nextPid++; c.ready = true;
      const app = cleanAppearance(m[3]);
      safeSend(c.conn, ['welcome', c.pid, c.ci, myName, [r2(g.ship.pos.x), r2(g.ship.pos.y), r2(g.ship.pos.z)]]);
      safeSend(c.conn, ['join', 0, myName, 0, cleanAppearance(g.getAppearance?.()), 1]);
      for (const r of remotes.values()) safeSend(c.conn, ['join', r.pid, r.name, r.ci, r.app, 1]);
      for (const p of parts(g.build.serialize())) safeSend(c.conn, ['wb', p]);
      for (const p of parts([...g.depleted])) safeSend(c.conn, ['wd', p]);
      for (const p of parts([...dmg])) safeSend(c.conn, ['wm', p]);
      for (const p of parts(g.world?.netValues() || [])) safeSend(c.conn, ['ww', p]); // [world]
      safeSend(c.conn, ['wend']);
      hostSendAll(['join', c.pid, c.name, c.ci, app, 0], c);
      addRemote(c.pid, c.name, c.ci, app, false);
      return;
    }
    switch (t) {
      case 's': {
        if (!take(c.b.state)) return;
        const e = parseState(m, 1); if (!e) return;
        onState(c.pid, e);
        hostStateAll(['s', c.pid, ...m.slice(1)], c);
        return;
      }
      case 'm': {
        if (raw || !take(c.b.rock)) return;
        const id = m[1], f = m[2];
        if (typeof id !== 'string' || !ROCK_ID.test(id) || typeof f !== 'number' || !(f >= 0 && f <= 1)) return;
        if (applyRock(id, f)) hostSendAll(['m', id, f], c);
        return;
      }
      // Remote block edits rebuild the instanced meshes at once, so build-mode raycasts never see a stale block.
      case 'b': case 'x': {
        if (raw || !take(c.b.block)) return;
        const [, x, y, z, id] = m;
        if (!isInt(x, 4096) || !isInt(y, 4096) || !isInt(z, 4096)) return;
        const k = g.build.key(x, y, z), cur = g.build.blocks.get(k);
        if (t === 'b') {
          if (!BLOCK_IDS.has(id)) return;
          if (cur || g.build.blocks.size >= 20000) { safeSend(c.conn, cur ? ['b', x, y, z, cur.id] : ['x', x, y, z]); return; }
          g.build.set(x, y, z, id); g.build.rebuild(); hostSendAll(['b', x, y, z, id], c);
        } else {
          if (!cur) return;
          if (cur.id === 'core') { safeSend(c.conn, ['b', x, y, z, 'core']); return; }
          g.build.remove(k); g.build.rebuild(); hostSendAll(['x', x, y, z], c);
        }
        return;
      }
      // [world] shared-world values (veins, shards, gas pockets): lower-only, like rocks
      case 'wv': {
        if (raw || !take(c.b.rock)) return;
        const key = m[1], f = m[2];
        if (typeof key !== 'string' || !WS_KEY.test(key) || typeof f !== 'number' || !(f >= 0 && f <= 1)) return;
        if (key.startsWith('wc:')) return; // containers only change through a claim
        if (g.world?.netApply(key, f)) hostSendAll(['wv', key, f], c);
        return;
      }
      // [world] salvage claim: the host decides who gets a container
      case 'wc': {
        if (raw || !take(c.b.misc)) return;
        const key = m[1];
        if (typeof key !== 'string' || !WS_KEY.test(key)) return;
        const ok = !!g.world?.netClaim(key);
        safeSend(c.conn, ['wg', key, ok ? 1 : 0]);
        if (ok) hostSendAll(['wv', key, 0], c);
        return;
      }
      case 'c': {
        if (raw || !take(c.b.chat)) return;
        const text = clean(m[1], 140); if (!text) return;
        const r = remotes.get(c.pid);
        chatLine(c.name, r?.color, text);
        hostSendAll(['c', c.pid, text], c);
        return;
      }
      case 'ap': {
        if (raw || !take(c.b.misc)) return;
        const app = cleanAppearance(m[1]);
        setAppearance(c.pid, app); hostSendAll(['ap', c.pid, app], c);
        return;
      }
      case 'f': { // [combat] weapon fire, relayed to everyone else
        if (raw || !take(c.b.fire)) return;
        const f = parseFire(m, 1); if (!f) return;
        const r = remotes.get(c.pid);
        if (r?.has && r.disp.distanceTo(f.p) > 400) return; // shots must start near the shooter
        g.onFire?.(f.w, f.p, f.d);
        hostSendAll(['f', c.pid, f.w, ...wire(f.p), ...wireDir(f.d)], c);
        return;
      }
      case 'p': if (!raw && take(c.b.misc)) safeSend(c.conn, ['P', m[1]]); return;
      case 'P': if (!raw && typeof m[1] === 'number') { c.rtt = Math.max(0, Math.min(9999, now() - m[1])); } return;
      case 'bye': if (!raw) dropClient(c, 'left'); return;
    }
  }
  function dropClient(c, why) {
    if (!clients.has(c.conn.peer)) return;
    clients.delete(c.conn.peer);
    try { c.dc?.close(); c.conn.close(); } catch {}
    if (!c.ready) return;
    removeRemote(c.pid, why === 'timeout' ? `${c.name} lost connection` : `${c.name} left`);
    hostSendAll(['leave', c.pid, why === 'timeout' ? 1 : 0]);
  }

  // ---------- joining ----------
  let joinBuf = null;
  function join() {
    if (role !== 'solo') return;
    const code = cleanCode(codeIn?.value);
    if (code.length !== 4) { setStatus('Enter the 4-character room code.', 'bad'); codeIn?.focus(); return; }
    if (!window.RTCPeerConnection) { setStatus(errorText({ type: 'browser-incompatible' }), 'bad'); return; }
    role = 'connecting'; myName = getName(); setLobbyBusy(true); room = code;
    setStatus('Connecting to the matchmaking server…');
    const p = peer = newPeer();
    if (!p) return;
    const fail = msg => { if (peer === p) abort(msg); };
    pending = { timer: setTimeout(() => fail(peer?.open ? `No answer from room ${code}. The host may have left, or a firewall blocks peer-to-peer connections.` : errorText({ type: 'network' })), 15000) };
    p.on('open', () => {
      if (peer !== p) return;
      setStatus(`Looking for room ${code}…`);
      const conn = p.connect(NET.prefix + code.toLowerCase(), { reliable: true, serialization: 'json', metadata: { v: PROTO } });
      hostConn = conn;
      conn.on('open', () => {
        if (hostConn !== conn) return;
        setStatus(`Joining room ${code}…`);
        hostDc = stateChannel(conn, d => onHostMsg(d, true));
        joinBuf = { blocks: [], depleted: [], dmg: [], ws: [] };
        hostSeen = now();
        safeSend(conn, ['hi', PROTO, myName, cleanAppearance(g.getAppearance?.())]);
      });
      conn.on('data', d => onHostMsg(d, false));
      conn.on('close', () => { if (hostConn === conn) lostHost(role === 'guest' ? 'The connection to the host closed.' : `Could not join room ${code}.`); });
      conn.on('error', () => {});
      // A closed host tab shows up as an ICE disconnect within seconds, well before the ping timeout.
      conn.on('iceStateChanged', st => {
        if (!['disconnected', 'failed', 'closed'].includes(st)) return;
        setTimeout(() => { if (hostConn === conn && role === 'guest' && now() - hostSeen > 1500) lostHost('The host left the game.'); }, st === 'disconnected' ? 1500 : 0);
      });
    });
    p.on('error', e => {
      if (peer !== p) return;
      if (role === 'connecting') fail(errorText(e, code));
      else if (role === 'guest' && e.type === 'peer-unavailable') lostHost('The host left the game.');
    });
    p.on('disconnected', () => {}); // the broker is only needed to connect; the game keeps running
  }
  const hostBuckets = { state: bucket(9 * 45, 400), rest: bucket(400, 800) };
  function onHostMsg(m, raw) {
    if ((role !== 'guest' && role !== 'connecting') || !Array.isArray(m) || typeof m[0] !== 'string') return;
    hostSeen = now();
    const t = m[0];
    if (!take(t === 's' ? hostBuckets.state : hostBuckets.rest)) return;
    if (raw && t !== 's') return;
    if (role === 'connecting') {
      if (!joinBuf) return;
      switch (t) {
        case 'full': return lostHost(`Room ${room} is full (${NET.maxPlayers} players).`);
        case 'err': return lostHost('Your game version differs from the host\'s. Both of you reload the page and try again.');
        case 'welcome':
          if (!isInt(m[1], 1e6) || !isInt(m[2], 7)) return;
          myPid = m[1]; myColor = m[2]; joinBuf.hostName = clean(m[3], 16) || 'Host';
          joinBuf.at = Array.isArray(m[4]) && m[4].length === 3 && m[4].every(Number.isFinite) ? m[4].map(x => Math.max(-1e6, Math.min(1e6, x))) : null;
          joinBuf.ok = true; return;
        case 'join': joinBuf.joins = joinBuf.joins || []; if (joinBuf.joins.length < 16) joinBuf.joins.push(m); return;
        case 'wb': if (Array.isArray(m[1])) for (const b of m[1]) if (joinBuf.blocks.length < 30000 && Array.isArray(b) && isInt(b[0], 4096) && isInt(b[1], 4096) && isInt(b[2], 4096) && (BLOCK_IDS.has(b[3]) || b[3] === 'core')) joinBuf.blocks.push([b[0], b[1], b[2], b[3]]); return;
        case 'wd': if (Array.isArray(m[1])) for (const id of m[1]) if (joinBuf.depleted.length < 200000 && typeof id === 'string' && ROCK_ID.test(id)) joinBuf.depleted.push(id); return;
        case 'wm': if (Array.isArray(m[1])) for (const e of m[1]) if (joinBuf.dmg.length < 20000 && Array.isArray(e) && typeof e[0] === 'string' && ROCK_ID.test(e[0]) && e[1] > 0 && e[1] < 1) joinBuf.dmg.push([e[0], e[1]]); return;
        case 'ww': if (Array.isArray(m[1])) for (const e of m[1]) if (joinBuf.ws.length < 20000 && Array.isArray(e) && typeof e[0] === 'string' && WS_KEY.test(e[0]) && typeof e[1] === 'number' && e[1] >= 0 && e[1] < 1) joinBuf.ws.push([e[0], e[1]]); return; // [world]
        case 'wend': if (joinBuf.ok) enterRoom(); return;
      }
      return;
    }
    switch (t) {
      case 's': { const pid = m[1]; if (!isInt(pid, 1e6) || pid === myPid) return; const e = parseState(m, 2); if (e) onState(pid, e); return; }
      case 'join': return onJoinMsg(m);
      case 'leave': if (isInt(m[1], 1e6)) { const r = remotes.get(m[1]); if (r) removeRemote(m[1], m[2] ? `${r.name} lost connection` : `${r.name} left`); } return;
      case 'm': if (typeof m[1] === 'string' && ROCK_ID.test(m[1]) && typeof m[2] === 'number' && m[2] >= 0 && m[2] <= 1) applyRock(m[1], m[2]); return;
      case 'b': if (isInt(m[1], 4096) && isInt(m[2], 4096) && isInt(m[3], 4096) && (BLOCK_IDS.has(m[4]) || m[4] === 'core')) { g.build.set(m[1], m[2], m[3], m[4]); g.build.rebuild(); } return;
      case 'x': if (isInt(m[1], 4096) && isInt(m[2], 4096) && isInt(m[3], 4096)) { const k = g.build.key(m[1], m[2], m[3]); if (g.build.blocks.has(k)) { g.build.remove(k); g.build.rebuild(); } } return;
      case 'c': { const r = remotes.get(m[1]); const text = clean(m[2], 140); if (r && text) chatLine(r.name, r.color, text); return; }
      case 'wv': if (typeof m[1] === 'string' && WS_KEY.test(m[1]) && typeof m[2] === 'number' && m[2] >= 0 && m[2] <= 1) g.world?.netApply(m[1], m[2]); return; // [world]
      case 'wg': if (typeof m[1] === 'string' && WS_KEY.test(m[1])) g.world?.netClaimResult(m[1], m[2] === 1); return; // [world]
      case 'ap': if (remotes.has(m[1])) setAppearance(m[1], cleanAppearance(m[2])); return;
      case 'f': { if (!isInt(m[1], 1e6) || m[1] === myPid || !remotes.has(m[1])) return; const f = parseFire(m, 2); if (f) g.onFire?.(f.w, f.p, f.d); return; } // [combat]
      case 'p': safeSend(hostConn, ['P', m[1]]); return;
      case 'P': if (typeof m[1] === 'number') { rtt = Math.max(0, Math.min(9999, now() - m[1])); renderPlayers(); } return;
      case 'bye': return lostHost('The host left the game.');
    }
  }
  function onJoinMsg(m, quietDefault) {
    const [, pid, name, ci, app, existing] = m;
    if (!isInt(pid, 1e6) || pid === myPid || !isInt(ci, 7)) return;
    addRemote(pid, clean(name, 16) || 'Pilot', ci, cleanAppearance(app), quietDefault || !!existing);
  }
  function enterRoom() {
    clearTimeout(pending?.timer); pending = null;
    const jb = joinBuf; joinBuf = null;
    role = 'guest';
    // Keep this player's own solo world aside: saves keep writing it, never the host's world.
    soloWorld = { blocks: g.build.serialize(), depleted: [...g.depleted] };
    dmg.clear();
    g.loadWorld({ blocks: jb.blocks, depleted: jb.depleted });
    g.world?.netEnterShared(jb.ws); // [world]
    for (const [id, f] of jb.dmg) dmg.set(id, f);
    applyPendingRocks(true);
    if (jb.at) { g.ship.pos.set(jb.at[0] + 40, jb.at[1] + 12, jb.at[2] + 40); g.ship.vel.set(0, 0, 0); }
    for (const j of jb.joins || []) onJoinMsg(j, true);
    setLobbyBusy(false); setStatus('');
    startPings();
    launchGame();
    showPanel(true); renderPlayers();
    banner(`Joined ${jb.hostName}'s room ${room}. Press Enter to chat.`);
    chatLine(null, '', `You joined room ${room}. Credits, cargo and upgrades stay yours; the outpost and asteroids are shared.`);
  }
  function lostHost(msg) {
    if (role === 'connecting') { abort(msg); return; }
    if (role !== 'guest') return;
    teardown();
    if (soloWorld) { const w = soloWorld; soloWorld = null; g.loadWorld(w); }
    g.world?.netLeaveShared(); // [world]
    g.mouse.lmb = false;
    banner(msg + ' You are back in your own world, playing solo.');
    chatLine(null, '', msg);
    g.toast(msg, 'warn');
  }

  // ---------- shared plumbing ----------
  function safeSend(conn, msg) { try { if (conn?.open) conn.send(msg); } catch {} }
  function rawSend(dc, conn, s, msg) {
    if (dc && dc.readyState === 'open') { if (dc.bufferedAmount < 65536) try { dc.send(s); } catch {} }
    else safeSend(conn, msg); // no state channel: fall back to the reliable one
  }
  // An extra negotiated data channel without ordering or retransmits, so a lost packet never
  // stalls newer ship states. Both sides create it with the same id once the connection is open.
  function stateChannel(conn, onMsg) {
    try {
      const dc = conn.peerConnection.createDataChannel('sf-state', { negotiated: true, id: STATE_CH, ordered: false, maxRetransmits: 0 });
      dc.onmessage = e => {
        if (typeof e.data !== 'string' || e.data.length > 1024) return;
        let m; try { m = JSON.parse(e.data); } catch { return; }
        onMsg(m);
      };
      return dc;
    } catch { return null; }
  }
  function startPings() {
    clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      const t = now();
      if (role === 'host') {
        for (const c of [...clients.values()]) {
          if (t - c.seen > 25000) dropClient(c, 'timeout');
          else safeSend(c.conn, ['p', r2(t)]);
        }
        renderPlayers();
      } else if (role === 'guest') {
        if (t - hostSeen > 20000) lostHost('Lost the connection to the host.');
        else safeSend(hostConn, ['p', r2(t)]);
      }
    }, 2000);
  }
  function teardown() {
    clearInterval(pingTimer);
    for (const pid of [...remotes.keys()]) removeRemote(pid, null);
    clients.clear();
    const p = peer; peer = null; hostConn = hostDc = null;
    if (p) setTimeout(() => { try { p.destroy(); } catch {} }, 150); // let a final 'bye' flush
    role = 'solo'; room = ''; dmg.clear(); dirtyRocks.clear();
    showPanel(false); closeChat();
  }
  function leave() {
    if (role === 'host') { hostSendAll(['bye']); teardown(); g.toast('Room closed. You are playing solo.', 'warn'); }
    else if (role === 'guest') { safeSend(hostConn, ['bye']); lostHost('You left the room.'); }
  }
  // Closing the tab: say bye, then close the peer connections at once so the other side's 'close'
  // fires now instead of after the ping timeout (a bye sent during unload rarely flushes).
  addEventListener('pagehide', e => {
    if (role === 'host') hostSendAll(['bye']); else if (role === 'guest') safeSend(hostConn, ['bye']);
    if (!e.persisted && peer) { try { peer.destroy(); } catch {} }
  });

  // ---------- remote ships ----------
  function addRemote(pid, name, ci, app, quiet) {
    if (remotes.has(pid)) removeRemote(pid, null);
    const color = COLORS[ci % COLORS.length];
    const mesh = makeRemoteShipMesh(app);
    mesh.group.visible = false;
    g.scene.add(mesh.group);
    const beam = makeBeam(); g.scene.add(beam);
    const el = document.createElement('div');
    el.className = 'marker friend'; el.hidden = true;
    el.style.setProperty('--pc', color);
    el.innerHTML = '<div class="dot"></div><b></b><span></span>';
    el.querySelector('b').textContent = name;
    $('markers').appendChild(el);
    remotes.set(pid, { pid, name, ci, color, app, mesh, beam, el, buf: [], off: null, lastT: -Infinity,
      disp: new THREE.Vector3(), dq: new THREE.Quaternion(), dv: new THREE.Vector3(), h: new THREE.Vector3(), thr: 0, f: 4, has: false, dist: '' });
    renderPlayers();
    if (!quiet) { g.toast(`${name} joined the room`, 'gold'); chatLine(null, '', `${name} joined.`); }
  }
  function removeRemote(pid, msg) {
    const r = remotes.get(pid); if (!r) return;
    remotes.delete(pid);
    g.scene.remove(r.mesh.group, r.beam); freeShip(r.mesh);
    r.el.remove();
    renderPlayers();
    if (msg) { g.toast(msg, 'warn'); chatLine(null, '', msg + '.'); }
  }
  function setAppearance(pid, app) {
    const r = remotes.get(pid); if (!r || JSON.stringify(app) === JSON.stringify(r.app)) return;
    const old = r.mesh;
    r.app = app; r.mesh = makeRemoteShipMesh(app);
    r.mesh.group.visible = old.group.visible;
    r.mesh.group.position.copy(old.group.position); r.mesh.group.quaternion.copy(old.group.quaternion);
    g.scene.remove(old.group); freeShip(old); g.scene.add(r.mesh.group);
  }
  function onState(pid, e) {
    const r = remotes.get(pid); if (!r) return;
    const d = now() - e.t;
    // Clock offset: the smallest observed delay wins; drift upward slowly to follow route changes.
    if (r.off === null || d < r.off) r.off = d; else r.off += (d - r.off) * 0.002;
    if (e.t <= r.lastT - 1000) return;
    const buf = r.buf;
    let i = buf.length;
    while (i > 0 && buf[i - 1].t > e.t) i--;
    if (i > 0 && buf[i - 1].t === e.t) return;
    buf.splice(i, 0, e);
    if (e.t > r.lastT) r.lastT = e.t;
    if (buf.length > 60) buf.shift();
  }
  // Writes the interpolated or briefly extrapolated state into r. Positions use a cubic Hermite
  // spline whose tangents come from neighbouring samples (non-uniform Catmull-Rom), so the curve
  // stays consistent with the timestamps even when the sender runs slowly.
  const _ma = new THREE.Vector3(), _mb = new THREE.Vector3();
  const slope = (out, p, q) => out.subVectors(q.p, p.p).divideScalar(Math.max(1, q.t - p.t) / 1000);
  function sample(r, rt) {
    const buf = r.buf;
    while (buf.length > 3 && buf[2].t < rt - 300) buf.shift();
    let i = buf.length - 1;
    while (i > 0 && buf[i].t > rt) i--;
    const a = buf[i], b = buf[i + 1], p0 = buf[i - 1], p3 = buf[i + 2];
    r.f = (b && rt - a.t > (b.t - a.t) / 2 ? b : a).f; r.thr = a.thr;
    if (b && rt >= a.t) {
      const T = (b.t - a.t) / 1000, s = (rt - a.t) / (b.t - a.t), s2 = s * s, s3 = s2 * s;
      slope(_ma, p0 && a.t - p0.t < 1000 ? p0 : a, b);
      slope(_mb, a, p3 && p3.t - b.t < 1000 ? p3 : b);
      r.tp.copy(a.p).multiplyScalar(2 * s3 - 3 * s2 + 1).addScaledVector(_ma, (s3 - 2 * s2 + s) * T)
        .addScaledVector(b.p, -2 * s3 + 3 * s2).addScaledVector(_mb, (s3 - s2) * T);
      r.tq.slerpQuaternions(a.q, b.q, s);
      r.tv.lerpVectors(_ma, _mb, s);
      r.h.lerpVectors(a.h, b.h, s);
      r.thr = a.thr + (b.thr - a.thr) * s;
    } else if (!b) {
      // Dead reckoning: the recent measured velocity, or the sent one with a single sample.
      if (p0 && a.t - p0.t < 1000) slope(r.tv, p0, a); else r.tv.copy(a.v);
      const k = Math.max(0, Math.min(rt - a.t, NET.extrapolate)) / 1000;
      r.tp.copy(a.p).addScaledVector(r.tv, k); r.tq.copy(a.q); r.h.copy(a.h);
      if (rt - a.t > NET.extrapolate) r.tv.set(0, 0, 0);
    } else { r.tp.copy(a.p); r.tq.copy(a.q); r.tv.set(0, 0, 0); r.h.copy(a.h); }
  }
  let lastUpd = 0;
  function updateRemotes() {
    const t = now(), cam = g.camera, W = innerWidth, H = innerHeight;
    const dt = Math.min(0.25, (t - (lastUpd || t)) / 1000); lastUpd = t; // real time: the game's dt is capped
    const camUp = _b.set(0, 1, 0).applyQuaternion(cam.quaternion);
    const showHud = g.mode !== 'menu';
    for (const r of remotes.values()) {
      if (!r.buf.length) continue;
      r.tp ||= new THREE.Vector3(); r.tq ||= new THREE.Quaternion(); r.tv ||= new THREE.Vector3();
      r.at = t; sample(r, t - r.off - NET.delay);
      // Error smoothing with velocity feed-forward: no lag at steady speed, corrections blend in.
      if (!r.has || r.disp.distanceToSquared(r.tp) > 300 * 300) { r.disp.copy(r.tp); r.dq.copy(r.tq); r.has = true; }
      else {
        r.disp.addScaledVector(r.tv, dt).lerp(r.tp, 1 - Math.exp(-14 * dt));
        r.dq.slerp(r.tq, 1 - Math.exp(-22 * dt));
      }
      const grp = r.mesh.group, hidden = !!(r.f & 4);
      grp.visible = !hidden;
      grp.position.copy(r.disp); grp.quaternion.copy(r.dq);
      grp.updateMatrixWorld();
      r.mesh.flames?.forEach(f => f.scale.set(1, 1, 0.2 + r.thr * 1.6 + Math.random() * 0.15));
      const camD = cam.position.distanceTo(r.disp);
      // laser beam
      const firing = !hidden && (r.f & 1);
      r.beam.visible = !!firing;
      if (firing) {
        const o = _a.copy(r.mesh.laserOrigin || grp.position); if (r.mesh.laserOrigin) grp.localToWorld(o);
        const d = _d.copy(r.h).sub(o), len = Math.min(d.length(), 3000);
        r.beam.position.copy(o);
        if (len > 0.01) r.beam.quaternion.setFromUnitVectors(UP, d.divideScalar(len || 1));
        const w = 1 + Math.sin(t * 0.06) * 0.25;
        r.beam.scale.set(w, Math.max(0.01, len), w);
        if (g.particles && camD < 1500) for (let i = 0; i < 2; i++)
          g.particles.emit(r.h, _a.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(60), _c.set(r.color).multiplyScalar(3), 1.4, 0.35, 3);
      }
      if (g.particles && !hidden && r.thr > 0.3 && camD < 700 && r.mesh.nozzles) {
        const fwd = _q.copy(r.dq);
        for (const n of r.mesh.nozzles) {
          const p = n.getWorldPosition(_d);
          g.particles.emit(p, _a.set(0, 0, 1).applyQuaternion(fwd).multiplyScalar(40 + r.thr * 40).add(r.tv), _c.setRGB(0.12, 0.3, 0.6), 0.7 + r.thr * 0.5, 0.3, 1.5);
        }
      }
      // name tag and HUD marker
      r.el.hidden = hidden || !showHud;
      if (r.el.hidden) continue;
      const v = _a.copy(r.disp).addScaledVector(camUp, 9).project(cam);
      let x = v.x, y = v.y;
      const behind = v.z > 1;
      if (behind) { x = -x; y = -y; }
      const yl = y > 0 ? 0.62 : 0.8;
      const off = behind || Math.abs(x) > 0.9 || Math.abs(y) > yl;
      if (off) { const k = Math.max(Math.abs(x) / 0.9, Math.abs(y) / yl, 0.0001); x /= k; y /= k; }
      r.el.style.left = ((x * 0.5 + 0.5) * W) + 'px';
      r.el.style.top = ((-y * 0.5 + 0.5) * H) + 'px';
      r.el.classList.toggle('off', off);
      const dd = r.disp.distanceTo(g.ship.pos);
      const ds = (r.f & 2 ? 'docked · ' : '') + (dd > 1000 ? (dd / 1000).toFixed(1) + ' km' : Math.round(dd) + ' m');
      if (ds !== r.dist) { r.dist = ds; r.el.querySelector('span').textContent = ds; }
    }
  }

  // ---------- shared world: rocks ----------
  function findRock(id) {
    const f = g.field; if (!f) return null;
    const ch = f.chunks.get(id.slice(0, id.indexOf(':')));
    return ch ? ch.items.find(it => it.id === id) || null : null;
  }
  function setRockHp(it, frac) {
    const hp = frac * it.maxHp;
    if (it.dead || hp >= it.hp) return;
    it.hp = hp;
    it.taken = Math.max(it.taken, Math.min(it.units, Math.floor((it.maxHp - hp) / (it.maxHp / it.units))));
    if (hp <= 0) { it.hp = 0; it.dead = true; }
    g.field.setMatrix(it);
  }
  // Applies a rock's hp fraction (only ever lowers it). Returns true when something changed.
  function applyRock(id, f) {
    if (f <= 0) {
      if (g.depleted.has(id)) return false;
      g.depleted.add(id); dmg.delete(id);
    } else {
      const old = dmg.get(id);
      if (g.depleted.has(id) || (old !== undefined && old <= f)) return false;
      dmg.delete(id); dmg.set(id, f);
      if (dmg.size > 4000) dmg.delete(dmg.keys().next().value);
    }
    const it = findRock(id); if (it) setRockHp(it, f);
    return true;
  }
  function applyPendingRocks(force) {
    const f = g.field; if (!f) return;
    if (!force && f === lastField && f.chunks.size === lastChunk.n && f.last === lastChunk.k) return;
    lastField = f; lastChunk = { n: f.chunks.size, k: f.last };
    for (const [id, fr] of dmg) { const it = findRock(id); if (it) setRockHp(it, fr); }
  }
  function flushRocks() {
    for (const [id, it] of dirtyRocks) {
      const f = it.dead ? 0 : Math.ceil(it.hp / it.maxHp * 1000) / 1000;
      if (role === 'host') { if (f > 0) { dmg.delete(id); dmg.set(id, f); } else dmg.delete(id); hostSendAll(['m', id, f]); }
      else safeSend(hostConn, ['m', id, f]);
    }
    dirtyRocks.clear();
  }

  // ---------- chat ----------
  const form = $('chatForm'), input = $('chatInput');
  function openChat() {
    if (role !== 'host' && role !== 'guest') return;
    g.keys.clear(); g.mouse.lmb = false;
    form.hidden = false; $('chatLog').classList.add('open');
    input.value = ''; input.focus();
  }
  function closeChat() { form.hidden = true; $('chatLog').classList.remove('open'); input.blur(); }
  const chatBucket = bucket(1.5, 4);
  function sendChat(text) {
    text = clean(text, 140); if (!text) return;
    if (!take(chatBucket)) { chatLine(null, '', 'Slow down a little.'); return; }
    chatLine(myName, role === 'host' ? COLORS[0] : COLORS[myColor], text);
    if (role === 'host') hostSendAll(['c', 0, text]); else safeSend(hostConn, ['c', text]);
  }
  for (const ev of ['keydown', 'keyup', 'keypress']) input.addEventListener(ev, e => e.stopPropagation());
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); closeChat(); }
    else if (e.key === 'Enter') { e.preventDefault(); sendChat(input.value); closeChat(); }
  });
  input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) closeChat(); }, 0));
  form.addEventListener('submit', e => e.preventDefault());
  addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.repeat || !form.hidden || (role !== 'host' && role !== 'guest')) return;
    if (g.mode === 'menu' || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    e.preventDefault(); openChat();
  });
  const blurAfter = fn => e => { e.currentTarget.blur(); fn(); };
  // [combat] friendly fire: off by default, remembered per browser
  const setFF = v => { combat.friendlyFire = v; $('netFF').textContent = `Friendly fire: ${v ? 'on' : 'off'}`; $('netFF').classList.toggle('ghost', !v); try { localStorage.setItem(FF_KEY, v ? '1' : '0'); } catch {} };
  try { setFF(localStorage.getItem(FF_KEY) === '1'); } catch { setFF(false); }
  $('netFF').addEventListener('click', blurAfter(() => { setFF(!combat.friendlyFire); g.toast(`Friendly fire ${combat.friendlyFire ? 'on: friends\' shots can hit you' : 'off'}`); }));
  $('netChat').addEventListener('click', blurAfter(openChat));
  $('netLeave').addEventListener('click', blurAfter(leave));
  $('netInvite').addEventListener('click', e => {
    e.currentTarget.blur();
    const link = location.origin + location.pathname + location.search + '#join-' + room;
    const showLink = () => { const l = $('netLink'); l.hidden = false; l.value = link; l.focus(); l.select(); };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(link).then(() => g.toast('Invite link copied. Send it to your friends.', 'gold'), showLink);
    else showLink();
  });
  $('netLink').addEventListener('keydown', e => e.stopPropagation());
  $('netLink').addEventListener('blur', () => { $('netLink').hidden = true; });

  // ---------- per frame ----------
  function update(dt) {
    if (role !== 'host' && role !== 'guest') return;
    const mode = g.mode;
    sendAcc += dt;
    if (sendAcc >= 1 / NET.sendHz) {
      sendAcc = Math.min(sendAcc - 1 / NET.sendHz, 0.1);
      const s = g.ship, L = g.laser, firing = L.visible;
      let hx = 0, hy = 0, hz = 0;
      if (firing) { _a.set(0, 1, 0).applyQuaternion(L.quaternion).multiplyScalar(L.scale.y).add(L.position); hx = r2(_a.x); hy = r2(_a.y); hz = r2(_a.z); }
      const flags = (firing ? 1 : 0) | (mode === 'docked' ? 2 : 0) | (g.wrecked || mode === 'menu' ? 4 : 0);
      const st = [Math.round(now()), r2(s.pos.x), r2(s.pos.y), r2(s.pos.z), r4(s.quat.x), r4(s.quat.y), r4(s.quat.z), r4(s.quat.w),
        r2(s.vel.x), r2(s.vel.y), r2(s.vel.z), r2(s.throttle), flags, hx, hy, hz];
      if (role === 'host') hostStateAll(['s', 0, ...st]);
      else rawSend(hostDc, hostConn, JSON.stringify(['s', ...st]), ['s', ...st]);
    }
    rockAcc += dt;
    if (rockAcc >= 0.1) { rockAcc = 0; if (dirtyRocks.size) flushRocks(); }
    apAcc += dt;
    if (apAcc >= 0.5) {
      apAcc = 0;
      const app = cleanAppearance(g.getAppearance?.()), s = JSON.stringify(app);
      if (s !== lastAp) { lastAp = s; if (role === 'host') hostSendAll(['ap', 0, app]); else safeSend(hostConn, ['ap', app]); }
    }
    applyPendingRocks(false);
    updateRemotes();
  }

  return {
    update,
    // main.js hooks
    mined(it) { if (role === 'host' || role === 'guest') dirtyRocks.set(it.id, it); },
    // [combat] a shot fired by the local player (see parseFire for the format)
    fired(w, p, d) {
      if (role === 'host') hostSendAll(['f', 0, w, ...wire(p), ...wireDir(d)]);
      else if (role === 'guest') safeSend(hostConn, ['f', w, ...wire(p), ...wireDir(d)]);
    },
    placed(x, y, z, id) {
      if (role === 'host') hostSendAll(['b', x, y, z, id]);
      else if (role === 'guest') safeSend(hostConn, ['b', x, y, z, id]);
    },
    removed(b) {
      if (!b) return;
      if (role === 'host') hostSendAll(['x', b.x, b.y, b.z]);
      else if (role === 'guest') safeSend(hostConn, ['x', b.x, b.y, b.z]);
    },
    // [world] shared-world values and salvage claims
    worldValue(key, f) {
      if (role === 'host') hostSendAll(['wv', key, f]);
      else if (role === 'guest') safeSend(hostConn, ['wv', key, f]);
    },
    worldClaim(key) { if (role === 'guest') safeSend(hostConn, ['wc', key]); },
    get soloWorld() { return soloWorld; },
    // for the UI and tests
    get role() { return role; }, get room() { return room; }, get pid() { return myPid; },
    config: NET, remotes, clients, dmg, host, join, leave, sendChat,
    world: () => ({ blocks: g.build.serialize(), depleted: [...g.depleted] }),
  };
}
