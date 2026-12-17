// ShipRuntime (see parts/api.js): a flying, damageable modular ship built from a blueprint.
import * as THREE from 'three';
import { CELL, ROT } from '../parts/api.js';
import { RM, rot } from './grid.js';
import { DAMAGE } from '../combat/defs.js';
import { weaponObject } from '../parts/weapons.js';
import { PAINTS } from './mesh.js';
import { layout, reachable, mountsOf } from './layout.js';
import { ShipMesh, partGeo, isCached, makeFlames, itemsGroup } from './mesh.js';
import { addTicker } from './jobs.js';

// Reference values from the starter ship: it flies at accel 70, top speed 95, turn 1.0.
// ratio is its RCS torque (kN*m) over its moment of inertia.
export const REF = { ratio: 0.528, radius: 10.7 };
// Part hp is in catalog units; game hull points (and incoming damage) are part hp / HP_UNIT.
export const HP_UNIT = 12;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Stats of a laid-out ship from its live parts. */
export function computeStats(L, alive, mounts, com) {
  let mass = 0, hull = 0, hullMax = 0, cargo = 0, shield = 0, turnStat = 0, powerGen = 0, powerUse = 0, sensor = 0, armor = 0, n = 0;
  const counts = {};
  const cx = com ? com.x : 0, cy = com ? com.y : 0, cz = com ? com.z : 0;
  let inertia = 0, radius = 0;
  for (const it of L.items) {
    const def = it.def;
    hullMax += def.hp;
    if (alive && !alive[it.i]) continue;
    const s = def.stats || {};
    n++; counts[def.id] = (counts[def.id] || 0) + 1;
    mass += def.mass; hull += alive && alive.hp ? alive.hp[it.i] : def.hp;
    cargo += s.cargo || 0; shield += s.shield || 0; turnStat += s.turn || 0; sensor += s.sensor || 0; armor += s.armor || 0;
    if (s.power > 0) powerGen += s.power; else if (s.power < 0) powerUse -= s.power;
    const dx = it.ctr[0] * CELL - cx, dy = it.ctr[1] * CELL - cy, dz = it.ctr[2] * CELL - cz, r2 = dx * dx + dy * dy + dz * dz;
    inertia += def.mass * (r2 + 0.4 * CELL * CELL);
    radius = Math.max(radius, Math.sqrt(r2) + 0.5 * CELL * Math.hypot(...it.rs));
  }
  mass = Math.max(mass, 0.1);
  let thrust = 0, side = 0;
  const lasers = [];
  for (const m of mounts) {
    if ((alive && !alive[m.item]) || m.blocked) continue;
    const def = L.items[m.item].def, s = def.stats || {};
    if (m.kind === 'thruster') {
      const per = (s.thrust || 0) / Math.max(1, def.mounts.filter(x => x.kind === 'thruster').length);
      const back = Math.max(0, m.dir[2]);
      thrust += per * back; side += per * (1 - back);
    } else if (m.kind === 'weapon' && m.data.weapon === 'mining') lasers.push(s.mining || 22);
  }
  lasers.sort((a, b) => b - a);
  const nl = Math.min(lasers.length, 4);
  const accel = thrust > 0 ? clamp(thrust / mass, 12, 160) : 0;
  // RCS torque: a base from the command module's own thrusters, fins and RCS blocks, and a share of the drives
  const torque = 60 + turnStat + 0.04 * thrust + 0.15 * side;
  const turn = clamp(Math.pow(torque / Math.max(inertia, 1) / REF.ratio, 0.35), 0.12, 1.8);
  const size = Math.max(radius, 3) / REF.radius;
  return {
    mass: Math.round(mass * 10) / 10, accel, maxSpeed: accel ? clamp(95 * Math.sqrt(accel / 70), 35, 160) : 0, turn,
    thrust, torque, cargo: 20 + cargo, hull: hull / HP_UNIT, hullMax: hullMax / HP_UNIT, shieldMax: 20 + shield, shieldRegen: 5 + 0.25 * shield,
    laserDps: nl ? lasers[0] + 0.5 * lasers.slice(1, nl).reduce((a, b) => a + b, 0) : 0, laserRange: nl ? 360 + 25 * (nl - 1) : 0,
    powerGen, powerUse, sensor, armor, parts: n, blocks: n, counts, inertia,
    radius, size, camScale: clamp(size, 0.7, 14), collideR: 6 * clamp(size, 0.7, 2), hitR: Math.max(6.5, radius * 0.9),
  };
}

