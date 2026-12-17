// Ship shields: one hull-fitted ellipsoid per ship, fed by shield parts and (for the player) by the shields
// power channel. Registers on ShipRuntime.shieldHooks, so ShipRuntime.hit() runs shields first.
//
// Capacity  max   = (sum stats.shield of live parts) * (1 + sum stats.shieldAmp); with no shield part, the
//                   runtime's stats.shieldMax (+ opts.bonus().max).
// Recharge  regen = (sum stats.shieldRegen, default 0.15 * stats.shield per generator) * (1 + 0.5 * amp), after
//                   DELAY s without hits. The player pays SHIELD_EU energy per point from the 'shields' channel and
//                   asks for regen * power.boost('shields'); what power grants is what recharges.
// Absorbing a hit of `dmg` (opts.type):
//   energy     cost 1.0, nothing bleeds through
//   kinetic    25 % bleeds through to the hull even while the shield holds; the rest costs 0.8 per point
//   explosive  cost 1.35 per point (the blast splashes over a wide area); point defense removes stats.pd of it
//   facing     omni: eff 1. front: hits on the front half eff up to 1.5 + 0.5*deflect, rear half down to 0.55.
//              rear: the mirror image. Shield cost = absorbed * typeCost / eff.
//   Once the cost exceeds what is left, the rest goes through, the shield collapses and reboots after
//   REBOOT / (1 + sum stats.reboot) s at 30 % charge.
import * as THREE from 'three';
import { quality } from '../quality.js';
import { hud } from '../ui/hud.js';
import { power } from './power.js';
import { createShieldMaterial, SHIELD_GEO, MAX_HITS } from './shield-material.js';
import '../parts/shields.js';

export const DAMAGE = {
  energy: { cost: 1.0, bleed: 0, spread: 1 },
  kinetic: { cost: 0.8, bleed: 0.25, spread: 0.8 },
  explosive: { cost: 1.35, bleed: 0, spread: 2.2 },
};
export const FACINGS = ['omni', 'front', 'rear'];
const DELAY = 3, REBOOT = 7, FLICKER = 1.2, SHIELD_EU = 0.6, HIT_LIFE = 0.9;
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _box = new THREE.Box3(), _m = new THREE.Matrix4(), _bb = new THREE.Box3();

const states = new Set();
const byRt = new WeakMap();
const listeners = new Set();
const emit = (type, s, data) => listeners.forEach(fn => { try { fn(type, s, data); } catch (e) { console.error(e); } });
let particles = null, time = 0;

