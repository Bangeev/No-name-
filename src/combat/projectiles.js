// Pooled projectiles for every ship: bolts, tracers, missiles, torpedoes, flak shells and nova orbs.
// Struct-of-arrays storage, no allocation per shot, drawn with two InstancedMeshes (glow + missile bodies).
// Hits are swept segment tests: ships through ShipRuntime.raycast (sphere broad phase first),
// asteroids through a coarse spatial grid, and ordnance (missiles, torpedoes) as small spheres.
import * as THREE from 'three';
import { WEAPONS, WEAPON_IDS } from './defs.js';
import { fx } from '../fx.js';
import { quality } from '../quality.js';
import { ORES } from '../asteroids.js';

export const OWNER = { player: 0, enemy: 1, remote: 2 };
const MAX = 640;
const Z = new THREE.Vector3(0, 0, 1);
const WI = Object.fromEntries(WEAPON_IDS.map((k, i) => [k, i]));
const KIND = WEAPON_IDS.map(k => WEAPONS[k].kind);

// ---------- glow shader: soft additive ellipsoids with a white-hot core ----------
const glowVert = /* glsl */`
varying vec3 vC; varying float vF;
void main(){
  #ifdef USE_INSTANCING_COLOR
  vC = instanceColor;
  #else
  vC = vec3(1.0);
  #endif
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  vec3 n = normalMatrix * mat3(instanceMatrix) * normal;
  float nl = length(n), vl = length(mv.xyz);
  vF = nl > 1e-6 && vl > 1e-6 ? abs(dot(n / nl, -mv.xyz / vl)) : 0.0; // never NaN: bloom turns NaN pixels into blocks
  gl_Position = projectionMatrix * mv;
}`;
const glowFrag = /* glsl */`
varying vec3 vC; varying float vF;
void main(){
  float core = pow(vF, 6.0), body = pow(vF, 1.6);
  gl_FragColor = vec4(min(vC * body * 1.1 + vec3(1.0, 0.98, 0.95) * core * 1.6 * min(1.0, dot(vC, vec3(0.3))), vec3(16.0)), 1.0);
}`;

// Missile body: a slim dart with four tail fins, nose toward +Z (aligned to velocity at draw time).
function missileGeo() {
  const parts = [
    new THREE.CylinderGeometry(0.22, 0.22, 2.2, 8).rotateX(Math.PI / 2),
    new THREE.ConeGeometry(0.22, 0.8, 8).rotateX(Math.PI / 2).translate(0, 0, 1.5),
    ...[0, 1, 2, 3].map(i => new THREE.BoxGeometry(0.05, 0.6, 0.55).translate(0, 0.3, -0.85).rotateZ(i * Math.PI / 2)),
  ].map(g => { const n = g.toNonIndexed(); n.deleteAttribute('uv'); return n; });
  const pos = [], nrm = [];
  for (const g of parts) { pos.push(...g.attributes.position.array); nrm.push(...g.attributes.normal.array); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return g;
}

// Asteroids hashed into 128 m cells, rebuilt twice a second around the player.
class RockGrid {
  constructor() { this.cells = new Map(); this.S = 128; this.at = -1; }
  key(x, y, z) { return ((x + 4096) * 8192 + (y + 4096)) * 8192 + (z + 4096); }
  rebuild(field, center, R) {
    this.cells.clear();
    if (!field) return;
    const S = this.S;
    for (const ch of field.chunks.values()) {
      if (ch.center.distanceTo(center) > R + 1100) continue;
      for (const it of ch.items) {
        if (it.dead || it.pos.distanceTo(center) > R + it.r) continue;
        const r = it.r;
        const x0 = Math.floor((it.pos.x - r) / S), x1 = Math.floor((it.pos.x + r) / S);
        const y0 = Math.floor((it.pos.y - r) / S), y1 = Math.floor((it.pos.y + r) / S);
        const z0 = Math.floor((it.pos.z - r) / S), z1 = Math.floor((it.pos.z + r) / S);
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
          const k = this.key(x, y, z);
          let c = this.cells.get(k);
          if (!c) this.cells.set(k, c = []);
          c.push(it);
        }
      }
    }
  }
  // Calls fn(item) for rocks in the cells touched by the box around a..b (b may equal a), each once.
  query(a, b, pad, fn) {
    const S = this.S;
    const x0 = Math.floor((Math.min(a.x, b.x) - pad) / S), x1 = Math.floor((Math.max(a.x, b.x) + pad) / S);
    const y0 = Math.floor((Math.min(a.y, b.y) - pad) / S), y1 = Math.floor((Math.max(a.y, b.y) + pad) / S);
    const z0 = Math.floor((Math.min(a.z, b.z) - pad) / S), z1 = Math.floor((Math.max(a.z, b.z) + pad) / S);
    const stamp = ++this.at;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const c = this.cells.get(this.key(x, y, z));
      if (!c) continue;
      for (const it of c) { if (it._q === stamp || it.dead) continue; it._q = stamp; if (fn(it) === false) return; }
    }
  }
}
// Visible radius of a partly mined rock (the mesh shrinks as it loses hp).
export const rockRadius = it => it.r * (0.35 + 0.65 * it.hp / it.maxHp) * 0.8;

