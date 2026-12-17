import * as THREE from 'three';
import { ORE_IDS } from './asteroids.js';
import { fx } from './fx.js';
import { ROLES, pickWing, rollLoot } from './combat/enemy-designs.js';
import { createEnemyMesh } from './combat/enemy-mesh.js';
import { createLegacyRuntime } from './combat/legacy-runtime.js';
import { combat } from './combat/world.js';
import { OWNER, rockRadius } from './combat/projectiles.js';
import { WEAPONS } from './combat/defs.js';
import { baseFrame, aimTurret, turretMuzzle } from './combat/turret.js';
import { partsIn } from './parts/api.js';
import './parts/weapons.js';

// Raider AI. Wings of interceptors, gunships, bombers, missile boats and the rare carrier hunt the
// player outside station safe zones. Every raider is a ShipRuntime (legacy runtime for now, see
// combat/legacy-runtime.js) built from a design in combat/enemy-designs.js, fires into the shared
// projectile pool, and breaks apart into debris when destroyed.
// Public API kept from the first version: spawnWing, update, raycast, damage, explode, clear, list, loot.
const UP = new THREE.Vector3(0, 1, 0), ZERO = new THREE.Vector3();
const glow = (c, k) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k) });
const POD = {
  geo: new THREE.OctahedronGeometry(2.4, 0), ring: new THREE.TorusGeometry(4, 0.25, 6, 32),
  mat: new THREE.MeshStandardMaterial({ color: '#ffd27a', emissive: '#ffb02e', emissiveIntensity: 2.2, metalness: 0.6, roughness: 0.3, flatShading: true }),
  ringMat: glow('#ffd27a', 2.5),
  rare: new THREE.MeshStandardMaterial({ color: '#c9a4ff', emissive: '#8a4dff', emissiveIntensity: 2.6, metalness: 0.6, roughness: 0.3, flatShading: true }),
  rareRing: glow('#b48aff', 3),
};
const ENEMY_PAINT = '#4a2a30';
const rnd = (a, b) => a + Math.random() * (b - a);
let nextId = 1;

function lead(out, from, tPos, tVel, speed) {
  let t = from.distanceTo(tPos) / speed;
  for (let k = 0; k < 2; k++) { out.copy(tPos).addScaledVector(tVel, t); t = from.distanceTo(out) / speed; }
  return out;
}

export class Pirates {
  constructor(scene, particles, sfx) {
    this.scene = scene; this.particles = particles; this.sfx = sfx;
    combat.init(scene, particles, sfx);
    combat.pirates = this;
    this.list = []; this.loot = []; this.debris = []; this.spawnIn = 40;
    this.onKill = null;        // (raider) => void, set by the game
    this.t = 0;
    this.weaponParts = partsIn('weapon');
    this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._v = new THREE.Vector3(); this._d = new THREE.Vector3();
    this._p = new THREE.Vector3(); this._w = new THREE.Vector3(); this._c = new THREE.Color();
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._fq = new THREE.Quaternion();
    this._sphere = new THREE.Sphere();
    this._fwd = new THREE.Vector3(); this._face = new THREE.Vector3(); this._g = new THREE.Vector3(); this._look = new THREE.Vector3();
  }

  clear() {
    this.list.forEach(p => { this.scene.remove(p.obj); p.runtime.dispose(); });
    this.loot.forEach(l => this.scene.remove(l.obj));
    this.debris.forEach(d => this.scene.remove(d.obj));
    combat.projectiles.clear();
    this.list = []; this.loot = []; this.debris = [];
  }

  // n: a count of interceptors (first version's API) or a list of role ids.
  spawnWing(center, n) {
    const roles = Array.isArray(n) ? n : Array.from({ length: n }, () => 'interceptor');
    const dir = new THREE.Vector3().randomDirection();
    dir.y *= 0.4; dir.normalize();
    const base = center.clone().addScaledVector(dir, 800 + Math.random() * 150);
    const side = Math.random() < 0.5 ? -1 : 1;
    roles.forEach((role, i) => {
      const pos = base.clone().add(new THREE.Vector3().randomDirection().multiplyScalar(40 + ROLES[role].stats.radius * 2));
      const p = this.spawn(role, pos, center);
      p.side = i % 2 ? -side : side; p.slot = i;
    });
    return roles.length;
  }

