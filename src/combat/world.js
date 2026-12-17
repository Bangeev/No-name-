// Shared combat state: the projectile pool, the player's runtime and the hooks main.js provides.
// Raiders (pirates.js) and the player's weapons (weapons.js) both fire into the same pool.
import * as THREE from 'three';
import { Projectiles } from './projectiles.js';
import { createSound } from './sound.js';

export const combat = {
  scene: null, particles: null, sfx: null, projectiles: null, pirates: null,
  play: () => {},
  player: null,                 // the player's ShipRuntime
  ship: null,                   // { pos, vel, quat } of the player
  canBeHit: false,              // false while docked, wrecked or in the menu
  friendlyFire: false,          // whether friends' shots can damage this player (see net.js 'f')
  listener: new THREE.Vector3(),
  playerTarget: { pos: new THREE.Vector3(), vel: new THREE.Vector3(), dead: true }, // what raider missiles home on
  // hooks set by main.js / weapons.js
  getField: () => null,
  remotes: () => [],            // [{ pos, r }] of friends' ships
  rockHit: () => {},            // (rock, damage, point) player damage to an asteroid
  enemyBlast: () => {},         // (point, radius, damage) raider explosions, e.g. near the outpost
  nova: () => {},               // (pos, owner, damage, radius) nova detonation
  onEnemyHit: null,             // (raider, damage, opts) for hit markers
  init(scene, particles, sfx) {
    if (this.projectiles) return this;
    this.scene = scene; this.particles = particles; this.sfx = sfx;
    this.play = createSound(sfx, () => this.listener);
    const c = this;
    this.projectiles = new Projectiles(scene, {
      particles,
      play: (...a) => c.play(...a),
      enemies: () => c.pirates ? c.pirates.list : [],
      hitEnemy: (p, point, dmg, opts) => c.pirates?.hitEnemy(p, point, dmg, opts),
      player: () => c.canBeHit ? c.player : null,
      remotes: () => c.remotes(),
      get friendlyFire() { return c.friendlyFire; },
      rockHit: (it, dmg, pt) => c.rockHit(it, dmg, pt),
      enemyBlast: (p, r, d) => c.enemyBlast(p, r, d),
      nova: (...a) => c.nova(...a),
      field: () => c.getField(),
      get listener() { return c.listener; },
    });
    return this;
  },
};
