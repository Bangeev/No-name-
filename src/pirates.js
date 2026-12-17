import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ORE_IDS } from './asteroids.js';
import { fx } from './fx.js';
import { mergeStatic } from './merge.js'; // [perf]

// Pirate raiders: small wings that hunt the player outside station safe zones.
const glow = (c, k) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k) });
const MAT = {
  hull: new THREE.MeshStandardMaterial({ color: '#2b2328', metalness: 0.85, roughness: 0.32, flatShading: true }),
  plate: new THREE.MeshStandardMaterial({ color: '#7a1620', metalness: 0.55, roughness: 0.4, flatShading: true, emissive: '#9a0c18', emissiveIntensity: 0.35 }),
  neon: glow('#ff2a2a', 5),
  eye: glow('#ffb03a', 6),
  engine: glow('#ff5a30', 5),
  bolt: new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff6a3c').multiplyScalar(5), transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }),
  pod: new THREE.MeshStandardMaterial({ color: '#ffd27a', emissive: '#ffb02e', emissiveIntensity: 2.2, metalness: 0.6, roughness: 0.3, flatShading: true }),
  podRing: glow('#ffd27a', 2.5),
};
// [gfx] Raider hull: an angular dart with anhedral blade wings, twin forward prongs, a glowing visor slit and
// red neon leading edges, so it reads as hostile from any angle. Parts are merged per material (5 draw calls).
const merge = parts => { const g = mergeGeometries(parts.map(p => p.index ? p.toNonIndexed() : p)); g.computeVertexNormals(); return g; };
const wingGeo = s => {
  const sh = new THREE.Shape();
  sh.moveTo(1.2, 3.2); sh.lineTo(9.5, -2.6); sh.lineTo(9.9, -1.2); sh.lineTo(3.2, 4.6); sh.closePath();
  return new THREE.ExtrudeGeometry(sh, { depth: 0.35, bevelEnabled: false }).rotateX(Math.PI / 2).scale(s, 1, 1).rotateZ(-0.38 * s);
};
const RAIDER = {
  hull: merge([
    new THREE.ConeGeometry(2.3, 12, 6).rotateX(-Math.PI / 2).scale(1, 0.62, 1),                  // fuselage
    new THREE.CylinderGeometry(1.9, 2.4, 3.2, 6).rotateX(Math.PI / 2).translate(0, 0, 5.2).scale(1, 0.7, 1), // engine block
    ...[1, -1].map(s => new THREE.ConeGeometry(0.42, 6, 4).rotateX(-Math.PI / 2).translate(1.7 * s, -0.35, -5.2)), // prongs
    ...[1, -1].map(s => new THREE.CylinderGeometry(0.7, 0.9, 3.4, 6).rotateX(Math.PI / 2).translate(2.6 * s, -0.4, 4.6)), // nacelles
  ]),
  plate: merge([
    wingGeo(1), wingGeo(-1),
    ...[1, -1].map(s => new THREE.BoxGeometry(0.25, 3.0, 3.6).translate(0, 1.5, 0).rotateZ(-0.42 * s).translate(1.1 * s, 0.4, 3.4)), // canted tail fins
  ]),
  neon: merge([
    ...[1, -1].map(s => new THREE.BoxGeometry(10.1, 0.24, 0.24).rotateY(0.61 * s).translate(5.35 * s, -0.17, 0.3).rotateZ(-0.38 * s)), // wing leading edges
    ...[1, -1].map(s => new THREE.SphereGeometry(0.5, 8, 6).translate(9.7 * s, -0.17, -1.9).rotateZ(-0.38 * s)),           // wing tips
  ]),
  eye: new THREE.BoxGeometry(2.2, 0.32, 0.6).translate(0, 0.62, -2.6),                               // visor slit
  engine: merge([...[1, -1].map(s => new THREE.CircleGeometry(0.75, 12).translate(2.6 * s, -0.4, 6.32)), new THREE.CircleGeometry(1.4, 12).scale(1, 0.6, 1).translate(0, 0, 6.82)]),
};
const GEO = {
  bolt: new THREE.CylinderGeometry(0.4, 0.4, 8, 6).rotateX(Math.PI / 2),
  pod: new THREE.OctahedronGeometry(2.4, 0),
  podRing: new THREE.TorusGeometry(4, 0.25, 6, 32),
};

const RADIUS = 10;            // hitbox
const BOLT_SPEED = 330;
const BOLT_DMG = 8;
const MAX_HP = 55;
const UP = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);