// Segment-sphere: distance along the unit direction d from s to the first touch, or -1.
const _m = new THREE.Vector3();
function segSphere(s, d, len, c, r) {
  _m.subVectors(s, c);
  const b = _m.dot(d), cc = _m.lengthSq() - r * r;
  if (cc > 0 && b > 0) return -1;
  const disc = b * b - cc;
  if (disc < 0) return -1;
  const t = Math.max(0, -b - Math.sqrt(disc));
  return t <= len ? t : -1;
}

export class Projectiles {
  /**
   * world: { particles, play(type,pos,vol), enemies(), hitEnemy(p, point, dmg, opts), player(), playerVel,
   *   remotes(), friendlyFire, rockHit(it, dmg, point), enemyBlast(point, radius, dmg), field() }
   */
  constructor(scene, world) {
    this.world = world;
    const F = n => new Float32Array(n);
    this.px = F(MAX); this.py = F(MAX); this.pz = F(MAX);
    this.vx = F(MAX); this.vy = F(MAX); this.vz = F(MAX);
    this.life = F(MAX); this.age = F(MAX); this.dmg = F(MAX); this.hp = F(MAX);
    this.speed = F(MAX); this.accel = F(MAX); this.turn = F(MAX); this.splash = F(MAX);
    this.w = new Uint8Array(MAX); this.own = new Uint8Array(MAX); this.on = new Uint8Array(MAX);
    this.sw = F(MAX); this.sl = F(MAX);
    this.col = Array.from({ length: MAX }, () => new THREE.Color());
    this.tgt = new Array(MAX).fill(null);
    this.src = new Array(MAX).fill(null);
    this.free = []; for (let i = MAX - 1; i >= 0; i--) this.free.push(i);
    this.hi = 0;
    this.grid = new RockGrid(); this.gridT = 0;
    // render
    const glowMat = new THREE.ShaderMaterial({ vertexShader: glowVert, fragmentShader: glowFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.glow = new THREE.InstancedMesh(new THREE.SphereGeometry(0.5, 12, 8), glowMat, MAX * 2);
    this.glow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.glow.setColorAt(0, new THREE.Color()); this.glow.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.glow.frustumCulled = false; this.glow.count = 0; this.glow.renderOrder = 9;
    this.body = new THREE.InstancedMesh(missileGeo(), new THREE.MeshStandardMaterial({ color: '#59606b', metalness: 0.8, roughness: 0.35 }), 96);
    this.body.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.body.frustumCulled = false; this.body.count = 0;
    scene.add(this.glow, this.body);
    // scratch
    this._s = new THREE.Vector3(); this._e = new THREE.Vector3(); this._d = new THREE.Vector3(); this._p = new THREE.Vector3();
    this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._q = new THREE.Quaternion(); this._mx = new THREE.Matrix4();
    this._sc = new THREE.Vector3(); this._c = new THREE.Color(); this._ray = new THREE.Ray();
    this.ord = []; // indices of live ordnance (shootable)
  }

  // Fire a projectile. o: { damage, speed, life, target, color, size:[w,l], src, fuse }
  spawn(weapon, owner, origin, dir, o = {}) {
    const w = WEAPONS[weapon];
    if (!w || !this.free.length) return -1;
    const i = this.free.pop();
    this.hi = Math.max(this.hi, i + 1);
    const sp = o.speed ?? w.speed;
    const guided = w.kind === 'missile' || w.kind === 'nova';
    const v0 = guided ? (w.kind === 'nova' ? sp : sp * 0.35) : sp;
    this.px[i] = origin.x; this.py[i] = origin.y; this.pz[i] = origin.z;
    this.vx[i] = dir.x * v0 + (o.inherit?.x || 0); this.vy[i] = dir.y * v0 + (o.inherit?.y || 0); this.vz[i] = dir.z * v0 + (o.inherit?.z || 0);
    this.speed[i] = sp; this.accel[i] = w.accel || 0; this.turn[i] = o.turn ?? w.turn ?? 0;
    this.life[i] = o.life ?? w.life ?? (w.range / sp); this.age[i] = 0;
    this.dmg[i] = o.damage ?? w.damage; this.hp[i] = w.hp || 0; this.splash[i] = o.splash ?? w.splash ?? 0;
    this.w[i] = WI[weapon]; this.own[i] = owner; this.on[i] = 1;
    const size = o.size || w.size || [0.5, 6];
    this.sw[i] = size[0]; this.sl[i] = size[1];
    this.col[i].set(o.color || w.color).multiplyScalar(owner === OWNER.enemy ? 2.6 : 2.2);
    this.tgt[i] = o.target || null; this.src[i] = o.src || null;
    return i;
  }
  kill(i) { if (!this.on[i]) return; this.on[i] = 0; this.tgt[i] = this.src[i] = null; this.free.push(i); }
  clear() { for (let i = 0; i < this.hi; i++) this.kill(i); this.hi = 0; }
  get active() { let n = 0; for (let i = 0; i < this.hi; i++) n += this.on[i]; return n; }

  // Nearest live hostile ordnance to p within r, for point defense. owner: the defender.
  nearestOrdnance(p, r, owner) {
    let best = -1, bd = r * r;
    for (const i of this.ord) {
      if (!this.on[i] || this.own[i] === owner || this.own[i] === OWNER.remote) continue;
      const dx = this.px[i] - p.x, dy = this.py[i] - p.y, dz = this.pz[i] - p.z, d = dx * dx + dy * dy + dz * dz;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  ordPos(i, out) { return out.set(this.px[i], this.py[i], this.pz[i]); }
  ordVel(i, out) { return out.set(this.vx[i], this.vy[i], this.vz[i]); }

  update(dt, t, center) {
    const W = this.world;
    if ((this.gridT -= dt) <= 0) { this.gridT = 0.5; this.grid.rebuild(W.field(), center, 2200); }
    this.ord.length = 0;
    for (let i = 0; i < this.hi; i++) if (this.on[i] && this.hp[i] > 0) this.ord.push(i);
    const { _s: s, _e: e, _d: d, _a: a } = this;
    const q = quality.level;
    for (let i = 0; i < this.hi; i++) {
      if (!this.on[i]) continue;
      const wk = KIND[this.w[i]];
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        if (wk === 'missile' || wk === 'flak' || wk === 'nova') { this.detonate(i, s.set(this.px[i], this.py[i], this.pz[i])); }
        else this.kill(i);
        continue;
      }
      // guidance
      if ((wk === 'missile' || wk === 'nova') && this.speed[i] > 0) { this.steer(i, dt, wk); if (!this.on[i]) continue; }
      s.set(this.px[i], this.py[i], this.pz[i]);
      this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
      e.set(this.px[i], this.py[i], this.pz[i]);
      d.subVectors(e, s);
      const len = d.length();
      if (len < 1e-6) continue;
      d.divideScalar(len);
      // trails
      if (wk === 'missile' && (q > 0 || (i & 1))) {
        const big = this.splash[i] > 20;
        this._c.setRGB(0.9, 0.45, 0.15).multiplyScalar(big ? 1.4 : 1);
        W.particles.emit(s, a.copy(d).multiplyScalar(-30), this._c, big ? 3 : 1.6, big ? 0.9 : 0.5, 1.2);
        if (q >= 2) W.particles.emit(s, a.randomDirection().multiplyScalar(3), this._c.setRGB(0.25, 0.25, 0.28), big ? 4 : 2.4, 1.6, 0.6);
      } else if (wk === 'nova') {
        for (let k = 0; k < 3; k++) W.particles.emit(e, a.randomDirection().multiplyScalar(25), this._c.set('#a98bff').multiplyScalar(3), 3, 0.6, 1);
      }
      if (this.collide(i, s, e, d, len, wk)) continue;
    }
    this.draw(t);
  }

  steer(i, dt, wk) {
    const tg = this.tgt[i], a = this._a, v = this._b.set(this.vx[i], this.vy[i], this.vz[i]);
    let sp = v.length();
    const dir = a.copy(v).divideScalar(Math.max(sp, 1e-6));
    if (tg && !tg.dead && this.age[i] > 0.25) {
      const p = this._p.set(this.px[i], this.py[i], this.pz[i]);
      const dist = p.distanceTo(tg.pos);
      const lead = Math.min(2.5, dist / Math.max(sp, 60)) * 0.8;
      const aim = this._e.copy(tg.pos);
      if (tg.vel) aim.addScaledVector(tg.vel, lead);
      aim.sub(p).normalize();
      const ang = dir.angleTo(aim), maxA = this.turn[i] * dt;
      if (ang > 1e-4) {
        const k = Math.min(1, maxA / ang);
        dir.lerp(aim, k).normalize();
      }
      // proximity fuse
      if (dist < (wk === 'nova' ? 40 : this.splash[i] > 20 ? 12 : 6)) { this.detonate(i, p); return; }
    }
    if (wk === 'missile') sp = Math.min(this.speed[i], sp + this.accel[i] * dt);
    this.vx[i] = dir.x * sp; this.vy[i] = dir.y * sp; this.vz[i] = dir.z * sp;
  }

  // Swept hit test of one projectile; returns true when it was consumed.
  collide(i, s, e, d, len, wk) {
    const W = this.world, own = this.own[i];
    let best = len + 1, kind = 0, hitObj = null, hitOrd = -1;
    const flak = wk === 'flak';
    const fuse = flak ? 9 : 0;
    // ships
    if (own === OWNER.player) {
      for (const p of W.enemies()) {
        if (p.dead) continue;
        const r = p.runtime.radius + fuse;
        const tt = segSphere(s, d, best, p.pos, r);
        if (tt < 0) continue;
        if (flak) { best = tt; kind = 1; hitObj = p; continue; }
        this._ray.set(s, d);
        const h = p.runtime.raycast(this._ray, len);
        if (h && h.distance < best) { best = h.distance; kind = 1; hitObj = p; }
      }
      if (W.friendlyFire) for (const r of W.remotes()) {
        const tt = segSphere(s, d, best, r.pos, r.r);
        if (tt >= 0) { best = tt; kind = 4; hitObj = r; }
      }
    } else {
      const pl = (own === OWNER.enemy || W.friendlyFire) ? W.player() : null;
      if (pl) {
        const tt = segSphere(s, d, best, pl.group.position, pl.radius + fuse);
        if (tt >= 0) {
          this._ray.set(s, d);
          const h = flak ? { distance: tt } : pl.raycast(this._ray, len);
          if (h && h.distance < best) { best = h.distance; kind = 2; hitObj = pl; }
        }
      }
    }
    // ordnance (missiles and torpedoes can be shot down by the other side)
    if (own !== OWNER.remote && this.ord.length) {
      for (const j of this.ord) {
        if (j === i || !this.on[j] || this.own[j] === own || this.own[j] === OWNER.remote) continue;
        const tt = segSphere(s, d, best, this._p.set(this.px[j], this.py[j], this.pz[j]), (this.splash[j] > 20 ? 4.5 : 2.5) + fuse);
        if (tt >= 0) { best = tt; kind = 3; hitOrd = j; }
      }
    }
    // rocks
    if (!flak || best > len) {
      this.grid.query(s, e, 0, it => {
        const tt = segSphere(s, d, best, it.pos, rockRadius(it));
        if (tt >= 0) { best = tt; kind = 5; hitObj = it; }
      });
    }
    if (!kind) return false;
    const pt = this._p.copy(s).addScaledVector(d, best);
    if (wk === 'missile' || wk === 'flak' || wk === 'nova' || (this.splash[i] > 0)) {
      if (kind === 3) { this.hp[hitOrd] -= this.dmg[i]; if (this.hp[hitOrd] <= 0) this.detonate(hitOrd, this._e.set(this.px[hitOrd], this.py[hitOrd], this.pz[hitOrd])); }
      this.detonate(i, pt, kind === 1 ? hitObj : null);
      return true;
    }
    const dmg = this.dmg[i], w = WEAPONS[WEAPON_IDS[this.w[i]]];
    const opts = { type: w.type, dir: d.clone(), source: own === OWNER.player ? 'player' : own === OWNER.enemy ? this.src[i] || 'enemy' : 'friend' };
    switch (kind) {
      case 1: W.hitEnemy(hitObj, pt, dmg, opts); break;
      case 2: if (own === OWNER.enemy || own === OWNER.remote) hitObj.hit(pt, dmg, opts); this.spark(pt, d, 6); break;
      case 3: this.hp[hitOrd] -= dmg; this.spark(pt, d, 5); if (this.hp[hitOrd] <= 0) this.detonate(hitOrd, this._e.set(this.px[hitOrd], this.py[hitOrd], this.pz[hitOrd])); break;
      case 4: this.spark(pt, d, 5); break;
      case 5: this.spark(pt, d, 5, hitObj); if (own === OWNER.player) W.rockHit(hitObj, dmg * 0.35, pt); break;
    }
    this.kill(i);
    return true;
  }

  spark(pt, d, n, rock) {
    const W = this.world, c = this._c, a = this._a;
    if (rock) c.set(ORES[rock.type]?.color || '#c8b8a0').multiplyScalar(1.5); else c.setRGB(3, 1.6, 0.6);
    for (let k = 0; k < n; k++) W.particles.emit(pt, a.randomDirection().multiplyScalar(30 + Math.random() * 50).addScaledVector(d, -25), c, 1.2, 0.3, 3);
    fx.flash(pt, rock ? '#ffcf9a' : '#ffb070', 2.5, 0.08);
  }

  // Explosion at p (missiles, torpedoes, flak, plasma, nova). direct: an enemy that was hit outright.
  detonate(i, p, direct = null) {
    const W = this.world, own = this.own[i], w = WEAPONS[WEAPON_IDS[this.w[i]]];
    const pos = p.clone(), R = this.splash[i], dmg = this.dmg[i];
    const src = this.src[i];
    this.kill(i);
    if (w.kind === 'nova') { W.nova?.(pos.clone(), own, dmg, R); return; }
    // visuals
    const big = R >= 30, mid = R >= 12;
    if (w.kind === 'flak') {
      fx.flash(pos, '#ffe08a', 7, 0.12);
      for (let k = 0; k < 8; k++) W.particles.emit(pos, this._a.randomDirection().multiplyScalar(40 + Math.random() * 40), this._c.setRGB(3, 2.2, 1), 1.3, 0.3, 3);
    } else {
      // keep blasts right next to the camera from washing out the whole screen
      const near = Math.min(1, W.listener ? W.listener.distanceTo(pos) / 60 : 1);
      fx.explosion(pos, (big ? 1.2 : mid ? 0.6 : 0.3) * (0.35 + 0.65 * near), w.color);
      fx.flash(pos, w.color, (big ? 20 : mid ? 11 : 7) * (0.4 + 0.6 * near), big ? 0.3 : 0.16);
      const n = big ? 60 : mid ? 26 : 12;
      for (let k = 0; k < n; k++) {
        const hot = Math.random();
        this._c.set(w.color).multiplyScalar(2 + hot * 2);
        W.particles.emit(pos, this._a.randomDirection().multiplyScalar((20 + Math.random() * 60) * (big ? 1.8 : 1)), this._c, (1.5 + Math.random() * 2) * (big ? 2 : 1), 0.4 + Math.random() * 0.6, 1.8);
      }
      W.play(big ? 'bigExplosion' : 'explosion', pos, big ? 1 : mid ? 0.6 : 0.35);
    }
    const opts = { type: w.type, radius: R, source: own === OWNER.player ? 'player' : own === OWNER.enemy ? src || 'enemy' : 'friend' };
    // area damage: full at the centre, 35% at the edge
    const fall = (dist, r) => dist > r ? 0 : 1 - 0.65 * dist / Math.max(r, 1e-3);
    if (own === OWNER.player) {
      for (const e of [...W.enemies()]) {
        if (e.dead) continue;
        const dist = Math.max(0, e.pos.distanceTo(pos) - e.runtime.radius);
        const k = e === direct ? 1 : fall(dist, R);
        if (k > 0) W.hitEnemy(e, this._e.copy(pos).sub(e.pos).setLength(Math.min(e.runtime.radius, e.pos.distanceTo(pos))).add(e.pos), dmg * k, { ...opts });
      }
      if (R > 0) this.grid.query(pos, pos, R, it => {
        const dist = Math.max(0, it.pos.distanceTo(pos) - rockRadius(it));
        if (dist < R) W.rockHit(it, dmg * fall(dist, R) * 0.5, pos);
      });
    } else {
      const pl = (own === OWNER.enemy || W.friendlyFire) ? W.player() : null;
      if (pl) {
        const dist = Math.max(0, pl.group.position.distanceTo(pos) - pl.radius);
        const k = fall(dist, Math.max(R, 1));
        if (k > 0) pl.hit(this._e.copy(pos), dmg * k, opts);
      }
      if (own === OWNER.enemy && R > 0) W.enemyBlast?.(pos, R, dmg);
    }
    // blasts take out nearby ordnance of the other side (chain reactions)
    if (R > 0 && own !== OWNER.remote) {
      for (const j of this.ord) {
        if (!this.on[j] || this.own[j] === own || this.own[j] === OWNER.remote) continue;
        if (this._a.set(this.px[j], this.py[j], this.pz[j]).distanceTo(pos) < R) { this.hp[j] -= dmg; if (this.hp[j] <= 0) this.detonate(j, this._a.clone()); }
      }
    }
  }

  draw(t) {
    const G = this.glow, B = this.body, m = this._mx, q = this._q, sc = this._sc, d = this._d, p = this._p;
    let gi = 0, bi = 0;
    for (let i = 0; i < this.hi; i++) {
      if (!this.on[i]) continue;
      const wk = KIND[this.w[i]];
      d.set(this.vx[i], this.vy[i], this.vz[i]);
      const sp = d.length();
      if (sp > 1e-4) d.divideScalar(sp); else d.set(0, 0, 1);
      q.setFromUnitVectors(Z, d);
      p.set(this.px[i], this.py[i], this.pz[i]);
      const w = this.sw[i], l = this.sl[i];
      if (wk === 'missile') {
        const big = this.splash[i] > 20, k = big ? 2.2 : 1;
        if (bi < 96) { m.compose(p, q, sc.set(k, k, k)); B.setMatrixAt(bi++, m); }
        // exhaust flare behind the body
        const fl = (0.8 + 0.4 * Math.sin(t * 60 + i)) * k;
        m.compose(this._e.copy(p).addScaledVector(d, -1.6 * k), q, sc.set(fl * 0.9, fl * 0.9, fl * 2.6));
        G.setMatrixAt(gi, m); G.setColorAt(gi++, this.col[i]);
        if (big) { // torpedo warhead glow
          const pulse = 2.6 + Math.sin(t * 9 + i) * 0.5;
          m.compose(this._e.copy(p).addScaledVector(d, 1.2), q, sc.set(pulse, pulse, pulse * 1.2));
          G.setMatrixAt(gi, m); G.setColorAt(gi++, this.col[i]);
        }
      } else if (wk === 'nova') {
        const pulse = w * (1 + 0.15 * Math.sin(t * 14));
        m.compose(p, q, sc.set(pulse, pulse, pulse));
        G.setMatrixAt(gi, m); G.setColorAt(gi++, this.col[i]);
        m.compose(p, q, sc.set(pulse * 2.6, pulse * 2.6, pulse * 2.6));
        G.setMatrixAt(gi, m); G.setColorAt(gi++, this._c.copy(this.col[i]).multiplyScalar(0.25));
      } else {
        // bolts stretch in from the muzzle over their first few metres
        const grow = Math.max(0.08, Math.min(1, this.age[i] * sp / l));
        m.compose(p, q, sc.set(w, w, l * grow));
        G.setMatrixAt(gi, m); G.setColorAt(gi++, this.col[i]);
      }
    }
    G.count = gi; B.count = Math.min(bi, 96);
    G.instanceMatrix.needsUpdate = true; if (gi) G.instanceColor.needsUpdate = true;
    B.instanceMatrix.needsUpdate = true;
  }
}
