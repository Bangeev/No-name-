// Interim ShipRuntime (see src/parts/api.js) on top of today's ship objects, until the modular
// runtime (createShipRuntime) lands. One box part per ship, hits pass through shieldHooks and then
// the hull, raycasts test a sphere. Weapons, AI and multiplayer only use the ShipRuntime interface,
// so switching to the real runtime is a one-line change where the runtime is created.
import * as THREE from 'three';
import { getPart, ROT } from '../parts/api.js';
import { DAMAGE, applyDamage } from './defs.js';
import { weaponObject } from '../parts/weapons.js';

const _s = new THREE.Sphere(), _p = new THREE.Vector3(), _l = new THREE.Vector3();

/**
 * @param {Object} o
 * @param {THREE.Group} o.group     the ship's root object (world pose)
 * @param {Object} o.stats          hullMax, hull, shieldMax, shield, shieldRegen, armor, radius ... (getters allowed)
 * @param {Array} [o.loadout]       [{ part: 'w-pulse', at: [x,y,z] ship-local part centre, rot?: 0..23, visual?: true }
 *                                   | { weapon: 'mining', pos: [x,y,z], dir?: [0,0,-1] }]
 * @param {string} [o.paint]        paint colour for weapon visuals
 * @param {Function} [o.onHull]     (damage, point, opts) => void. When set, hull damage goes there
 *                                  (the player's hull lives in the save); otherwise stats.hull drops.
 * @param {string} [o.name]
 */
export function createLegacyRuntime(o) {
  const listeners = new Map();
  const emit = (ev, ...a) => listeners.get(ev)?.forEach(fn => fn(...a));
  const stats = o.stats;
  const part = {
    index: 0, def: { id: 'legacy-hull', name: o.name || 'Hull', category: 'structure', size: [1, 1, 1], mass: 1, hp: 1 },
    cell: [0, 0, 0], rot: 0, get hp() { return stats.hull; }, get maxHp() { return stats.hullMax; },
    alive: true, center: new THREE.Vector3(), half: new THREE.Vector3().setScalar(stats.radius * 0.7),
  };
  const visuals = [];
  const mounts = [];
  for (const l of o.loadout || []) {
    if (l.weapon) { // a bare mount, e.g. the blueprint's own mining laser
      mounts.push({ part, kind: 'weapon', pos: new THREE.Vector3(...l.pos), dir: new THREE.Vector3(...(l.dir || [0, 0, -1])).normalize(), data: { weapon: l.weapon, ...(l.data || {}) } });
      continue;
    }
    const def = getPart(l.part);
    if (!def) continue;
    const q = l.quat || ROT[l.rot || 0], at = new THREE.Vector3(...l.at);
    let obj = null;
    if (l.visual !== false) {
      obj = weaponObject(l.part, o.paint);
      obj.group.position.copy(at); obj.group.quaternion.copy(q);
      if (l.scale) obj.group.scale.setScalar(l.scale);
      o.group.add(obj.group); visuals.push(obj.group);
    }
    const k = l.scale || 1;
    for (const m of def.mounts) {
      if (m.kind !== 'weapon') continue;
      const data = { ...m.data };
      if (data.up) data.up = new THREE.Vector3(...data.up).applyQuaternion(q).toArray();
      if (data.muzzle && data.turret) data.muzzle = data.muzzle.map(v => v * k);
      mounts.push({
        part, kind: 'weapon', data, head: obj?.head || null,
        pos: new THREE.Vector3(...m.pos).multiplyScalar(k).applyQuaternion(q).add(at),
        dir: new THREE.Vector3(...m.dir).applyQuaternion(q).normalize(),
      });
    }
  }

  const rt = {
    group: o.group, parts: [part], mounts, stats, shieldHooks: [], legacy: true,
    get radius() { return stats.radius; },
    hit(point, dmg, opts = {}) {
      if (!part.alive || !(dmg > 0)) return { absorbed: 0, partsDestroyed: [] };
      let d = dmg;
      for (const h of rt.shieldHooks) { d = h(point, d, opts); if (!(d > 0)) { d = 0; break; } }
      const absorbed = dmg - d;
      if (d > 0) {
        if (o.onHull) o.onHull(d, point, opts);
        else {
          const m = DAMAGE[opts.type] || DAMAGE.energy;
          const raw = d * m.hull;
          stats.hull = Math.max(0, stats.hull - Math.max(raw * 0.25, raw - (stats.armor || 0) * m.armor));
        }
      }
      emit('damaged', point, dmg, opts, absorbed);
      if (!o.onHull && stats.hull <= 0 && part.alive) { part.alive = false; emit('destroyed', opts.source); }
      return { absorbed, partsDestroyed: part.alive ? [] : [part] };
    },
    raycast(ray, far) {
      _s.set(o.group.getWorldPosition(_p), stats.radius);
      const pt = ray.intersectSphere(_s, _l);
      if (!pt) return null;
      const distance = pt.distanceTo(ray.origin);
      return distance <= far ? { part, point: pt.clone(), distance } : null;
    },
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(fn);
      return () => listeners.get(ev)?.delete(fn);
    },
    // Rebuild in place after a repair (the real runtime restores lost parts).
    repair() { part.alive = true; emit('rebuilt'); },
    dispose() { visuals.forEach(v => v.removeFromParent()); listeners.clear(); rt.shieldHooks.length = 0; },
  };

  // Ships with their own shield (raiders): a hook that soaks damage by type and recharges after a pause.
  if (stats.shieldMax > 0 && !o.onHull) {
    stats.shield ??= stats.shieldMax;
    stats.lastHit = -99;
    rt.shieldHooks.push((point, d, opts) => {
      stats.lastHit = performance.now() / 1000;
      if (stats.shield <= 0) return d;
      const r = applyDamage(d, opts.type, stats.shield, 0);
      stats.shield -= r.shield;
      opts.shieldHit = r.shield > 0;
      return stats.shield > 0 ? 0 : d * (1 - r.shield / (d * (DAMAGE[opts.type] || DAMAGE.energy).shield));
    });
    rt.update = dt => {
      if (stats.shield < stats.shieldMax && performance.now() / 1000 - stats.lastHit > 4) stats.shield = Math.min(stats.shieldMax, stats.shield + (stats.shieldRegen || 0) * dt);
    };
  } else rt.update = () => {};
  return rt;
}

// The player's interim runtime: the blueprint's mining laser plus a fixed pulse laser under the nose.
// The hull and the legacy shield stay in main.js (onHull calls its takeDamage).
export function createLegacyPlayerRuntime(player, { stats, onHull, paint, loadout } = {}) {
  const lo = player.laserOrigin;
  const out = loadout ? loadout(lo) : [
    { weapon: 'mining', pos: lo.toArray() },
    { part: 'w-pulse', at: [lo.x, lo.y - 1.5, lo.z + 3.95] },
  ];
  return createLegacyRuntime({ group: player.group, stats, onHull, paint, loadout: out, name: 'Your ship' });
}
