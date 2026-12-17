// Player weapon system. Reads weapon mounts from the player's ShipRuntime, groups them, aims fixed
// guns at the crosshair and turrets at targets, manages heat, capacitor energy (power.js), ammo and
// missile lock, and fires into the shared projectile pool (combat/world.js).
//
// Controls: left mouse fires the primary group, right mouse the secondary group. Keys 1-4 put a group
// on the left trigger, Shift+1-4 on the right one (taking the other trigger's group swaps the two).
// T cycles targets. Groups: 1 guns, 2 ordnance, 3 mining beam, 4 capital.
import * as THREE from 'three';
import { WEAPONS, WEAPON_IDS, GROUPS } from './defs.js';
import { combat } from './world.js';
import { OWNER, rockRadius } from './projectiles.js';
import { baseFrame, aimTurret, turretMuzzle } from './turret.js';
import { fx, novaFront } from '../fx.js';
import { power } from '../systems/power.js';
import { hud } from '../ui/hud.js';
import { ORES } from '../asteroids.js';

const DEG = Math.PI / 180;
const GIMBAL = 7 * DEG;          // fixed guns may swing this far off their barrel axis to converge
const CONVERGE = 600;            // aim distance when the crosshair is over empty space
const LOCK_CONE = 10 * DEG;
const WI = Object.fromEntries(WEAPON_IDS.map((k, i) => [k, i]));
const SOUND = { pulse: 'pulse', autocannon: 'cannon', railgun: 'rail', missile: 'missile', torpedo: 'torpedo', flak: 'flak', plasma: 'plasma', nova: 'nova' };
const FLASH = { pulse: 1.8, autocannon: 1.6, railgun: 7, missile: 3.5, torpedo: 6, flak: 1.8, plasma: 3.5, nova: 16 };
const SHAKE = { railgun: 0.25, torpedo: 0.3, nova: 0.9, plasma: 0.08 };

const css = `
#cbtLayer{position:fixed;inset:0;pointer-events:none;z-index:6}
#cbtLayer .cb-lead{position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;border:2px solid #ffd27a;transform:rotate(45deg);opacity:.9;box-shadow:0 0 6px #ffb02e}
#cbtLayer .cb-lock{position:absolute;width:46px;height:46px;margin:-23px 0 0 -23px;border:2px solid rgba(255,120,90,.55);border-radius:4px}
#cbtLayer .cb-lock i{position:absolute;left:0;bottom:-7px;height:3px;background:#ff6a5a;width:0}
#cbtLayer .cb-lock b{position:absolute;left:50%;top:-17px;transform:translateX(-50%);font:700 10px/1 system-ui,sans-serif;letter-spacing:.12em;color:#ff6a5a;white-space:nowrap}
#cbtLayer .cb-lock.locked{border-color:#ff3a2a;box-shadow:0 0 10px rgba(255,60,40,.7)}
#cbtLayer .cb-hit{position:absolute;width:22px;height:22px;margin:-11px 0 0 -11px;opacity:0;transition:opacity .15s}
#cbtLayer .cb-hit:before,#cbtLayer .cb-hit:after{content:'';position:absolute;left:10px;top:-2px;width:2px;height:26px;background:#fff;transform:rotate(45deg)}
#cbtLayer .cb-hit:after{transform:rotate(-45deg)}
#cbtLayer .cb-hit.kill:before,#cbtLayer .cb-hit.kill:after{background:#ff5a3a}
#cbtLayer .cb-charge{position:absolute;width:60px;height:4px;margin:22px 0 0 -30px;background:rgba(255,255,255,.15);border-radius:2px;overflow:hidden}
#cbtLayer .cb-charge i{display:block;height:100%;width:0;background:#bfe9ff}
`;

/**
 * o: { scene, camera, ship: {pos, vel, quat}, mouse, pirates, getField, laser (beam object net.js reads),
 *      net (getter), mining: { stats() -> {dps, range}, mine(hit, amount, t, dt) -> {siphon}?, raycast?(ray, pos, far),
 *      beamColor?(item, siphon), targetInfo?(item) -> {name, color, info} }, shake(k), particles, sfx }
 */
