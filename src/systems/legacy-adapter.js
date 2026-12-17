// Minimal ShipRuntime stand-ins for ships that are not built from modular parts yet (today's block-built player
// ship and the raiders). Same shape as ShipRuntime in parts/api.js: group, parts, stats, radius, shieldHooks,
// hit (shield hooks first, then hull), on, dispose. When the real runtime lands, swap the factory call in
// main.js for createShipRuntime(...) and nothing else changes.
import * as THREE from 'three';

function emitter() {
  const map = new Map();
  return {
    on(ev, fn) { if (!map.has(ev)) map.set(ev, new Set()); map.get(ev).add(fn); return () => map.get(ev)?.delete(fn); },
    emit(ev, ...a) { map.get(ev)?.forEach(fn => fn(...a)); },
  };
}

const _box = new THREE.Box3(), _bb = new THREE.Box3(), _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
// One pseudo part covering the visible meshes, ship-local.
function hullPart(group) {
  group.updateMatrixWorld(true);
  _m.copy(group.matrixWorld).invert();
  _box.makeEmpty();
  group.traverse(o => {
    if (!o.isMesh || !o.geometry || o.name === 'shield') return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    _bb.copy(o.geometry.boundingBox).applyMatrix4(_m2.multiplyMatrices(_m, o.matrixWorld));
    _box.union(_bb);
  });
  if (_box.isEmpty()) _box.set(new THREE.Vector3(-4, -2, -6), new THREE.Vector3(4, 2, 6));
  return { index: 0, def: { id: 'legacy-hull', stats: {} }, cell: [0, 0, 0], rot: 0, hp: 1, maxHp: 1, alive: true,
    center: _box.getCenter(new THREE.Vector3()), half: _box.getSize(new THREE.Vector3()).multiplyScalar(0.5) };
}

/**
 * The player's block-built ship.
 * @param {{group: THREE.Group}} ship   object from createPlayerShip (its group keeps its identity across rebuilds)
 * @param {{stats: () => Object, onHull: (dmg: number, point: THREE.Vector3, opts: Object) => void}} o
 *   stats: current final stats (shieldMax, shieldRegen, radius ...); onHull: apply damage that got past the shields
 */
export function createLegacyRuntime(ship, o) {
  const ev = emitter();
  const rt = {
    group: ship.group, parts: [hullPart(ship.group)], mounts: [], shieldHooks: [],
    get stats() { return o.stats(); },
    get radius() { return o.stats().radius || 8; },
    hit(point, dmg, opts = {}) {
      let left = dmg;
      for (const h of rt.shieldHooks) { left = h(point, left, opts); if (left <= 0) break; }
      left = Math.max(0, left);
      if (left > 0) o.onHull(left, point, opts);
      ev.emit('damaged', { point, dmg, hull: left });
      return { absorbed: dmg - left, partsDestroyed: [] };
    },
    raycast() { return null; },
    on: ev.on,
    // after the ship's meshes were rebuilt (shipyard launch, new save)
    rebuilt() { rt.parts = [hullPart(ship.group)]; ev.emit('rebuilt'); },
    dispose() {},
  };
  return rt;
}

// A raider from pirates.js: shields only, its hull stays in pirates.damage(). hit() returns what got through.
export function createRaiderRuntime(p, stats = { shieldMax: 24, shieldRegen: 5 }) {
  const ev = emitter();
  const rt = {
    group: p.obj, mounts: [], shieldHooks: [], stats, radius: 12,
    parts: [{ index: 0, def: { id: 'legacy-raider', stats: {} }, alive: true, cell: [0, 0, 0], rot: 0, hp: 1, maxHp: 1,
      center: new THREE.Vector3(0, -0.4, -0.8), half: new THREE.Vector3(13.5, 3.2, 11) }],
    hit(point, dmg, opts = {}) {
      let left = dmg;
      for (const h of rt.shieldHooks) { left = h(point, left, opts); if (left <= 0) break; }
      return { absorbed: dmg - Math.max(0, left), partsDestroyed: [] };
    },
    raycast() { return null; },
    on: ev.on,
    dispose() {},
  };
  return rt;
}