const EVENTS = ['damaged', 'partDestroyed', 'detached', 'destroyed', 'rebuilt'];
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _m = new THREE.Matrix4(), _ray = new THREE.Ray(), _box = new THREE.Box3();
const debrisList = [];

/**
 * Builds a ShipRuntime from a laid-out, valid design (see shipdesign.createShipRuntime for the public entry).
 * opts: { group, light, lod, sliced, velocity (Vector3 ref for debris), onReady }
 */
export function runtimeFromLayout(L, opts = {}) {
  const group = opts.group || new THREE.Group();
  const listeners = Object.fromEntries(EVENTS.map(e => [e, new Set()]));
  const emit = (e, ...a) => { for (const fn of listeners[e]) { try { fn(...a); } catch (err) { console.warn(err); } } };
  const raw = mountsOf(L);
  // centre of mass, ship-local origin
  const com = new THREE.Vector3(); let mtot = 0;
  for (const it of L.items) { com.x += it.ctr[0] * CELL * it.def.mass; com.y += it.ctr[1] * CELL * it.def.mass; com.z += it.ctr[2] * CELL * it.def.mass; mtot += it.def.mass; }
  com.divideScalar(Math.max(mtot, 1e-6));
  const alive = L.items.map(() => true);
  alive.hp = L.items.map(it => it.def.hp);
  const parts = L.items.map(it => ({
    index: it.i, def: it.def, cell: [...it.anchor], rot: it.r, paint: it.paint,
    hp: it.def.hp, maxHp: it.def.hp, alive: true,
    center: new THREE.Vector3(it.ctr[0] * CELL, it.ctr[1] * CELL, it.ctr[2] * CELL).sub(com),
    half: new THREE.Vector3(it.rs[0], it.rs[1], it.rs[2]).multiplyScalar(CELL / 2),
  }));
  const mounts = raw.map((m, i) => ({
    index: i, part: parts[m.item], kind: m.kind, blocked: m.blocked,
    data: m.data.up ? { ...m.data, up: rot(m.data.up, L.items[m.item].r) } : m.data,
    pos: new THREE.Vector3(...m.pos).sub(com), dir: new THREE.Vector3(...m.dir),
  }));
  // Turret heads are separate objects (the ship mesh is built without them) that the weapon system aims:
  // a pivot in the part's frame, with the head at the def's head pivot, kept on mount.head.
  const heads = [];
  for (const m of mounts) {
    const def = m.part.def;
    if (m.kind !== 'weapon' || !m.data.turret || !def.head) continue;
    const w = weaponObject(def.id, PAINTS[m.part.paint]?.body || PAINTS[0].body);
    if (!w || !w.head) continue;
    const frame = new THREE.Object3D();
    frame.position.copy(m.part.center); frame.quaternion.copy(ROT[m.part.rot]);
    frame.add(w.head);
    group.add(frame);
    m.head = w.head;
    heads.push({ frame, part: m.part });
  }
  const command = L.commands[0] ?? -1;
  const sm = new ShipMesh(L, alive, com, { live: true, lod: opts.lod !== false, sliced: opts.sliced !== false, lodDistance: opts.lodDistance, cull: opts.cull, onReady: () => emit('rebuilt') });
  group.add(sm.group);

  // flames, nozzles, light, laser origin
  const thr = mounts.filter(m => m.kind === 'thruster' && !m.blocked && m.part.def.stats?.thrust > 0);
  const flameProxy = new THREE.Object3D();
  let flames = null, flameKey = '';
  function updateFlames() {
    const live = thr.filter(m => m.part.alive), k = live.map(m => m.index).join(',');
    if (k === flameKey) return;
    flameKey = k;
    if (flames) { flames.mesh.removeFromParent(); flames.dispose(); }
    flames = makeFlames(live.map(m => ({ pos: m.pos, dir: m.dir, size: m.data.size || 1 })), flameProxy);
    if (flames) group.add(flames.mesh);
  }
  const nozzles = [];
  const step = Math.max(1, thr.length / 6);
  for (let i = 0; i < thr.length && nozzles.length < 6; i += step) {
    const m = thr[Math.floor(i)], o = new THREE.Object3D();
    o.position.copy(m.pos).addScaledVector(m.dir, 0.3); o.userData.mount = m;
    group.add(o); nozzles.push(o);
  }
  const avg = new THREE.Vector3(); thr.forEach(m => avg.add(m.pos)); if (thr.length) avg.divideScalar(thr.length);
  const light = new THREE.PointLight(0x6fd0ff, 0, 25, 2);
  const mining = () => mounts.filter(m => m.kind === 'weapon' && m.data.weapon === 'mining' && !m.blocked && m.part.alive)
    .sort((a, b) => a.pos.z - b.pos.z || (Math.abs(a.pos.x) + Math.abs(a.pos.y)) - (Math.abs(b.pos.x) + Math.abs(b.pos.y)))[0];
  const laserOrigin = new THREE.Vector3();
  const seat = mounts.find(m => m.kind === 'seat' && m.part.index === command);

  const rt = {
    group, parts, mounts, shieldHooks: [], design: L, com, destroyed: false,
    flames: [flameProxy], nozzles, light, laserOrigin, collisionSpheres: [],
    stats: null, radius: 0,
    get ready() { return sm.ready; },
    get drawCalls() { return sm.drawCalls(); },
    on(e, fn) { listeners[e]?.add(fn); return () => listeners[e]?.delete(fn); },
    hit, wear, raycast, repair, dispose, setDamage, damageState,
  };
  function refresh() {
    for (const p of parts) alive.hp[p.index] = p.hp;
    rt.stats = computeStats(L, alive, raw, com);
    const s = rt.stats;
    s.eye = seat ? [seat.pos.x, seat.pos.y, seat.pos.z] : [0, 1.5, -2.5];
    rt.radius = s.radius;
    const ml = mining();
    if (ml) laserOrigin.copy(ml.pos).addScaledVector(ml.dir, 0.2); else laserOrigin.set(0, 0, -s.radius * 0.8);
    s.camScale = Math.max(0.7, Math.min(14, s.size));
    light.distance = 25 * s.camScale;
    light.visible = thr.some(m => m.part.alive);
    for (const h of heads) h.frame.visible = h.part.alive;
    updateFlames();
    spheres();
  }
  if (opts.light && thr.length) { light.position.copy(avg).add(new THREE.Vector3(0, -1, 5)); group.add(light); }

  // A few spheres per chunk, from the boxes of live parts.
  function spheres() {
    const byChunk = new Map();
    for (const p of parts) {
      if (!p.alive) continue;
      const ck = sm.itemChunk[p.index];
      let b = byChunk.get(ck); if (!b) byChunk.set(ck, b = new THREE.Box3());
      b.expandByPoint(_v.copy(p.center).sub(p.half)); b.expandByPoint(_v.copy(p.center).add(p.half));
    }
    const out = [];
    for (const b of byChunk.values()) {
      const size = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
      const ax = size.x >= size.y && size.x >= size.z ? 'x' : size.y >= size.z ? 'y' : 'z';
      const other = [size.x, size.y, size.z].sort((a, b2) => b2 - a)[1] || 1;
      const k = Math.max(1, Math.min(4, Math.round(size[ax] / Math.max(other, CELL))));
      const slab = size.clone(); slab[ax] /= k;
      const r = slab.length() / 2 * 0.82;
      for (let i = 0; i < k; i++) {
        const cc = c.clone(); cc[ax] += (i - (k - 1) / 2) * slab[ax];
        out.push({ c: cc, r });
      }
    }
    rt.collisionSpheres = out;
  }

  // ---------- damage ----------
  // Damage types scale hull damage and armour as in combat/defs.js. Armour is a flat reduction per hit (game
  // units); a hit always does at least a quarter of its damage. Part hp is in HP_UNIT per game hull point.
  const partDamage = (p, amount, type) => {
    const m = DAMAGE[type] || DAMAGE.kinetic, raw = amount * m.hull;
    return Math.max(raw * 0.25, raw - (p.def.stats && p.def.stats.armor || 0) * m.armor) * HP_UNIT;
  };
  function boxDist(p, q) {
    const dx = Math.max(0, Math.abs(q.x - p.center.x) - p.half.x), dy = Math.max(0, Math.abs(q.y - p.center.y) - p.half.y), dz = Math.max(0, Math.abs(q.z - p.center.z) - p.half.z);
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  function nearest(q, skip) {
    let best = null, bd = Infinity;
    for (const p of parts) {
      if (!p.alive || p === skip) continue;
      const d = boxDist(p, q) + p.center.distanceToSquared(q) * 1e-4;
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }
  function hit(point, dmg, hopts = {}) {
    const res = { absorbed: 0, partsDestroyed: [] };
    if (rt.destroyed || !(dmg > 0)) return res;
    let left = dmg;
    for (const h of rt.shieldHooks) {
      const r = h(point, left, hopts);
      left = Number.isFinite(r) ? Math.max(0, Math.min(left, r)) : left;
      if (left <= 0) break;
    }
    res.absorbed = dmg - left;
    if (left <= 0) { emit('damaged', point, dmg, hopts, res); return res; }
    group.updateWorldMatrix(true, false);
    const q = _w.copy(point).applyMatrix4(_m.copy(group.matrixWorld).invert());
    const type = hopts.type || 'kinetic';
    const killed = [];
    const damage = (p, amount) => {
      if (!p.alive) return 0;
      const eff = partDamage(p, amount, type);
      p.hp -= eff;
      if (p.hp <= 0) { const over = amount * -p.hp / eff; p.hp = 0; p.alive = false; alive[p.index] = false; killed.push(p); return over; }
      return 0;
    };
    if (hopts.radius > 0) {
      const R = hopts.radius;
      for (const p of parts) {
        if (!p.alive) continue;
        const d = boxDist(p, q);
        if (d < R) damage(p, left * (1 - 0.7 * d / R));
      }
    } else {
      const p = nearest(q);
      if (p) {
        const over = damage(p, left);
        if (over > 0.5) { const p2 = nearest(q, p); if (p2) damage(p2, over * 0.5); }
      }
    }
    for (const p of killed) { sm.kill(p.index); res.partsDestroyed.push(p); emit('partDestroyed', p, hopts); }
    if (killed.length) {
      if (!parts[command]?.alive) {
        rt.destroyed = true;
        refresh();
        emit('damaged', point, dmg, hopts, res);
        emit('destroyed', hopts);
        return res;
      }
      const reach = reachable(L, command, alive);
      const loose = parts.filter(p => p.alive && !reach.has(p.index));
      if (loose.length) {
        for (const p of loose) { p.alive = false; alive[p.index] = false; sm.kill(p.index); }
        spawnDebris(loose, q);
        emit('detached', loose);
      }
    }
    refresh();
    emit('damaged', point, dmg, hopts, res);
    return res;
  }
  // Even wear on every live part (radiation, heat): amount in game hull points, spread by each part's share
  // of the hull. When the hull is gone, so is the ship.
  function wear(amount, hopts = {}) {
    if (rt.destroyed || !(amount > 0)) return;
    const k = amount / Math.max(1e-6, rt.stats.hullMax), killed = [];
    for (const p of parts) {
      if (!p.alive) continue;
      p.hp -= p.maxHp * k;
      if (p.hp <= 0) { p.hp = 0; p.alive = false; alive[p.index] = false; killed.push(p); }
    }
    for (const p of killed) { sm.kill(p.index); emit('partDestroyed', p, hopts); }
    if (killed.length && !parts[command]?.alive) { rt.destroyed = true; refresh(); emit('destroyed', hopts); return; }
    if (killed.length) {
      const reach = reachable(L, command, alive);
      for (const p of parts) if (p.alive && !reach.has(p.index)) { p.alive = false; alive[p.index] = false; sm.kill(p.index); }
    }
    refresh();
    emit('damaged', null, amount, hopts, { absorbed: 0, partsDestroyed: killed });
  }

  // Broken-off sections tumble away and shrink out of sight. They share the ship materials.
  function spawnDebris(loose, from) {
    const parent = group.parent;
    if (!parent) return;
    const sets = clusters(loose);
    for (const set of sets.slice(0, 4)) {
      const ctr = new THREE.Vector3(); set.forEach(p => ctr.add(p.center)); ctr.divideScalar(set.length);
      const designCtr = ctr.clone().add(com);
      const piece = itemsGroup(L, set.map(p => p.index), designCtr);
      const obj = piece.group;
      group.updateWorldMatrix(true, false);
      obj.position.copy(ctr).applyMatrix4(group.matrixWorld);
      obj.quaternion.copy(group.getWorldQuaternion(new THREE.Quaternion()));
      parent.add(obj);
      const away = ctr.clone().sub(from).normalize().applyQuaternion(obj.quaternion);
      const vel = (opts.velocity ? opts.velocity.clone() : new THREE.Vector3()).addScaledVector(away, 6 + Math.random() * 8).add(new THREE.Vector3().randomDirection().multiplyScalar(3));
      const spin = new THREE.Vector3().randomDirection().multiplyScalar(0.8 + Math.random() * 1.6 / Math.sqrt(set.length));
      const d = { piece, obj, vel, spin, life: 7 + Math.random() * 2, age: 0 };
      debrisList.push(d);
      while (debrisList.length > 24) dropDebris(debrisList[0]);
    }
    addTicker(tickDebris);
  }
  function clusters(list) {
    const ids = new Set(list.map(p => p.index)), seen = new Set(), out = [];
    for (const p of list) {
      if (seen.has(p.index)) continue;
      const set = [], st = [p.index]; seen.add(p.index);
      while (st.length) { const i = st.pop(); set.push(parts[i]); for (const j of L.links[i]) if (ids.has(j) && !seen.has(j)) { seen.add(j); st.push(j); } }
      out.push(set);
    }
    return out.sort((a, b) => b.length - a.length);
  }

  // ---------- picking ----------
  const boxes = parts.map(() => null);
  function partBox(p) {
    if (boxes[p.index]) return boxes[p.index];
    const it = L.items[p.index], b = new THREE.Box3();
    if (isCached(it.id)) {
      const m = RM[it.r];
      b.copy(partGeo(it.def).box).applyMatrix4(new THREE.Matrix4().set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1));
      b.translate(p.center);
      b.expandByScalar(0.05);
    } else b.setFromCenterAndSize(p.center, _v.copy(p.half).multiplyScalar(2));
    return boxes[p.index] = b;
  }
  const chunkBoxes = new Map();
  for (const p of parts) {
    const ck = sm.itemChunk[p.index];
    let c = chunkBoxes.get(ck); if (!c) chunkBoxes.set(ck, c = { box: new THREE.Box3(), list: [] });
    c.box.expandByPoint(_v.copy(p.center).sub(p.half)); c.box.expandByPoint(_v.copy(p.center).add(p.half)); c.list.push(p);
  }
  const bound = new THREE.Sphere();
  { const bb = new THREE.Box3(); for (const c of chunkBoxes.values()) bb.union(c.box); bb.getBoundingSphere(bound); }
  function raycast(ray, far = Infinity) {
    group.updateWorldMatrix(true, false);
    const inv = _m.copy(group.matrixWorld).invert();
    const r = _ray.copy(ray).applyMatrix4(inv);
    if (!r.intersectsSphere(bound)) return null;
    let best = null, bd = Infinity;
    const scale = group.matrixWorld.getMaxScaleOnAxis() || 1;
    for (const c of chunkBoxes.values()) {
      if (!r.intersectBox(c.box, _v)) continue;
      for (const p of c.list) {
        if (!p.alive) continue;
        if (!r.intersectBox(partBox(p), _v)) continue;
        const d = _v.distanceTo(r.origin) * scale;
        if (d < bd && d <= far) { bd = d; best = { part: p, point: _v.clone().applyMatrix4(group.matrixWorld), distance: d }; }
      }
    }
    return best;
  }

  // ---------- lifecycle ----------
  function repair() {
    for (const p of parts) { p.hp = p.maxHp; p.alive = true; alive[p.index] = true; }
    rt.destroyed = false;
    sm.rebuildAll();
    refresh();
    emit('rebuilt');
  }
  // Compact damage state for saves: [[index, hp], ...] of damaged or lost parts.
  function damageState() { return parts.filter(p => p.hp < p.maxHp || !p.alive).map(p => [p.index, p.alive ? Math.max(0.1, Math.round(p.hp * 10) / 10) : 0]); }
  function setDamage(list) {
    if (!Array.isArray(list)) return;
    for (const e of list) {
      if (!Array.isArray(e)) continue;
      const p = parts[e[0] | 0], hp = +e[1];
      if (!p || !Number.isFinite(hp) || p.index === command) continue;
      p.hp = Math.max(0, Math.min(p.maxHp, hp));
      if (p.hp <= 0) { p.alive = false; alive[p.index] = false; }
    }
    const reach = reachable(L, command, alive);
    for (const p of parts) if (p.alive && !reach.has(p.index)) { p.alive = false; alive[p.index] = false; p.hp = 0; }
    sm.rebuildAll();
    refresh();
  }
  function dispose() {
    sm.dispose();
    if (flames) { flames.mesh.removeFromParent(); flames.dispose(); flames = null; }
    nozzles.forEach(n => n.removeFromParent());
    heads.forEach(h => h.frame.removeFromParent());
    light.removeFromParent(); light.dispose();
    for (const e of EVENTS) listeners[e].clear();
  }
  refresh();
  return rt;
}

function dropDebris(d) {
  const i = debrisList.indexOf(d);
  if (i >= 0) debrisList.splice(i, 1);
  d.obj.removeFromParent(); d.piece.dispose();
}
const _q = new THREE.Quaternion();
function tickDebris(dt) {
  for (const d of [...debrisList]) {
    d.age += dt;
    d.obj.position.addScaledVector(d.vel, dt);
    d.vel.multiplyScalar(Math.exp(-0.08 * dt));
    _q.setFromAxisAngle(_v.copy(d.spin).normalize(), d.spin.length() * dt);
    d.obj.quaternion.premultiply(_q);
    const k = d.life - d.age;
    if (k < 1.4) d.obj.scale.setScalar(Math.max(0.001, k / 1.4));
    if (d.age >= d.life) dropDebris(d);
  }
  return debrisList.length > 0;
}
export const debrisCount = () => debrisList.length;