class ShieldState {
  constructor(rt, opts) {
    this.rt = rt; this.opts = opts; this.player = !!opts.player;
    this.max = 0; this.value = 0; this.regen = 0; this.amp = 0; this.deflect = 0; this.pd = 0; this.rebootK = 0;
    this.broken = false; this.rebootT = 0; this.sinceHit = 99; this.facing = 'omni';
    this.collapse = 1; this.flicker = 0; this.faceGlow = 0; this.rad = 0; this.radT = 0;
    this.center = new THREE.Vector3(); this.radii = new THREE.Vector3(5, 3, 7);
    this.mat = createShieldMaterial(opts);
    this.mesh = new THREE.Mesh(SHIELD_GEO, this.mat);
    this.mesh.renderOrder = 13; this.mesh.visible = !!opts.idle; this.mesh.name = 'shield';
    this.mesh.raycast = () => {}; // never pickable
    this.mesh.frustumCulled = true;
    rt.group.add(this.mesh);
    this.hitIdx = 0; this.dirty = true; this.first = true; this.orphan = 0;
    this.hook = (point, dmg, o) => absorb(this, point, dmg, o || {});
    rt.shieldHooks ||= [];
    rt.shieldHooks.push(this.hook);
    this.offs = rt.on ? ['rebuilt', 'partDestroyed', 'detached'].map(ev => rt.on(ev, () => { this.dirty = true; })) : [];
  }
  configure() {
    const rt = this.rt;
    let max = 0, regen = 0, amp = 0, deflect = 0, pd = 0, reboot = 0, gens = 0;
    for (const p of rt.parts || []) {
      if (!p.alive) continue;
      const s = p.def?.stats || {};
      if (s.shield > 0) { max += s.shield; regen += s.shieldRegen ?? s.shield * 0.15; gens++; }
      else if (s.shieldRegen > 0) regen += s.shieldRegen;
      amp += s.shieldAmp || 0; deflect += s.deflect || 0; pd = Math.max(pd, s.pd || 0); reboot += s.reboot || 0;
    }
    if (!gens) { max = rt.stats?.shieldMax || 0; regen = rt.stats?.shieldRegen || 0; }
    const b = this.opts.bonus?.();
    if (b) { max += b.max || 0; regen += b.regen || 0; }
    max *= 1 + amp; regen *= 1 + amp * 0.5;
    const frac = this.first ? 1 : this.max > 0 ? this.value / this.max : 1;
    this.max = max; this.regen = regen; this.amp = amp; this.deflect = Math.min(deflect, 1.5); this.pd = Math.min(pd, 0.8); this.rebootK = reboot;
    this.value = Math.min(max, max * frac);
    this.first = false; this.dirty = false;
    this.fit();
  }
  // Fit the ellipsoid around the live parts' boxes (ship-local), or the group's mesh bounds when there are none.
  fit() {
    const rt = this.rt, c = this.center, r = this.radii;
    if (this.opts.radii) { c.copy(this.opts.center || _v.set(0, 0, 0)); r.copy(this.opts.radii); }
    else {
      _box.makeEmpty();
      const live = (rt.parts || []).filter(p => p.alive && p.center && p.half);
      for (const p of live) { _box.expandByPoint(_v.copy(p.center).sub(p.half)); _box.expandByPoint(_v.copy(p.center).add(p.half)); }
      if (_box.isEmpty()) groupBox(rt.group, this.mesh, _box);
      if (_box.isEmpty()) _box.setFromCenterAndSize(_v.set(0, 0, 0), _w.setScalar((rt.radius || 6) * 2));
      _box.getCenter(c);
      const h = _box.getSize(_w).multiplyScalar(0.5);
      const m = 1.2 + 0.08 * Math.max(h.x, h.y, h.z);
      r.set(h.x + m, h.y + m, h.z + m);
      r.lerp(_v.setScalar(Math.max(r.x, r.y, r.z)), 0.22);
      // grow until every part (corners pulled 15 % toward its centre) sits inside
      let s = 1;
      const pts = live.length ? live : [{ center: c, half: h }];
      for (const p of pts) for (let i = 0; i < 8; i++) {
        _v.set(i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1).multiply(p.half).multiplyScalar(0.85).add(p.center).sub(c).divide(r);
        s = Math.max(s, _v.length());
      }
      r.multiplyScalar(s);
    }
    this.mesh.position.copy(c);
    this.mesh.scale.copy(r);
    this.mat.uniforms.uRadii.value.copy(r);
  }
  dispose() {
    const i = this.rt.shieldHooks?.indexOf(this.hook);
    if (i >= 0) this.rt.shieldHooks.splice(i, 1);
    this.offs.forEach(f => f?.());
    this.mesh.removeFromParent();
    this.mat.dispose();
  }
}

function groupBox(group, skip, out) {
  group.updateMatrixWorld(true);
  _m.copy(group.matrixWorld).invert();
  group.traverse(o => {
    if (!o.isMesh || o === skip || !o.geometry || o.name === 'shield') return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    _bb.copy(o.geometry.boundingBox).applyMatrix4(new THREE.Matrix4().multiplyMatrices(_m, o.matrixWorld));
    out.union(_bb);
  });
}