export function createCombat(o) {
  const { camera, ship, mouse, pirates } = o;
  combat.init(o.scene, o.particles, o.sfx);
  combat.shake = k => o.shake?.(k);
  const P = combat.projectiles;
  const play = (...a) => combat.play(...a);
  let rt = null, weapons = [], groups = [[], [], [], []];
  let primary = 0, secondary = 1, groupSig = '';
  let selected = null, lockTgt = null, lockProg = 0, lockedSound = false;
  let beamLock = null, beamOrigin = new THREE.Vector3(), mineTarget = null, mineHit = null;
  let wave = null; // active nova shockwave
  let netBudget = 30;
  const remoteCache = [];
  combat.remotes = () => remoteCache;
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _e = new THREE.Vector3();
  const _q = new THREE.Quaternion(), _fq = new THREE.Quaternion(), _col = new THREE.Color(), _m4 = new THREE.Matrix4(), _sph = new THREE.Sphere();
  const aimPoint = new THREE.Vector3(), aimDir = new THREE.Vector3();
  const UPV = new THREE.Vector3(0, 1, 0);

  // ---------- overlay ----------
  const style = document.createElement('style'); style.textContent = css; document.head.appendChild(style);
  const layer = document.createElement('div'); layer.id = 'cbtLayer';
  layer.innerHTML = '<div class="cb-lead" hidden></div><div class="cb-lock" hidden><b></b><i></i></div><div class="cb-hit"></div><div class="cb-charge" hidden><i></i></div>';
  (document.getElementById('hud') || document.body).appendChild(layer);
  const el = { lead: layer.children[0], lock: layer.children[1], hit: layer.children[2], charge: layer.children[3] };
  let hitT = 0;
  combat.onEnemyHit = (p, dmg, opts) => {
    if (opts.source !== 'player' || opts.beam) return;
    hitT = 0.18; el.hit.style.opacity = 1; el.hit.classList.toggle('kill', p.dead);
  };
  combat.onIncoming = (() => { let last = 0; return () => {
    const n = performance.now(); if (n - last < 2500) return; last = n;
    hud.notice?.('Missile launch detected', 'warn'); play('warn', null, 0.8);
  }; })();

  // ---------- runtime and loadout ----------
  function setRuntime(r) {
    rt?.disposeCombat?.();
    rt = r; combat.player = r;
    weapons = []; groups = [[], [], [], []];
    if (!r) return;
    for (const m of r.mounts) {
      if (m.kind !== 'weapon' || !m.part.alive || !WEAPONS[m.data.weapon]) continue;
      const def = WEAPONS[m.data.weapon];
      const W = {
        id: m.data.weapon, def, mount: m, group: def.group, heat: 0, over: false, cd: 0, charge: 0,
        ammo: def.ammo ?? Infinity, cap: (def.energy || 0) * 2, capMax: (def.energy || 0) * 2, tube: 0,
        turret: !!m.data.turret, aim: { yaw: 0, pitch: 0 },
        frame: m.data.turret ? baseFrame(new THREE.Vector3(...(m.data.up || [0, 1, 0])), m.dir) : null,
      };
      weapons.push(W); groups[W.group].push(W);
    }
    // defaults: guns (or the capital weapon) on the left; ordnance, else the mining beam, on the right
    const has = g => groups[g].length > 0, first = list => list.find(has) ?? -1;
    const sig = groups.map(g => g.length ? 1 : 0).join('');
    if (sig !== groupSig) { groupSig = sig; primary = secondary = -1; } // a refit with other weapon kinds: fresh defaults
    if (primary < 0 || !has(primary)) primary = first([0, 3, 1, 2]);
    if (primary < 0) primary = 0;
    if (secondary < 0 || secondary === primary || !has(secondary)) secondary = first([1, 2, 0, 3].filter(g => g !== primary));
    if (secondary < 0) secondary = primary;
    const off = r.on('damaged', (point, dmg, opts) => {
      if (!point || !hud.damageFrom) return;
      const local = _e.copy(point).sub(ship.pos).applyQuaternion(_q.copy(ship.quat).invert());
      if (local.lengthSq() > 1e-6) hud.damageFrom(local.normalize());
    });
    r.disposeCombat = off;
  }
  function groupName(g) { return GROUPS[g].name; }
  // n: 1-4. Puts the group on the left trigger (right with toRight); taking the other trigger's group swaps them.
  function selectGroup(n, toRight = false) {
    const g = n - 1;
    if (!groups[g]?.length) { hud.notice?.(`No ${groupName(g).toLowerCase()} fitted`, 'warn'); play('empty', null, 0.6); return; }
    if (toRight) { if (g === primary) primary = secondary; secondary = g; }
    else { if (g === secondary) secondary = primary; primary = g; }
    hud.notice?.(`Left: ${groupName(primary)} · Right: ${groupName(secondary)}`);
    play('lock', null, 0.5);
  }
  function hostiles() { return pirates.list.filter(p => !p.dead && !p.dying); }
  function cycleTarget() {
    const list = hostiles().filter(p => p.pos.distanceTo(ship.pos) < 3000);
    if (!list.length) { selected = null; play('empty', null, 0.4); return; }
    // order by angle from the crosshair, then pick the next after the current one
    list.sort((a, b) => angleTo(a.pos) - angleTo(b.pos));
    const i = list.indexOf(selected);
    selected = list[(i + 1) % list.length];
    lockProg = 0; lockedSound = false;
    play('lock', null, 0.7);
  }
  function angleTo(p) { return aimDir.angleTo(_e.subVectors(p, camera.position)); }
  function resupply() {
    let n = 0;
    for (const W of weapons) if (W.def.ammo && W.ammo < W.def.ammo) { n += W.def.ammo - W.ammo; W.ammo = W.def.ammo; }
    for (const W of weapons) { W.heat = 0; W.over = false; }
    return n;
  }

  // ---------- helpers ----------
  const shipMat = () => rt.group.matrixWorld;
  function muzzleOf(W, out) { // world muzzle of a fixed gun
    return out.copy(W.mount.pos).applyMatrix4(shipMat());
  }
  function leadPoint(out, from, p, speed) {
    let t = from.distanceTo(p.pos) / speed;
    for (let k = 0; k < 2; k++) { out.copy(p.pos).addScaledVector(p.vel, t); t = from.distanceTo(out) / speed; }
    return out;
  }
  function drawEnergy(W, dt) { // keep the weapon's capacitor topped up from the weapons channel
    if (!W.capMax) return;
    const need = W.capMax - W.cap;
    if (need <= 0) return;
    const rate = (W.def.energy || 0) * (W.def.rate || 1) * 1.25 * power.level('weapons');
    W.cap += power.draw('weapons', Math.min(need, rate * dt));
  }
  function heatUp(W, k) {
    W.heat += k;
    if (W.heat >= 1 && !W.over) { W.heat = 1; W.over = true; hud.notice?.(`${W.def.name} overheated`, 'warn'); play('empty', null, 0.8); }
  }
  function sendFire(w, pos, dir) {
    if (netBudget < 1) return;
    netBudget--;
    o.net?.()?.fired?.(WI[w], pos, dir);
  }

  // ---------- fire one weapon ----------
  function fire(W, dt, t, trigger, target) {
    const def = W.def;
    if (W.cd > 0 || W.over) { W.charge = Math.max(0, W.charge - dt * 2); return; }
    const muzzle = _a, dir = _b;
    if (W.turret) {
      _fq.copy(ship.quat).multiply(W.frame);
      const pivot = _c.copy(W.mount.pos).applyMatrix4(shipMat());
      turretMuzzle(W.aim, _fq, pivot, W.mount.data.muzzle || [0, 0, -1], muzzle, dir);
    } else {
      muzzleOf(W, muzzle);
      dir.copy(W.mount.dir).applyQuaternion(ship.quat);
      const want = _c.subVectors(aimPoint, muzzle).normalize();
      const ang = dir.angleTo(want);
      if (ang <= GIMBAL) dir.copy(want); else dir.lerp(want, GIMBAL / ang).normalize();
    }
    // charged weapons: hold to charge, they fire when full; letting go drains the charge
    if (def.charge) {
      if (!trigger) { W.charge = Math.max(0, W.charge - dt * 2); return; }
      const per = def.energy / def.charge * dt;
      const got = power.draw('weapons', per);
      W.charge = Math.min(1, W.charge + (dt / def.charge) * (got / Math.max(per, 1e-6)) * power.level('weapons'));
      // charge-up visuals
      if (Math.random() < 0.6) fx.flash(_d.copy(W.mount.pos), def.color, (def.kind === 'nova' ? 4 + W.charge * 12 : 1 + W.charge * 3), 0.08, rt.group);
      if (def.kind === 'nova' && Math.random() < 0.8) {
        const p = _e.randomDirection().multiplyScalar(14).add(muzzle);
        o.particles.emit(p, _c.subVectors(muzzle, p).multiplyScalar(3).add(ship.vel), _col.set(def.color).multiplyScalar(3), 2, 0.3, 0);
      }
      if (Math.random() < dt * 8) play('charge', null, 0.3 + W.charge * 0.5);
      if (W.charge < 1) return;
      W.charge = 0;
    } else {
      if (!trigger) return;
      if (W.capMax && W.cap < def.energy) return; // waiting for power
      if (W.capMax) W.cap -= def.energy;
    }
    if (def.ammo && W.ammo <= 0) { W.cd = 0.5; hud.notice?.(`${def.name}: out of ammo, dock to rearm`, 'warn'); play('empty', null, 0.7); return; }
    if (def.ammo) W.ammo--;
    W.cd = 1 / def.rate;
    heatUp(W, def.heat || 0);
    if (def.spread) dir.addScaledVector(_c.randomDirection(), def.spread).normalize();
    // the shot
    switch (def.kind) {
      case 'hitscan': railShot(W, muzzle, dir, OWNER.player); break;
      case 'missile': {
        // pods alternate between tubes
        const k = (W.tube = (W.tube + 1) % 6), off = _c.set(((k % 3) - 1) * 0.7, ((k / 3 | 0) - 0.5) * 0.4, 0).applyQuaternion(ship.quat);
        const homing = lockProg >= 1 && lockTgt && !lockTgt.dead ? lockTgt : null;
        P.spawn(W.id, OWNER.player, _d.copy(muzzle).add(off), dir, { target: homing, inherit: ship.vel });
        break;
      }
      case 'nova': P.spawn(W.id, OWNER.player, muzzle, dir, { target: lockTgt && !lockTgt.dead ? lockTgt : null, turn: 0.5 }); break;
      case 'flak': {
        const life = target ? Math.min(def.range, muzzle.distanceTo(target)) / def.speed + 0.02 : def.range / def.speed;
        P.spawn(W.id, OWNER.player, muzzle, dir, { life });
        break;
      }
      default: P.spawn(W.id, OWNER.player, muzzle, dir);
    }
    sendFire(W.id, muzzle, dir);
    fx.flash(_d.copy(muzzle).applyMatrix4(_m4.copy(rt.group.matrixWorld).invert()), def.color, FLASH[W.id] || 2, def.kind === 'nova' ? 0.4 : 0.06, rt.group, 0.55);
    play(SOUND[W.id], null, 1);
    if (SHAKE[W.id]) o.shake?.(SHAKE[W.id]);
  }

  // Instant slug: pierces up to def.pierce raiders (30% less damage after each), stops at rock.
  function railShot(W, from, dir, owner) {
    const def = W.def || W, range = def.range;
    const r = new THREE.Ray(from.clone(), dir.clone());
    let end = range;
    P.grid.query(from, _e.copy(from).addScaledVector(dir, range), 0, it => {
      const s = new THREE.Sphere(it.pos, rockRadius(it));
      const pt = r.intersectSphere(s, _c);
      if (pt) { const d = pt.distanceTo(from); if (d < end) end = d; }
    });
    const endPt = from.clone().addScaledVector(dir, end);
    if (owner === OWNER.player) {
      const hits = [];
      for (const p of hostiles()) {
        const h = p.runtime.raycast(r, end);
        if (h) hits.push([h.distance, p, h.point]);
      }
      hits.sort((a, b) => a[0] - b[0]);
      let dmg = def.damage;
      for (const [, p, pt] of hits.slice(0, def.pierce || 1)) { pirates.hitEnemy(p, pt, dmg, { type: def.type, dir: dir.clone(), source: 'player' }); dmg *= 0.7; }
      // slugs swat ordnance on the path
      for (const j of P.ord) {
        if (!P.on[j] || P.own[j] !== OWNER.enemy) continue;
        const pp = P.ordPos(j, _c);
        if (r.distanceSqToPoint(pp) < 9 && pp.distanceTo(from) < end) { P.hp[j] = 0; P.detonate(j, pp.clone()); }
      }
      if (end < range) fx.flash(endPt, '#ffffff', 8, 0.2);
    } else if (combat.friendlyFire && combat.canBeHit && combat.player) {
      const h = combat.player.raycast(r, end);
      if (h) combat.player.hit(h.point, def.damage, { type: def.type, dir: dir.clone(), source: 'friend' });
    }
    fx.trail(from, endPt, def.color, 1.6, 0.7);
    fx.flash(endPt, def.color, 6, 0.15);
    for (let k = 0; k < 14; k++) o.particles.emit(_e.copy(from).addScaledVector(dir, Math.random() * end), _c.randomDirection().multiplyScalar(6), _col.set(def.color).multiplyScalar(2), 1.4, 0.8, 1.5);
  }

  // Nova detonation (from the projectile pool): an expanding shockwave that damages raiders once each
  // as the front passes, destroys ordnance, and clears the asteroids it sweeps (the player's own only).
  combat.nova = (pos, owner, dmg, R) => {
    fx.nova(pos, R, 1.6, WEAPONS.nova.color);
    play('nova', pos, 1);
    const d = pos.distanceTo(ship.pos);
    o.shake?.(Math.max(0.3, 1.4 - d / R));
    const rocks = [];
    if (owner === OWNER.player) {
      const f = o.getField();
      if (f) for (const ch of f.chunks.values()) {
        if (ch.center.distanceTo(pos) > R + 1100) continue;
        for (const it of ch.items) if (!it.dead && it.pos.distanceTo(pos) < R * 0.8) rocks.push(it);
      }
    }
    wave = { pos: pos.clone(), owner, dmg, R, age: 0, life: 1.6, hit: new Set(), rocks, hitMe: false };
  };
  function updateWave(dt) {
    if (!wave) return;
    wave.age += dt / wave.life;
    const front = novaFront(wave.age) * wave.R;
    if (wave.owner === OWNER.player) {
      for (const p of hostiles()) {
        if (wave.hit.has(p)) continue;
        const dist = Math.max(0, p.pos.distanceTo(wave.pos) - p.runtime.radius);
        if (dist > front) continue;
        wave.hit.add(p);
        const pt = _a.subVectors(wave.pos, p.pos).setLength(p.runtime.radius).add(p.pos);
        pirates.hitEnemy(p, pt, wave.dmg * (1 - 0.65 * dist / wave.R), { type: 'explosive', radius: wave.R, source: 'player' });
        p.vel.addScaledVector(_b.subVectors(p.pos, wave.pos).normalize(), 120 * (1 - dist / wave.R));
      }
      for (const j of P.ord) if (P.on[j] && P.own[j] === OWNER.enemy && P.ordPos(j, _a).distanceTo(wave.pos) < front) { P.hp[j] = 0; P.detonate(j, _a.clone()); }
      for (let i = wave.rocks.length - 1; i >= 0; i--) {
        const it = wave.rocks[i];
        if (it.pos.distanceTo(wave.pos) - rockRadius(it) > front) continue;
        wave.rocks.splice(i, 1);
        if (it.dead) continue;
        combat.rockHit(it, it.hp + 1, it.pos, true);
        _col.set(ORES[it.type]?.color || '#c8b8a0').multiplyScalar(2);
        for (let k = 0; k < 10; k++) o.particles.emit(it.pos, _b.randomDirection().multiplyScalar(30 + it.r).addScaledVector(_c.subVectors(it.pos, wave.pos).normalize(), 80), _col, 3 + it.r * 0.08, 1.2, 0.8);
      }
    } else if (!wave.hitMe && combat.friendlyFire && combat.canBeHit && combat.player) {
      const dist = Math.max(0, ship.pos.distanceTo(wave.pos) - combat.player.radius);
      if (dist < front && dist < wave.R) { wave.hitMe = true; combat.player.hit(_a.copy(wave.pos), wave.dmg * (1 - 0.65 * dist / wave.R), { type: 'explosive', source: 'friend' }); }
    }
    if (wave.age >= 1) wave = null;
  }

  // ---------- mining beam (behaviour of the original mining laser, kept exactly) ----------
  function updateBeam(dt, t, firing, W) {
    const ms = o.mining?.stats?.() || { dps: WEAPONS.mining.dps, range: WEAPONS.mining.range };
    const range = ms.range;
    ray.far = range + 60;
    beamOrigin.copy(W ? W.mount.pos : _a.set(0, 0, -rt.radius)).applyMatrix4(shipMat());
    const origin = beamOrigin;
    let hit = null;
    const ph = pirates.raycast(ray, ship.pos, range);
    if (ph) { beamLock = null; hit = null; }
    else if (firing && beamLock && !beamLock.dead && beamLock.pos.distanceTo(ship.pos) <= range + beamLock.r) {
      const toShip = _a.subVectors(origin, beamLock.pos).normalize();
      hit = { item: beamLock, point: beamLock.pos.clone().addScaledVector(toShip, beamLock.r * 0.55 * (0.35 + 0.65 * beamLock.hp / beamLock.maxHp)), face: { normal: toShip.clone() } };
    } else {
      beamLock = null;
      hit = (o.mining?.raycast ? o.mining.raycast(ray, ship.pos, range + 60) : o.getField()?.raycast(ray, ship.pos, range + 60)) || null;
      if (hit && hit.point.distanceTo(ship.pos) > range) hit = null;
      if (firing && hit) beamLock = hit.item;
    }
    if (!firing) beamLock = null;
    mineTarget = hit ? hit.item : null; mineHit = hit;
    o.sfx?.laser?.(firing);
    const L = o.laser;
    if (!firing) { if (L) L.visible = false; return ph; }
    // power: the beam draws continuously and weakens when starved
    const want = (WEAPONS.mining.energy || 0) * dt, got = want > 0 ? power.draw('weapons', want) : 0;
    const k = (want > 0 ? got / want : 1) * power.level('weapons');
    const end = ph ? ph.point : hit ? hit.point : ray.ray.at(range, _b).clone();
    if (L) { // the beam object net.js reads to show this beam to friends
      const d = _a.subVectors(end, origin), len = d.length();
      L.visible = true; L.position.copy(origin);
      L.quaternion.setFromUnitVectors(UPV, d.normalize());
      L.scale.set(1 + Math.sin(t * 60) * 0.25, len, 1 + Math.sin(t * 60) * 0.25);
    }
    const mined = !ph && hit && k > 0 ? o.mining?.mine(hit, ms.dps * k * dt, t, dt) : null; // got: { siphon } from the world layer
    fx.beam(origin, end, ph ? '#ff8a4a' : hit ? (o.mining?.beamColor?.(hit.item, mined?.siphon) || ORES[hit.item.type].color) : null);
    if (ph) {
      _col.setRGB(3, 1.2, 0.5);
      for (let i = 0; i < 3; i++) o.particles.emit(ph.point, _a.randomDirection().multiplyScalar(50).add(ph.pirate.vel), _col, 1.6, 0.35, 3);
      pirates.hitEnemy(ph.pirate, ph.point, ms.dps * (WEAPONS.mining.shipMul ?? 1) * k * dt, { type: 'energy', source: 'player', beam: true });
    }
    return ph;
  }

  // ---------- per frame ----------
  function update(dt, t, s) {
    netBudget = Math.min(30, netBudget + dt * 30);
    remoteCache.length = 0;
    if (combat.friendlyFire && o.remoteShips) for (const r of o.remoteShips().values()) if (r.has && r.mesh?.group.visible) remoteCache.push({ pos: r.disp, r: 9 });
    const active = !!s.active && !!rt;
    // the aim ray: camera through the crosshair
    ndc.set(mouse.nx, mouse.ny);
    ray.setFromCamera(ndc, camera);
    aimDir.copy(ray.ray.direction);
    combat.listener.copy(camera.position);
    if (rt) rt.group.updateMatrixWorld();
    // targets: the selected one (T), else the raider under or nearest to the crosshair
    let aimDist = CONVERGE, under = null;
    const ph = active ? pirates.raycast(ray, ship.pos, 2500) : null;
    if (ph) { aimDist = ph.distance; under = ph.pirate; }
    if (selected && (selected.dead || selected.dying || selected.pos.distanceTo(ship.pos) > 3500)) selected = null;
    let auto = under;
    if (!auto && active) {
      let best = 12 * DEG;
      for (const p of hostiles()) { const a = angleTo(p.pos); if (a < best && p.pos.distanceTo(ship.pos) < 2000) { best = a; auto = p; } }
    }
    const tgt = selected || auto;
    if (tgt !== lockTgt) { lockTgt = tgt; lockProg = 0; lockedSound = false; }
    // aim point: guns converge at the target's range when aiming near it (so leading with the pip
    // works), else on the raider or rock under the crosshair, else at a fixed distance
    if (active && !ph) {
      if (tgt && angleTo(tgt.pos) < 15 * DEG) aimDist = THREE.MathUtils.clamp(camera.position.distanceTo(tgt.pos), 40, 2000);
      else P.grid.query(ray.ray.origin, _a.copy(ray.ray.origin).addScaledVector(aimDir, 1500), 0, it => {
        const pt = ray.ray.intersectSphere(_sph.set(it.pos, rockRadius(it)), _b);
        if (pt) { const d = pt.distanceTo(ray.ray.origin); if (d < aimDist && d > 20) aimDist = d; }
      });
    }
    aimPoint.copy(ray.ray.origin).addScaledVector(aimDir, aimDist);
    // missile lock: hold the target inside the lock cone
    const ord = groups[1];
    const lockTime = ord.length ? Math.min(...ord.map(W => W.def.lock || 1)) : 0;
    const lockRange = ord.length ? Math.max(...ord.map(W => W.def.range)) : 0;
    if (active && ord.length && lockTgt && angleTo(lockTgt.pos) < LOCK_CONE && lockTgt.pos.distanceTo(ship.pos) < lockRange) {
      const before = lockProg;
      lockProg = Math.min(1, lockProg + dt / lockTime);
      if (lockProg >= 1 && !lockedSound) { lockedSound = true; play('locked', null, 1); }
      else if (Math.floor(before * 4) !== Math.floor(lockProg * 4) && lockProg < 1) play('lock', null, 0.5);
    } else { lockProg = Math.max(0, lockProg - dt * 0.8); if (lockProg < 1) lockedSound = false; }
    // triggers
    const trig = [false, false, false, false];
    if (active) { if (mouse.lmb) trig[primary] = true; if (mouse.rmb) trig[secondary] = true; }
    // weapons
    let beamW = null, charge = 0, chargeCol = '';
    const list = hostiles();
    for (const W of weapons) {
      W.cd -= dt;
      if (W.def.cool) { W.heat = Math.max(0, W.heat - W.def.cool * dt * (W.over ? 1.3 : 1)); if (W.over && W.heat < 0.35) W.over = false; }
      if (W.id === 'mining') { if (!beamW) beamW = W; continue; }
      drawEnergy(W, dt);
      if (!active) continue;
      let target = null, trigger = trig[W.group];
      if (W.turret) {
        // point defense first, then the locked target, then the nearest raider in the arc
        _fq.copy(ship.quat).multiply(W.frame);
        const pivot = _c.copy(W.mount.pos).applyMatrix4(shipMat());
        const want = _d;
        let ordIdx = -1;
        if (W.def.pd) ordIdx = P.nearestOrdnance(pivot, W.def.range, OWNER.player);
        if (ordIdx >= 0) {
          const op = P.ordPos(ordIdx, _e), ov = P.ordVel(ordIdx, _a);
          const tt = op.distanceTo(pivot) / W.def.speed;
          target = op.addScaledVector(ov, tt).clone();
          trigger = true;
        } else {
          let best = null, bd = W.def.range;
          const cands = lockTgt && !lockTgt.dead ? [lockTgt, ...list] : list;
          for (const p of cands) {
            const dd = p.pos.distanceTo(pivot);
            if (dd > bd) continue;
            want.subVectors(p.pos, pivot).normalize().applyQuaternion(_q.copy(_fq).invert());
            if (Math.acos(THREE.MathUtils.clamp(want.y, -1, 1)) > W.mount.data.arc * DEG) continue;
            best = p; if (p === lockTgt) break; bd = dd;
          }
          if (best) target = leadPoint(new THREE.Vector3(), pivot, best, W.def.speed || 1000);
        }
        want.subVectors(target || aimPoint, pivot).normalize();
        const err = aimTurret(W.aim, _fq, want, W.mount.data.arc, W.mount.data.turn, dt, W.mount.head);
        if (err > 3.5 * DEG) trigger = false;
      }
      fire(W, dt, t, trigger, target);
      if (W.def.charge && W.charge > charge) { charge = W.charge; chargeCol = W.def.color; }
    }
    // mining beam
    if (active) {
      updateBeam(dt, t, trig[2] && !!beamW, beamW);
    } else { if (o.laser) o.laser.visible = false; o.sfx?.laser?.(false); mineTarget = null; }
    // projectiles and the nova wave
    P.update(dt, t, ship.pos);
    updateWave(dt);
    // ---------- HUD ----------
    hud.weapons?.(GROUPS.map((g, i) => {
      const ws = groups[i];
      if (!ws.length) return null;
      const ammo = ws.some(W => W.def.ammo) ? ws.reduce((a, W) => a + (W.def.ammo ? W.ammo : 0), 0) : undefined;
      const heat = Math.max(...ws.map(W => W.heat));
      const ready = Math.min(...ws.map(W => W.over ? 0 : W.def.charge ? (W.cd > 0 ? 1 - W.cd * W.def.rate : W.charge) : W.cd > 0 ? 1 - W.cd * W.def.rate : 1));
      return { key: g.key, name: ws.length > 1 && i !== 2 ? `${g.name} ×${ws.length}` : (i === 0 || i === 1 ? ws[0].def.name : g.name), ammo, heat, ready: Math.max(0, Math.min(1, ready)), active: i === primary || i === secondary, trigger: i === primary ? 'L' : i === secondary ? 'R' : '' };
    }).filter(Boolean));
    hud.lock?.(active && ord.length && lockTgt ? lockProg : null);
    renderOverlay(active, dt, charge, chargeCol);
    renderTarget(active);
  }

  // ---------- overlay & target readout ----------
  const proj = (p, out) => { out.copy(p).project(camera); return out.z < 1 && Math.abs(out.x) < 1.1 && Math.abs(out.y) < 1.1; };
  function place(e, v) { e.style.left = ((v.x * 0.5 + 0.5) * innerWidth) + 'px'; e.style.top = ((-v.y * 0.5 + 0.5) * innerHeight) + 'px'; }
  function renderOverlay(active, dt, charge, chargeCol) {
    const tgt = active ? lockTgt : null;
    // lead pip for the primary group's projectile speed
    const gw = groups[primary].find(W => W.def.speed && W.def.kind !== 'missile') || groups[0].find(W => W.def.speed);
    const showLead = tgt && gw && !gw.turret && tgt.pos.distanceTo(ship.pos) < gw.def.range * 1.2;
    if (showLead && proj(leadPoint(_a, ship.pos, tgt, gw.def.speed), _b)) { el.lead.hidden = false; place(el.lead, _b); } else el.lead.hidden = true;
    if (tgt && proj(tgt.pos, _b)) {
      el.lock.hidden = false; place(el.lock, _b);
      // bracket size follows the target's size on screen
      const px = Math.max(30, Math.min(220, tgt.runtime.radius * 2.4 * innerHeight / (2 * Math.tan(camera.fov * DEG / 2) * Math.max(20, tgt.pos.distanceTo(camera.position)))));
      const locked = groups[1].length && lockProg >= 1;
      if (Math.abs((el.lock._px || 0) - px) > 1) { el.lock._px = px; el.lock.style.width = el.lock.style.height = px + 'px'; el.lock.style.margin = `${-px / 2}px 0 0 ${-px / 2}px`; }
      el.lock.classList.toggle('locked', !!locked);
      el.lock.lastChild.style.width = (groups[1].length ? lockProg * 100 : 0) + '%';
      const label = (selected === tgt ? '◆ ' : '') + (locked ? 'LOCKED' : tgt.name.toUpperCase());
      if (el.lock.firstChild.textContent !== label) el.lock.firstChild.textContent = label;
    } else el.lock.hidden = true;
    if (hitT > 0 && (hitT -= dt) <= 0) el.hit.style.opacity = 0;
    el.hit.style.left = mouse.x + 'px'; el.hit.style.top = mouse.y + 'px';
    el.charge.hidden = !(charge > 0.01);
    if (!el.charge.hidden) { el.charge.style.left = mouse.x + 'px'; el.charge.style.top = mouse.y + 'px'; el.charge.firstChild.style.width = (charge * 100) + '%'; el.charge.firstChild.style.background = chargeCol; }
  }
  // Target panel: through the HUD contract (ui/hud.js owns #target). Rocks and veins take their
  // name and colour from o.mining.targetInfo when the world layer provides it.
  let lastTgt = '';
  function renderTarget(active) {
    const p = active ? (lockTgt || null) : null;
    let key, info = null;
    if (p) {
      const d = Math.round(p.pos.distanceTo(ship.pos));
      info = { name: p.R.name, kind: 'raider', hostile: true, hull: p.hp / p.maxHp, shield: p.shieldMax ? p.shield / p.shieldMax : 0,
        distance: d, pos: p.pos, radius: p.R.stats?.radius || 8, sub: selected === p ? 'Targeted' : '' };
      key = `r${p.id}|${info.hull.toFixed(3)}|${info.shield.toFixed(3)}|${Math.round(d / 5)}|${selected === p}`;
    } else if (active && mineTarget && groups[2].length) {
      const it = mineTarget, d = Math.round(mineHit.point.distanceTo(ship.pos));
      const ti = o.mining?.targetInfo?.(it) || { name: `${ORES[it.type].name} asteroid`, color: ORES[it.type].color, info: `${it.units - it.taken} units left` };
      info = { name: ti.name, kind: 'rock', color: ti.color, hostile: false, hull: it.hp / it.maxHp, distance: d, sub: ti.info, pos: it.pos, radius: it.r };
      key = `a${it.id}|${it.hp.toFixed(1)}|${d}|${ti.info}`;
    } else key = '';
    if (key !== lastTgt) hud.target?.(info);
    lastTgt = key;
  }

  // ---------- multiplayer ----------
  // A friend fired: draw the shot. It can only hurt this player when friendly fire is on.
  function remoteFire(wi, origin, dir) {
    const id = WEAPON_IDS[wi], def = WEAPONS[id];
    if (!def || id === 'mining') return;
    if (def.kind === 'hitscan') railShot(def, origin, dir, OWNER.remote);
    else P.spawn(id, OWNER.remote, origin, dir, def.kind === 'missile' ? { inherit: null } : {});
    fx.flash(origin, def.color, FLASH[id] || 3, 0.08);
    play(SOUND[id], origin, 0.8);
  }

  return {
    setRuntime, update, selectGroup, cycleTarget, resupply, remoteFire,
    get runtime() { return rt; }, get weapons() { return weapons; }, get groups() { return groups; },
    get primary() { return primary; }, get secondary() { return secondary; },
    get target() { return lockTgt; }, get lock() { return lockProg; }, get mineTarget() { return mineTarget; },
    get friendlyFire() { return combat.friendlyFire; }, set friendlyFire(v) { combat.friendlyFire = !!v; },
    clear() { selected = lockTgt = null; lockProg = 0; beamLock = null; wave = null; for (const W of weapons) { W.charge = 0; W.heat = 0; W.over = false; } },
    projectiles: P,
  };
}