// [perf] built and merged once (one draw per material), then cloned: clones share geometry
let raiderTemplate = null;
function createRaider() {
  if (!raiderTemplate) { raiderTemplate = buildRaider(); mergeStatic(raiderTemplate); }
  return raiderTemplate.clone();
}
function buildRaider() {
  const g = new THREE.Group();
  for (const k in RAIDER) g.add(new THREE.Mesh(RAIDER[k], MAT[k]));
  const root = new THREE.Group();
  g.scale.setScalar(1.6); root.add(g);
  return root;
}

export class Pirates {
  constructor(scene, particles, sfx) {
    this.scene = scene; this.particles = particles; this.sfx = sfx;
    this.list = []; this.loot = []; this.spawnIn = 40;
    this.bolts = Array.from({ length: 64 }, () => {
      const mesh = new THREE.Mesh(GEO.bolt, MAT.bolt);
      mesh.visible = false; mesh.frustumCulled = false; scene.add(mesh);
      return { mesh, vel: new THREE.Vector3(), life: 0 };
    });
    this.boltIdx = 0;
    this._a = new THREE.Vector3(); this._v = new THREE.Vector3(); this._b = new THREE.Vector3(); this._c = new THREE.Color();
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion();
    this._line = new THREE.Line3(); this._sphere = new THREE.Sphere();
  }

  clear() {
    this.list.forEach(p => this.scene.remove(p.obj));
    this.loot.forEach(l => this.scene.remove(l.obj));
    this.bolts.forEach(b => { b.life = 0; b.mesh.visible = false; });
    this.list = []; this.loot = [];
  }

  spawnWing(center, n) {
    const dir = new THREE.Vector3().randomDirection();
    dir.y *= 0.4; dir.normalize();
    const base = center.clone().addScaledVector(dir, 800 + Math.random() * 150);
    for (let i = 0; i < n; i++) {
      const obj = createRaider();
      obj.position.copy(base).add(new THREE.Vector3().randomDirection().multiplyScalar(40));
      obj.lookAt(center); obj.rotateY(Math.PI);
      this.scene.add(obj);
      this.list.push({
        obj, pos: obj.position, vel: new THREE.Vector3(), hp: MAX_HP, maxHp: MAX_HP,
        cd: 2 + Math.random() * 2, orbit: Math.random() * Math.PI * 2, orbitSpeed: (Math.random() < 0.5 ? -1 : 1) * (0.35 + Math.random() * 0.3),
        range: 110 + Math.random() * 70, flee: false,
      });
    }
  }

  // g: { ship, safe, canSpawn, danger, field, onHit(dmg), onLoot(pod), onWing(n) }
  update(dt, t, g) {
    const { ship } = g;
    const { _a, _b, _c } = this;
    // spawning
    if (g.canSpawn && !g.safe && this.list.length === 0) {
      this.spawnIn -= dt * (0.4 + g.danger * 1.2);
      if (this.spawnIn <= 0) {
        const n = 1 + (g.danger > 0.35 ? 1 : 0) + (g.danger > 0.7 && Math.random() < 0.6 ? 1 : 0);
        this.spawnWing(ship.pos, n);
        this.spawnIn = 50 + Math.random() * 40;
        g.onWing(n);
      }
    }
    // raiders
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      const toShip = _a.subVectors(ship.pos, p.pos);
      const dist = toShip.length();
      if (g.safe) p.flee = true;
      let aim;
      if (p.flee) {
        _b.copy(toShip).multiplyScalar(-160 / Math.max(dist, 1));
        p.vel.lerp(_b, 1 - Math.exp(-1.2 * dt));
        aim = _b.copy(p.pos).add(p.vel);
        if (dist > 2200) { this.scene.remove(p.obj); this.list.splice(i, 1); continue; }
      } else {
        p.orbit += dt * p.orbitSpeed;
        const R = p.range;
        _b.set(Math.cos(p.orbit) * R, Math.sin(p.orbit * 0.7) * R * 0.4, Math.sin(p.orbit) * R).add(ship.pos).sub(p.pos);
        _b.multiplyScalar(1.3);
        if (_b.length() > 170) _b.setLength(170);
        _b.addScaledVector(ship.vel, 0.85);
        p.vel.lerp(_b, 1 - Math.exp(-1.6 * dt));
        aim = ship.pos;
        if (dist > 3000) { this.scene.remove(p.obj); this.list.splice(i, 1); continue; }
      }
      p.pos.addScaledVector(p.vel, dt);
      g.field.collide(p.pos, 5, p.vel);
      // face the aim point (model faces -Z; Matrix4.lookAt points -Z at target)
      this._m.lookAt(p.pos, aim, UP);
      this._q.setFromRotationMatrix(this._m);
      p.obj.quaternion.slerp(this._q, 1 - Math.exp(-4 * dt));
      // fire
      p.cd -= dt;
      if (!p.flee && p.cd <= 0 && dist < 520) {
        const fwd = _b.set(0, 0, -1).applyQuaternion(p.obj.quaternion);
        if (fwd.dot(toShip) / dist > 0.93) {
          p.cd = 1.3 + Math.random() * 0.9;
          const nose = fwd.clone().multiplyScalar(10).add(p.pos);
          const lead = ship.pos.clone().addScaledVector(ship.vel, (dist / BOLT_SPEED) * 0.75);
          const dir = lead.sub(nose).normalize().add(new THREE.Vector3().randomDirection().multiplyScalar(0.045)).normalize();
          this.fire(nose, dir);
          if (dist < 700) this.sfx.zap?.(Math.max(0.15, 1 - dist / 700));
        }
      }
      // engine trail
      if (Math.random() < 0.6) {
        _b.set(0, 0, 9).applyQuaternion(p.obj.quaternion).add(p.pos);
        this.particles.emit(_b, this._v.copy(p.vel).multiplyScalar(0.3), _c.setRGB(0.9, 0.2, 0.08), 1.1, 0.35, 2);
      }
    }
    // bolts
    for (const b of this.bolts) {
      if (b.life <= 0) continue;
      b.life -= dt;
      const start = this._line.start.copy(b.mesh.position);
      b.mesh.position.addScaledVector(b.vel, dt);
      this._line.end.copy(b.mesh.position);
      if (g.canBeHit && this._line.closestPointToPoint(ship.pos, true, _a).distanceTo(ship.pos) < (g.hitR || 6.5)) {
        b.life = 0; b.mesh.visible = false;
        _c.setRGB(3, 0.9, 0.4);
        for (let k = 0; k < 14; k++) this.particles.emit(_a, _b.randomDirection().multiplyScalar(40).add(ship.vel), _c, 1.6, 0.35, 3);
        g.onHit(BOLT_DMG, start);
        continue;
      }
      if (b.life <= 0) b.mesh.visible = false;
    }
    // loot pods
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