// unit-sphere direction of a world point, in the shield's space
function localDir(s, point, out) {
  s.rt.group.updateMatrixWorld();
  s.rt.group.worldToLocal(out.copy(point)).sub(s.center).divide(s.radii);
  if (out.lengthSq() < 1e-8) out.set(0, 0, -1);
  return out.normalize();
}

function impact(s, dir, strength, spread, hot) {
  const u = s.mat.uniforms, n = quality.level === 0 ? 4 : MAX_HITS;
  // a fresh hit next to a young one (a beam held on the shield) refreshes it instead of using a new slot
  for (let i = 0; i < n; i++) {
    const h = u.uHits.value[i];
    if (h.w < 0.35 && dir.x * h.x + dir.y * h.y + dir.z * h.z > 0.985) {
      h.w = Math.min(h.w, 0.12);
      const p = u.uHitP.value[i]; p.x = Math.max(p.x * 0.9, strength); p.z = Math.max(p.z, hot);
      s.mesh.visible = true;
      return;
    }
  }
  const i = s.hitIdx % n; s.hitIdx = (s.hitIdx + 1) % n;
  u.uHits.value[i].set(dir.x, dir.y, dir.z, 0);
  u.uHitP.value[i].set(strength, spread, hot, 0);
  s.mesh.visible = true;
}

function facingEff(s, dir) {
  if (s.facing === 'omni') return 1;
  const f = s.facing === 'front' ? -dir.z : dir.z; // how much the hit comes from the favoured side, -1..1
  return f >= 0 ? 1 + (0.5 + 0.5 * s.deflect) * f : 1 + 0.45 * f;
}

function absorb(s, point, dmg, o) {
  if (!(dmg > 0)) return 0;
  if (s.dirty) s.configure();
  const type = DAMAGE[o.type] || DAMAGE.energy;
  const dir = localDir(s, point, _w);
  if (o.type === 'explosive' || o.missile) dmg *= 1 - s.pd;
  if (s.max <= 0 || s.broken || s.value <= 0.01) {
    if (s.max > 0) impact(s, dir, 0.45, 0.6, 1);
    return dmg;
  }
  s.sinceHit = 0;
  const bleed = dmg * type.bleed, toShield = dmg - bleed;
  const eff = facingEff(s, dir);
  const cost = toShield * type.cost / eff;
  let leak = bleed;
  if (cost <= s.value) s.value -= cost;
  else { leak += toShield * (1 - s.value / cost); s.value = 0; }
  const strength = THREE.MathUtils.clamp(0.55 + dmg / Math.max(8, s.max * 0.12), 0.55, 2.2) * (eff > 1.05 ? 1.15 : 1);
  impact(s, dir, strength, type.spread * (o.radius ? THREE.MathUtils.clamp(o.radius / 8, 1, 2.5) : 1), leak > 0 ? 0.6 : 0);
  emit('hit', s, { dmg, leak, type: o.type || 'energy', point });
  if (s.value <= 0) collapse(s, point);
  return leak;
}

function collapse(s, point) {
  s.broken = true; s.value = 0;
  s.rebootT = REBOOT / (1 + s.rebootK);
  s.collapse = 0; s.flicker = 0; s.mesh.visible = true;
  if (particles) {
    const c = new THREE.Color(), v = new THREE.Vector3(), p = new THREE.Vector3();
    s.rt.group.updateMatrixWorld();
    const n = quality.level === 0 ? 40 : 110;
    for (let i = 0; i < n; i++) {
      v.randomDirection();
      p.copy(v).multiply(s.radii).add(s.center).applyMatrix4(s.rt.group.matrixWorld);
      c.setRGB(0.6 + Math.random() * 0.8, 1.2 + Math.random(), 3);
      particles.emit(p, v.transformDirection(s.rt.group.matrixWorld).multiplyScalar(18 + Math.random() * 40), c, 0.45 + Math.random() * 0.7, 0.45 + Math.random() * 0.6, 2.2);
    }
  }
  if (s.player) hud.notice?.('Shields down! Rebooting…', 'warn');
  emit('collapse', s, { point });
}