  spawn(role, pos, lookAt, parent = null) {
    const R = ROLES[role];
    const mesh = createEnemyMesh(role);
    const obj = mesh.group;
    obj.position.copy(pos);
    obj.scale.setScalar(R.scale || 1); // capital hulls are modelled small and scaled up (mounts and turrets follow)
    obj.lookAt(lookAt); obj.rotateY(Math.PI); // Object3D.lookAt points +Z at the target; raiders face -Z
    this.scene.add(obj);
    const stats = { ...R.stats, hull: R.stats.hullMax, shield: R.stats.shieldMax };
    const loadout = R.weapons.map(w => w.turret
      ? { part: w.turret, at: w.at, quat: new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(...w.up)), scale: w.scale }
      : { weapon: w.weapon, pos: w.at });
    const runtime = createLegacyRuntime({ group: obj, stats, loadout, paint: ENEMY_PAINT, name: R.name });
    const p = {
      id: nextId++, role, R, obj, runtime, sections: mesh.sections, engines: mesh.engines,
      pos: obj.position, vel: new THREE.Vector3().subVectors(lookAt, pos).setLength(R.stats.speed * 0.5),
      name: R.short, dead: false, dying: 0, side: 1, slot: 0, parent, children: [],
      state: 'attack', stateT: 0, avoid: new THREE.Vector3(), avoidT: Math.random() * 0.2, lastHit: -99, hangarT: 6,
      jink: new THREE.Vector3(), jinkT: 0, target: null, flee: false,
      weapons: runtime.mounts.map((m, i) => ({
        mount: m, def: R.weapons[i], w: WEAPONS[R.weapons[i].weapon], cd: rnd(1.5, 3), salvo: 0,
        turret: !!m.data.turret, frame: m.data.turret ? baseFrame(new THREE.Vector3(...m.data.up), m.dir) : null, aim: { yaw: 0, pitch: 0 },
      })),
      get hp() { return runtime.stats.hull; }, get maxHp() { return runtime.stats.hullMax; },
      get shield() { return runtime.stats.shield; }, get shieldMax() { return runtime.stats.shieldMax; },
    };
    runtime.on('destroyed', () => this.kill(p));
    this.list.push(p);
    if (parent) parent.children.push(p);
    return p;
  }

  // g: { ship, safe, canSpawn, canBeHit, danger, field, onHit, onLoot, onWing(n, roles), outpost: { pos, near } }
  update(dt, t, g) {
    this.t = t;
    const { ship } = g;
    combat.canBeHit = !!g.canBeHit;
    combat.ship = ship;
    combat.playerTarget.pos.copy(ship.pos); combat.playerTarget.vel.copy(ship.vel); combat.playerTarget.dead = !g.canBeHit;
    // spawning
    if (g.canSpawn && !g.safe && this.list.length === 0) {
      this.spawnIn -= dt * (0.4 + g.danger * 1.2);
      if (this.spawnIn <= 0) {
        const roles = pickWing(g.danger);
        this.spawnWing(ship.pos, roles);
        this.spawnIn = 50 + Math.random() * 40;
        g.onWing(roles.length, roles);
      }
    }
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      if (p.dying > 0) { this.updateDying(p, dt); continue; }
      if (p.dead) continue;
      if (this.freeze) { p.obj.updateMatrixWorld(); continue; } // test hook: hold raiders still
      this.think(p, dt, t, g);
      p.runtime.update(dt);
      if (!p.dead && p.remove) { this.remove(p); }
    }
    this.updateLoot(dt, g);
    this.updateDebris(dt);
  }

  remove(p) {
    const i = this.list.indexOf(p);
    if (i >= 0) this.list.splice(i, 1);
    this.scene.remove(p.obj); p.runtime.dispose();
    if (p.parent) p.parent.children = p.parent.children.filter(c => c !== p);
  }

  // ---------- AI ----------
  think(p, dt, t, g) {
    const { ship } = g, R = p.R, S = R.stats, ai = R.ai;
    const { _a, _b, _d } = this;
    const toShip = _a.subVectors(ship.pos, p.pos);
    const dist = toShip.length();
    const dirTo = _d.copy(toShip).divideScalar(Math.max(dist, 1e-3));
    if (g.safe || !g.canBeHit) p.flee = true;
    else if (p.flee && p.fleeReason !== 'hurt' && dist < 1800) p.flee = false; // the player left the safe zone: resume
    const hurt = p.hp < p.maxHp * ai.retreat;
    if (hurt && !p.retreated && ai.retreat > 0) { p.retreated = true; p.state = 'retreat'; p.stateT = rnd(6, 9); }
    p.stateT -= dt;
    const want = this._v.set(0, 0, 0);
    let face = null;
    const speedK = 1, F = this._face;
    const fwd = this._fwd.set(0, 0, -1).applyQuaternion(p.obj.quaternion);
    // target: the player or, for bombers near your outpost, the outpost
    let tgtPos = ship.pos, tgtVel = ship.vel;
    if (ai.kind === 'bomber' && g.outpost && g.outpost.pos.distanceTo(ship.pos) < 1500 && (p.id % 2 === 0) && p.pos.distanceTo(g.outpost.pos) < 2200) {
      tgtPos = g.outpost.pos; tgtVel = ZERO; p.target = 'outpost';
    } else p.target = null;

    if (p.flee) {
      want.copy(dirTo).multiplyScalar(-S.speed * 1.1);
      if (dist > 2200) { p.remove = true; return; }
    } else if (p.state === 'retreat') {
      want.copy(dirTo).multiplyScalar(-S.speed);
      want.addScaledVector(_b.crossVectors(dirTo, UP).normalize(), S.speed * 0.4 * p.side);
      if (p.stateT <= 0) {
        if (p.shield >= p.shieldMax * 0.8 || Math.random() < 0.5) { p.state = 'attack'; }
        else { p.flee = true; p.fleeReason = 'hurt'; }
      }
      if (dist > 2600) { p.remove = true; return; }
    } else if (ai.kind === 'dogfight') {
      if (p.state === 'break') {
        if (!p.breakDir) p.breakDir = new THREE.Vector3();
        want.copy(p.breakDir).multiplyScalar(S.speed * 1.15);
        if (p.stateT <= 0 || dist > 420) { p.state = 'attack'; }
      } else {
        // pursue a point behind and to one side of the player, aim at the lead point
        const behind = this._b.set(0, 0, 1).applyQuaternion(ship.quat);
        const side = this._p.set(1, 0, 0).applyQuaternion(ship.quat).multiplyScalar(30 * p.side);
        const goal = this._g.copy(ship.pos).addScaledVector(behind, dist > 300 ? 0 : 70).add(side).addScaledVector(ship.vel, 0.6);
        want.subVectors(goal, p.pos).setLength(S.speed);
        face = F.copy(lead(this._g, p.pos, ship.pos, ship.vel, 1000)).sub(p.pos).normalize();
        if (dist < ai.range[0]) {
          p.state = 'break'; p.stateT = rnd(1.3, 2.2);
          p.breakDir = (p.breakDir || new THREE.Vector3()).crossVectors(dirTo, UP).multiplyScalar(p.side).addScaledVector(dirTo, -0.5).addScaledVector(UP, rnd(-0.6, 0.6)).normalize();
        }
      }
    } else if (ai.kind === 'standoff' || ai.kind === 'capital') {
      const ideal = (ai.range[0] + ai.range[1]) / 2;
      const radial = THREE.MathUtils.clamp((dist - ideal) / (ai.range[1] - ai.range[0]), -1, 1);
      const tang = this._b.crossVectors(dirTo, UP).normalize().multiplyScalar(p.side * 0.6);
      want.copy(dirTo).multiplyScalar(radial).add(tang).setLength(S.speed).addScaledVector(ship.vel, 0.5);
      face = F.copy(dirTo);
      if (ai.kind === 'capital') this.hangar(p, dt);
    } else if (ai.kind === 'artillery') {
      if (dist < ai.range[0]) { want.copy(dirTo).multiplyScalar(-S.speed); face = dist < ai.range[0] * 0.7 ? null : F.copy(dirTo); }
      else if (dist > ai.range[1]) { want.copy(dirTo).multiplyScalar(S.speed); face = F.copy(dirTo); }
      else { want.crossVectors(dirTo, UP).normalize().multiplyScalar(S.speed * 0.5 * p.side); face = F.copy(dirTo); }
    } else if (ai.kind === 'bomber') {
      const toT = this._b.subVectors(tgtPos, p.pos), dT = toT.length(); toT.divideScalar(Math.max(dT, 1e-3));
      if (p.state === 'break') {
        want.copy(p.breakDir || toT.clone().negate()).multiplyScalar(S.speed);
        if (p.stateT <= 0) p.state = 'attack';
      } else {
        if (dT > ai.range[1]) want.copy(toT).multiplyScalar(S.speed);
        else if (dT < ai.range[0] * 0.6) want.copy(toT).multiplyScalar(-S.speed * 0.7);
        else want.copy(toT).multiplyScalar(S.speed * 0.25);
        face = F.copy(toT);
      }
    }
    // jink while under fire (small craft)
    if (S.radius < 20 && t - p.lastHit < 1.5) {
      if ((p.jinkT -= dt) <= 0) { p.jinkT = rnd(0.4, 0.9); p.jink.randomDirection().multiplyScalar(S.speed * 0.45); }
      want.add(p.jink);
    }
    // obstacle avoidance and separation
    this.avoid(p, dt);
    want.addScaledVector(p.avoid, S.speed * 1.6);
    for (const o of this.list) {
      if (o === p || o.dead) continue;
      const min = o.R.stats.radius + S.radius + 25;
      const d2 = p.pos.distanceToSquared(o.pos);
      if (d2 < min * min && d2 > 1e-4) want.addScaledVector(this._b.subVectors(p.pos, o.pos).normalize(), S.speed * (1 - Math.sqrt(d2) / min) * 1.2);
    }
    // never ram the player
    if (dist < S.radius + 30) want.addScaledVector(dirTo, -S.speed * 1.5);
    // integrate
    const maxV = S.speed * speedK;
    if (want.length() > maxV * 1.25) want.setLength(maxV * 1.25);
    const dv = this._b.subVectors(want, p.vel), lim = S.accel * dt;
    if (dv.length() > lim) dv.setLength(lim);
    p.vel.add(dv);
    if (p.vel.length() > maxV * 1.25) p.vel.setLength(maxV * 1.25);
    p.pos.addScaledVector(p.vel, dt);
    if (g.field) g.field.collide(p.pos, Math.min(S.radius * 0.6, 30), p.vel);
    // orientation: toward `face` or along the velocity, banking into turns
    const look = face || (p.vel.lengthSq() > 1 ? this._look.copy(p.vel).normalize() : fwd);
    const bank = this._p.crossVectors(fwd, look).multiplyScalar(S.radius < 20 ? 3 : 1).add(UP).normalize();
    this._m.lookAt(p.pos, this._b.copy(p.pos).add(look), bank);
    this._q.setFromRotationMatrix(this._m);
    p.obj.quaternion.rotateTowards(this._q, S.turn * dt);
    p.obj.updateMatrixWorld();
    // weapons
    if (!p.flee && p.state !== 'retreat' && g.canBeHit) this.fire(p, dt, t, ship, tgtPos, tgtVel, g);
    // engine glow particles
    if (dist < 1600 && Math.random() < 0.7) {
      const e = p.engines[(Math.random() * p.engines.length) | 0];
      this._b.copy(e).applyMatrix4(p.obj.matrixWorld);
      const k = S.radius > 30 ? 3 : S.radius > 14 ? 1.8 : 1.1;
      this.particles.emit(this._b, this._a.set(0, 0, 1).applyQuaternion(p.obj.quaternion).multiplyScalar(30).addScaledVector(p.vel, 0.4), this._c.setRGB(0.9, 0.22, 0.08), k, 0.35, 2);
    }
    if (dist > 3200) p.remove = true;
  }

  // Look ahead along the velocity for asteroids and steer around them.
  avoid(p, dt) {
    if ((p.avoidT -= dt) > 0) return;
    p.avoidT = 0.2;
    p.avoid.set(0, 0, 0);
    const pr = combat.projectiles; if (!pr) return;
    const sp = p.vel.length(); if (sp < 5) return;
    const dir = this._b.copy(p.vel).divideScalar(sp), L = Math.max(80, sp * 1.8), r = p.R.stats.radius;
    const end = this._p.copy(p.pos).addScaledVector(dir, L);
    pr.grid.query(p.pos, end, r + 20, it => {
      const rel = this._a.subVectors(it.pos, p.pos);
      const along = rel.dot(dir);
      if (along < 0 || along > L) return;
      const off = this._d.copy(rel).addScaledVector(dir, -along);
      const clear = rockRadius(it) + r + 15, lat = off.length();
      if (lat > clear) return;
      const urgency = (1 - along / L) * (1 - lat / clear * 0.5);
      if (lat < 1e-3) off.crossVectors(dir, UP);
      p.avoid.addScaledVector(off.normalize(), -urgency);
    });
  }

  hangar(p, dt) {
    const H = p.R.hangar;
    if (!H || (p.hangarT -= dt) > 0) return;
    p.hangarT = H.every;
    if (p.children.length >= H.max) return;
    const at = this._b.set(...H.at).applyMatrix4(p.obj.matrixWorld);
    const ahead = this._a.set(0, 0, -60).applyQuaternion(p.obj.quaternion).add(at);
    const c = this.spawn('interceptor', at, ahead, p);
    c.vel.set(0, 0, -120).applyQuaternion(p.obj.quaternion).add(p.vel);
    c.side = Math.random() < 0.5 ? -1 : 1;
    fx.flash(at, '#ff7a3a', 18, 0.3);
    combat.play('missile', at, 0.6);
  }

  fire(p, dt, t, ship, tgtPos, tgtVel, g) {
    const pr = combat.projectiles, fwd = this._w.set(0, 0, -1).applyQuaternion(p.obj.quaternion);
    const near = p.pos.distanceTo(ship.pos) < 900;
    for (const W of p.weapons) {
      W.cd -= dt;
      const d = W.def, w = W.w;
      const speed = d.speed || w.speed;
      const range = (w.kind === 'missile' ? (d.speed || w.speed) * (w.life || 6) * 0.8 : w.range);
      const muzzle = this._a, dir = this._b;
      const aimAt = lead(this._d, p.pos, tgtPos, tgtVel, speed);
      if (W.turret) {
        this._fq.copy(p.obj.quaternion).multiply(W.frame);
        const pivot = this._p.copy(W.mount.pos).applyMatrix4(p.obj.matrixWorld);
        const want = this._v.subVectors(aimAt, pivot).normalize();
        const err = aimTurret(W.aim, this._fq, want, W.mount.data.arc, W.mount.data.turn * 0.8, dt, W.mount.head);
        if (W.cd > 0 || err > 0.06 || pivot.distanceTo(tgtPos) > range) continue;
        turretMuzzle(W.aim, this._fq, pivot, W.mount.data.muzzle || [0, 0, -1], muzzle, dir);
      } else {
        if (W.cd > 0) continue;
        muzzle.copy(W.mount.pos).applyMatrix4(p.obj.matrixWorld);
        dir.subVectors(aimAt, muzzle);
        const dd = dir.length(); dir.divideScalar(Math.max(dd, 1e-3));
        if (dd > range) continue;
        const need = w.kind === 'missile' ? p.R.ai.aim : p.R.ai.aim;
        if (fwd.dot(dir) < need) continue;
        if (w.kind === 'missile') dir.lerp(fwd, 0.6).normalize(); // missiles leave along the rack, then turn
      }
      if (w.kind !== 'missile' && d.spread) dir.addScaledVector(this._v.randomDirection(), d.spread).normalize();
      const target = p.target === 'outpost' ? { pos: tgtPos.clone(), vel: new THREE.Vector3(), dead: false } : combat.playerTarget;
      pr.spawn(d.weapon, OWNER.enemy, muzzle, dir, {
        damage: d.damage, speed: d.speed, splash: d.splash, turn: d.turn, color: d.color, src: p,
        target: w.kind === 'missile' ? target : null, inherit: w.kind === 'missile' ? p.vel : null,
        life: w.kind === 'missile' ? undefined : range / speed,
      });
      if (d.salvo && (W.salvo = (W.salvo || 0) + 1) < d.salvo) W.cd = 0.3;
      else { W.salvo = 0; W.cd = (1 / d.rate) * rnd(0.85, 1.15); }
      if (near) fx.flash(muzzle, d.color, w.kind === 'missile' ? 6 : 3.5, 0.07);
      combat.play(w.kind === 'missile' ? (w === WEAPONS.torpedo ? 'torpedo' : 'missile') : w.kind === 'flak' ? 'flak' : 'enemy', muzzle, w.kind === 'bolt' ? 0.6 : 0.8);
      if (w === WEAPONS.torpedo) {
        p.state = 'break'; p.stateT = rnd(2.5, 3.5);
        p.breakDir = new THREE.Vector3().crossVectors(dir, UP).normalize().multiplyScalar(p.side).addScaledVector(dir, -0.4).normalize();
        if (p.target === 'outpost') g.outpost?.warn?.();
      }
      if (w.kind === 'missile' && p.target !== 'outpost') combat.onIncoming?.(p, w);
    }
  }

  // ---------- damage ----------
  // Called by the projectile system for every hit on a raider.
  hitEnemy(p, point, dmg, opts) {
    if (p.dead || p.dying > 0) return;
    p.lastHit = this.t;
    opts.shieldHit = false;
    p.runtime.hit(point, dmg, opts);
    // a dogfighter under fire sometimes breaks off (at most a coin flip per second)
    if (p.state === 'attack' && p.R.ai.kind === 'dogfight' && this.t - (p.lastBreak || 0) > 1) {
      p.lastBreak = this.t;
      if (Math.random() < 0.35) { p.state = 'break'; p.stateT = rnd(0.8, 1.4); p.breakDir = new THREE.Vector3().randomDirection(); }
    }
    // continuous beams hit every frame: show their impacts a few times a second only
    if (!opts.beam || this.t - (p.lastFx || 0) > 0.12) {
      p.lastFx = this.t;
      if (opts.shieldHit) {
        if (this.t - (p.lastBubble || 0) > 0.1) { p.lastBubble = this.t; fx.bubble(p.obj, point, p.R.stats.radius * 1.15, '#ff7a5a'); }
        combat.play('shield', point, 0.7);
      } else {
        this._c.setRGB(3, 1.4, 0.5);
        for (let k = 0; k < 6; k++) this.particles.emit(point, this._a.randomDirection().multiplyScalar(40).add(p.vel), this._c, 1.5, 0.35, 3);
        fx.flash(point, '#ffb070', 3 + Math.min(10, dmg * 0.15), 0.1);
        combat.play('hit', point, 0.8);
      }
    }
    combat.onEnemyHit?.(p, dmg, opts);
  }

  // Nearest raider hit by the ray, within range of `from`. ray: a Raycaster or a Ray.
  raycast(ray, from, range) {
    const r = ray.ray || ray;
    let best = null;
    for (const p of this.list) {
      if (p.dead || p.dying > 0) continue;
      const rad = p.runtime.radius;
      if (p.pos.distanceTo(from) > range + rad) continue;
      this._sphere.set(p.pos, rad);
      const pt = r.intersectSphere(this._sphere, new THREE.Vector3());
      if (!pt) continue;
      const d = pt.distanceTo(r.origin);
      if (!best || d < best.distance) best = { pirate: p, point: pt, distance: d };
    }
    return best;
  }

  // Energy damage at the raider's centre. Returns true when the raider is destroyed.
  damage(p, dmg) {
    this.hitEnemy(p, p.pos.clone(), dmg, { type: 'energy', source: 'player' });
    return p.dead;
  }

  kill(p) {
    if (p.dead) return;
    p.dead = true;
    if (p.R.boss) { p.dying = 2.2; p.dyingT = 0; fx.explosion(p.pos, 2, '#ff8a3a'); combat.play('bigExplosion', p.pos, 1); }
    else this.breakApart(p);
    this.onKill?.(p);
  }
  updateDying(p, dt) {
    p.dying -= dt; p.dyingT -= dt;
    p.pos.addScaledVector(p.vel, dt); p.vel.multiplyScalar(Math.exp(-0.5 * dt));
    p.obj.rotateZ(dt * 0.15);
    if (p.dyingT <= 0) {
      p.dyingT = rnd(0.12, 0.3);
      const at = this._a.randomDirection().multiplyScalar(p.R.stats.radius * rnd(0.2, 0.7)).add(p.pos);
      this.explode(at, p.vel, rnd(0.6, 1.2), true);
    }
    if (p.dying <= 0) { p.dying = 0; this.breakApart(p); }
  }
  breakApart(p) {
    const big = p.R.stats.radius / 10;
    this.explode(p.pos, p.vel, Math.min(3, Math.max(1, big * 0.8)));
    if (p.R.boss) { fx.nova(p.pos, 260, 1.3, '#ff7a3a'); combat.play('nova', p.pos, 0.8); }
    this.dropLoot(p.pos, p.role);
    // break the hull into its sections (and turrets) as tumbling, burning debris
    p.obj.updateMatrixWorld();
    const parts = [...p.obj.children];
    for (const child of parts) {
      const sec = p.sections.find(s => s.obj === child);
      const center = sec ? sec.center.clone() : child.position.clone();
      const pivot = new THREE.Group();
      pivot.position.copy(center).applyMatrix4(p.obj.matrixWorld);
      pivot.quaternion.copy(p.obj.quaternion); pivot.scale.copy(p.obj.scale);
      child.position.sub(center);
      pivot.add(child);
      this.scene.add(pivot);
      const out = this._a.subVectors(pivot.position, p.pos);
      if (out.lengthSq() < 1e-4) out.randomDirection();
      out.normalize();
      this.debris.push({
        obj: pivot, vel: p.vel.clone().multiplyScalar(0.5).addScaledVector(out, rnd(8, 30) * Math.sqrt(big)).addScaledVector(this._b.randomDirection(), 6),
        axis: new THREE.Vector3().randomDirection(), spin: rnd(0.4, 2.2) / Math.sqrt(big), life: rnd(5, 8) * (p.R.boss ? 1.6 : 1), max: 0, burn: Math.random() < 0.7, size: big, base: pivot.scale.x,
      });
      this.debris[this.debris.length - 1].max = this.debris[this.debris.length - 1].life;
    }
    this.remove(p);
  }
  updateDebris(dt) {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life -= dt;
      if (d.life <= 0) { this.scene.remove(d.obj); this.debris.splice(i, 1); continue; }
      d.obj.position.addScaledVector(d.vel, dt);
      d.obj.rotateOnAxis(d.axis, d.spin * dt);
      const fade = Math.min(1, d.life / 1.5);
      d.obj.scale.setScalar(fade * d.base);
      if (d.burn && Math.random() < 0.5 * fade) {
        const hot = d.life > d.max - 2;
        this._c.setRGB(hot ? 2.6 : 0.5, hot ? 1.1 : 0.45, hot ? 0.3 : 0.4);
        this.particles.emit(d.obj.position, this._a.randomDirection().multiplyScalar(4), this._c, (hot ? 2.2 : 3) * Math.sqrt(d.size), hot ? 0.6 : 1.4, 1);
      }
    }
  }

  explode(pos, vel, scale = 1, quiet = false) {
    const c = this._c;
    for (let k = 0; k < 90 * scale; k++) {
      const hot = Math.random();
      c.setRGB(3 + hot * 2, 1 + hot * 1.4, 0.3 + hot * 0.4);
      this.particles.emit(pos, this._a.randomDirection().multiplyScalar((20 + Math.random() * 90) * scale).addScaledVector(vel, 0.5), c, (2 + Math.random() * 3) * scale, 0.5 + Math.random() * 0.9, 1.6);
    }
    fx.explosion(pos, scale);
    fx.flash(pos, '#ffb060', 20 * scale, 0.25);
    if (!quiet) { this.sfx.boom?.(0.45 * Math.min(scale, 2)); if (combat.ship && combat.ship.pos.distanceTo(pos) < 400) combat.shake?.(0.35 * scale); }
  }

  // ---------- salvage ----------
  dropLoot(pos, role = 'interceptor') {
    const l = rollLoot(role, this.weaponParts);
    const obj = new THREE.Group();
    obj.add(new THREE.Mesh(POD.geo, l.part ? POD.rare : POD.mat));
    obj.add(new THREE.Mesh(POD.ring, l.part ? POD.rareRing : POD.ringMat));
    if (l.part) obj.scale.setScalar(1.4);
    obj.position.copy(pos);
    this.scene.add(obj);
    // first version's fields: one ore amount, kept for older loot handlers
    const ore = Object.keys(l.items).find(k => ORE_IDS.includes(k)) || ORE_IDS[0];
    this.loot.push({ obj, life: 120, credits: l.credits, items: l.items, part: l.part, ore, amount: l.items[ore] || 0, role });
  }
  updateLoot(dt, g) {
    const { ship } = g;
    for (let i = this.loot.length - 1; i >= 0; i--) {
      const l = this.loot[i];
      l.life -= dt;
      l.obj.rotation.y += dt * 1.6; l.obj.children[1].rotation.x += dt * 2.2;
      const d = l.obj.position.distanceTo(ship.pos);
      if (d < 110 && g.canBeHit) l.obj.position.lerp(ship.pos, 1 - Math.exp(-(2.5 * (1 - d / 110) + 0.3) * dt));
      if (d < 14 && g.canBeHit) { g.onLoot(l); this.scene.remove(l.obj); this.loot.splice(i, 1); continue; }
      if (l.life <= 0) { this.scene.remove(l.obj); this.loot.splice(i, 1); }
    }
  }

  // Contacts for radar and target cycling.
  contacts() { return this.list.filter(p => !p.dead && !p.dying); }
}