  fire(from, dir) {
    const b = this.bolts[this.boltIdx]; this.boltIdx = (this.boltIdx + 1) % this.bolts.length;
    b.mesh.position.copy(from);
    b.mesh.quaternion.setFromUnitVectors(Z, dir);
    b.vel.copy(dir).multiplyScalar(BOLT_SPEED);
    b.life = 2.4; b.mesh.visible = true;
  }

  // Nearest raider hit by the ray, within range of `from`.
  raycast(ray, from, range) {
    let best = null;
    for (const p of this.list) {
      if (p.pos.distanceTo(from) > range + RADIUS) continue;
      this._sphere.set(p.pos, RADIUS);
      const pt = ray.ray.intersectSphere(this._sphere, this._hit || (this._hit = new THREE.Vector3())); // [perf] no per-frame alloc
      if (!pt) continue;
      const d = pt.distanceTo(ray.ray.origin);
      if (!best || d < best.distance) best = { pirate: p, point: pt.clone(), distance: d };
    }
    return best;
  }

  // Returns true when the raider is destroyed.
  damage(p, dmg) {
    p.hp -= dmg;
    if (p.hp > 0) return false;
    const i = this.list.indexOf(p);
    if (i >= 0) this.list.splice(i, 1);
    this.scene.remove(p.obj);
    this.explode(p.pos, p.vel);
    this.dropLoot(p.pos);
    return true;
  }

  explode(pos, vel, scale = 1) {
    const c = this._c;
    for (let k = 0; k < 90 * scale; k++) {
      const hot = Math.random();
      c.setRGB(3 + hot * 2, 1 + hot * 1.4, 0.3 + hot * 0.4);
      this.particles.emit(pos, this._a.randomDirection().multiplyScalar((20 + Math.random() * 90) * scale).addScaledVector(vel, 0.5), c, (2 + Math.random() * 3) * scale, 0.5 + Math.random() * 0.9, 1.6);
    }
    fx.explosion(pos, scale);
    this.sfx.boom?.(0.45 * scale);
  }

  dropLoot(pos) {
    const obj = new THREE.Group();
    obj.add(new THREE.Mesh(GEO.pod, MAT.pod));
    obj.add(new THREE.Mesh(GEO.podRing, MAT.podRing));
    obj.position.copy(pos);
    this.scene.add(obj);
    const ore = ORE_IDS[Math.floor(Math.random() * ORE_IDS.length)];
    this.loot.push({ obj, life: 120, credits: 40 + Math.floor(Math.random() * 6) * 10, ore, amount: ore === 'crystal' ? 2 + Math.floor(Math.random() * 3) : 4 + Math.floor(Math.random() * 6) });
  }
}