function step(s, dt) {
  if (s.dirty) s.configure();
  if (s.mesh.parent !== s.rt.group) s.rt.group.add(s.mesh); // rebuilds may clear the group's children
  const u = s.mat.uniforms;
  s.sinceHit += dt;
  if (s.broken) {
    s.rebootT -= dt;
    s.flicker = s.rebootT < FLICKER ? 1 - Math.max(0, s.rebootT) / FLICKER : 0;
    if (s.rebootT <= 0) {
      s.broken = false; s.flicker = 0; s.value = s.max * 0.3; s.sinceHit = DELAY;
      impact(s, _w.set(0, 0, -1), 0.9, 2.6, 0);
      if (s.player) hud.notice?.('Shields back online');
      emit('reboot', s);
    }
  } else if (s.sinceHit > DELAY && s.value < s.max && s.regen > 0) {
    let add;
    if (s.player) add = power.draw('shields', s.regen * power.boost('shields') * dt * SHIELD_EU) / SHIELD_EU;
    else add = s.regen * dt;
    s.value = Math.min(s.max, s.value + add);
  }
  // radiation decays unless it is refreshed every frame by drain()
  s.radT -= dt; if (s.radT <= 0) s.rad = Math.max(0, s.rad - dt * 2);
  s.faceGlow = Math.max(0, s.faceGlow - dt * 0.8);
  if (s.collapse < 1) s.collapse = Math.min(1, s.collapse + dt / 1.3);
  // uniforms
  let any = false;
  const n = quality.level === 0 ? 4 : MAX_HITS;
  for (let i = 0; i < MAX_HITS; i++) {
    const h = u.uHits.value[i];
    if (h.w < 1) { h.w = i < n ? Math.min(1, h.w + dt / HIT_LIFE) : 1; any = any || h.w < 1; }
  }
  const load = s.max > 0 ? 1 - s.value / s.max : 1;
  u.uLoad.value = load * load * (3 - 2 * load);
  u.uTime.value = time;
  u.uCollapse.value = s.collapse;
  u.uFlicker.value = s.flicker;
  u.uFaceAmt.value = s.faceGlow * (s.facing === 'omni' ? 0 : 1);
  u.uFacing.value.set(0, 0, s.facing === 'rear' ? 1 : -1);
  u.uRad.value = s.rad;
  s.mesh.visible = s.max > 0 && (any || s.collapse < 1 || s.flicker > 0 || s.faceGlow > 0.01 || s.rad > 0.02 || !!s.opts.idle);
}

