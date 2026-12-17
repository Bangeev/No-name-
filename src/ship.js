import * as THREE from 'three';
import { panelTexture, repeat } from './textures.js';
import { createShipFromBlueprint, starterDesign } from './shipdesign.js';

const PANEL = panelTexture(9);
const glowMat = (c, k) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k) });

// Player ship: a modular ShipRuntime (see shipdesign.js), facing -Z, centred on its centre of mass.
export function createPlayerShip(bp, opts = {}) {
  return createShipFromBlueprint(bp ?? starterDesign(), { light: true, ...opts });
}

const DRONE_COLORS = ['#e8d8b8', '#9fb3c8', '#d07a5a', '#c8c8d8', '#7aa890'];
export function createDrone(i) {
  const g = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color: DRONE_COLORS[i % DRONE_COLORS.length], map: repeat(PANEL, 1, 1), metalness: 0.5, roughness: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ color: '#2a2f3a', metalness: 0.7, roughness: 0.5 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(4, 2.6, 12), paint); g.add(body);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(1.8, 4, 4).rotateX(-Math.PI / 2).rotateZ(Math.PI / 4), paint);
  nose.position.z = -8; g.add(nose);
  for (const s of [1, -1]) {
    const pod = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 8), dark); pod.position.set(3.2 * s, 0, 1); g.add(pod);
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.7, 10), glowMat(i % 2 ? '#ffb070' : '#7fd8ff', 6));
    glow.position.set(3.2 * s, 0, 5.05); g.add(glow);
  }
  const cargo = new THREE.Mesh(new THREE.BoxGeometry(5, 3.4, 5), paint); cargo.position.set(0, 0.4, 3); g.add(cargo);
  return g;
}