export const shields = {
  // Optional: particles (Particles from particles.js) for collapse sparks.
  init(opts = {}) { particles = opts.particles || null; return this; },
  // Give a ShipRuntime a shield. opts: { player, bonus: () => ({max, regen}), idle, radii, center, cell, colA, colB }.
  attach(rt, opts = {}) {
    let s = byRt.get(rt);
    if (s) return s;
    s = new ShieldState(rt, opts);
    byRt.set(rt, s); states.add(s); // configured lazily on first use, so stats getters may wait for the game state
    return s;
  },
  detach(rt) { const s = byRt.get(rt); if (!s) return; s.dispose(); states.delete(s); byRt.delete(rt); },
  get(rt) { return byRt.get(rt) || null; },
  // Damage through the shield only (no hull): returns what got through.
  absorb(rt, point, dmg, opts = {}) { const s = byRt.get(rt); return s ? absorb(s, point, dmg, opts) : dmg; },
  // Shield-only drain (radiation, ion fields). rad 0..1 also paints the radiation crawl.
  drain(rt, amount, rad = 0) {
    const s = byRt.get(rt); if (!s || s.max <= 0) return;
    s.rad = Math.max(s.rad, rad); s.radT = 0.25;
    if (s.broken || amount <= 0) return;
    s.value = Math.max(0, s.value - amount);
    if (amount > s.regen * 0.02) s.sinceHit = Math.min(s.sinceHit, DELAY - 0.6);
    if (s.value <= 0) collapse(s, null);
  },
  refill(rt) { const s = byRt.get(rt); if (!s) return; if (s.dirty) s.configure(); s.broken = false; s.flicker = 0; s.collapse = 1; s.value = s.max; s.sinceHit = 99; },
  // Re-read parts and refit the ellipsoid (after a rebuild that does not emit 'rebuilt').
  refit(rt) { const s = byRt.get(rt); if (s) s.dirty = true; },
  setFacing(rt, f) {
    const s = byRt.get(rt); if (!s || !FACINGS.includes(f)) return;
    if (s.facing !== f) { s.facing = f; s.faceGlow = f === 'omni' ? 0 : 1; emit('facing', s, f); }
    if (f === 'omni' && s.max > 0) impact(s, _w.set(0, 1, 0), 0.4, 3, 0);
  },
  cycleFacing(rt) { const s = byRt.get(rt); if (!s) return null; this.setFacing(rt, FACINGS[(FACINGS.indexOf(s.facing) + 1) % 3]); return s.facing; },
  // { value, max, frac, broken, rebootIn, facing, regen }
  state(rt) {
    const s = byRt.get(rt);
    if (!s) return { value: 0, max: 0, frac: 0, broken: false, rebootIn: 0, facing: 'omni', regen: 0 };
    if (s.dirty) s.configure();
    return { value: s.value, max: s.max, frac: s.max > 0 ? s.value / s.max : 0, broken: s.broken, rebootIn: Math.max(0, s.rebootT), facing: s.facing, regen: s.regen };
  },
  // World point on the shield surface in the direction of `from` (for hit points of bolts that report a start).
  surfacePoint(rt, from, out = new THREE.Vector3()) {
    const s = byRt.get(rt);
    if (!s) return out.copy(rt.group.position);
    localDir(s, from, out).multiply(s.radii).add(s.center);
    return out.applyMatrix4(s.rt.group.matrixWorld);
  },
  // Segment test against the shield ellipsoid: returns the world entry point or null.
  intersectSegment(rt, a, b, out = new THREE.Vector3()) {
    const s = byRt.get(rt); if (!s || s.max <= 0 || s.broken) return null;
    s.rt.group.updateMatrixWorld();
    _m.copy(s.rt.group.matrixWorld).invert();
    const p = _v.copy(a).applyMatrix4(_m).sub(s.center).divide(s.radii);
    const q = _w.copy(b).applyMatrix4(_m).sub(s.center).divide(s.radii).sub(p);
    const A = q.dot(q), B = 2 * p.dot(q), C = p.dot(p) - 1;
    const D = B * B - 4 * A * C;
    if (A < 1e-9 || D < 0 || C < 0) return null; // C < 0: segment starts inside
    const t = (-B - Math.sqrt(D)) / (2 * A);
    if (t < 0 || t > 1) return null;
    return out.copy(q).multiplyScalar(t).add(p).multiply(s.radii).add(s.center).applyMatrix4(s.rt.group.matrixWorld);
  },
  // Call once per frame.
  update(dt) {
    time += dt;
    for (const s of states) {
      // a ship removed from the scene for a while (destroyed raider) lets go of its shield
      if (!s.opts.persistent && !s.rt.group.parent) { if ((s.orphan += dt) > 1) { this.detach(s.rt); continue; } }
      else s.orphan = 0;
      step(s, dt);
    }
  },
  get count() { return states.size; },
  // Listen to 'hit', 'collapse', 'reboot' and 'facing': fn(type, state, data). Returns an unsubscribe function.
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};

// Power presets set the player's facing.
power.on((type, d) => {
  if (type !== 'preset') return;
  for (const s of states) if (s.player) shields.setFacing(s.rt, d.facing);
});
