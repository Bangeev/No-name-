import * as THREE from 'three';
import { panelTexture, repeat } from './textures.js';

const PANEL = panelTexture(9);
const glowMat = (c, k) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k) });

// Player ship: built facing -Z, about 15 units long.
export function createPlayerShip() {
  const g = new THREE.Group();
  const hull = new THREE.MeshStandardMaterial({ color: '#e3e7ec', map: repeat(PANEL, 1, 2), metalness: 0.55, roughness: 0.38 });
  const wingMat = hull.clone(); wingMat.side = THREE.DoubleSide;
  const dark = new THREE.MeshStandardMaterial({ color: '#262c38', metalness: 0.75, roughness: 0.4 });
  const accent = new THREE.MeshStandardMaterial({ color: '#ff5d73', metalness: 0.3, roughness: 0.4, emissive: '#ff2d4a', emissiveIntensity: 0.35 });
  const glass = new THREE.MeshStandardMaterial({ color: '#0b1b2c', metalness: 0.9, roughness: 0.08, emissive: '#1aa3ff', emissiveIntensity: 0.4 });

  const prof = [[0, -7.4], [0.6, -6.6], [1.2, -4], [1.6, -1], [1.75, 2], [1.55, 4.6], [1.15, 6], [0, 6.3]].map(([r, y]) => new THREE.Vector2(r, y));
  const fus = new THREE.LatheGeometry(prof, 16); fus.rotateX(Math.PI / 2);
  g.add(new THREE.Mesh(fus, hull));

  const ws = new THREE.Shape();
  ws.moveTo(1.2, -1); ws.lineTo(7.6, 3.1); ws.lineTo(7.9, 4.7); ws.lineTo(1.4, 4.3); ws.closePath();
  const wg = new THREE.ExtrudeGeometry(ws, { depth: 0.35, bevelEnabled: false });
  wg.rotateX(Math.PI / 2); wg.translate(0, 0.15, 0);
  const wR = new THREE.Mesh(wg, wingMat); g.add(wR);
  const wL = new THREE.Mesh(wg.clone().scale(-1, 1, 1), wingMat); g.add(wL);

  const fs = new THREE.Shape();
  fs.moveTo(2, 0.8); fs.lineTo(5.6, 0.8); fs.lineTo(6.3, 3.6); fs.lineTo(5.0, 3.6); fs.closePath();
  const fg = new THREE.ExtrudeGeometry(fs, { depth: 0.3, bevelEnabled: false });
  fg.rotateY(-Math.PI / 2); fg.translate(0.15, 0, 0);
  g.add(new THREE.Mesh(fg, wingMat));

  const cockpit = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), glass);
  cockpit.scale.set(0.85, 0.6, 2.1); cockpit.position.set(0, 1.05, -1.8); g.add(cockpit);

  for (const s of [1, -1]) {
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.12, 3.2), accent);
    tip.position.set(7.6 * s, 0.05, 3.6); g.add(tip);
    const nav = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), glowMat(s > 0 ? '#33ff88' : '#ff3344', 6));
    nav.position.set(7.95 * s, 0.1, 3.4); g.add(nav);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 4), accent);
    stripe.position.set(1.62 * s, 0.4, 0.5); g.add(stripe);
  }
  const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 2.4, 8), dark);
  gun.rotation.x = Math.PI / 2; gun.position.set(0, -0.75, -6); g.add(gun);

  const flames = [], nozzles = [];
  const flameGeo = new THREE.ConeGeometry(0.62, 4, 14, 1, true).translate(0, 2, 0).rotateX(Math.PI / 2);
  const flameMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#6fd0ff').multiplyScalar(0.9), transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  for (const s of [1, -1]) {
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.95, 3, 16), dark);
    pod.rotation.x = Math.PI / 2; pod.position.set(1.95 * s, -0.1, 5.4); g.add(pod);
    const noz = new THREE.Mesh(new THREE.CircleGeometry(0.72, 18), glowMat('#9fe6ff', 1.1));
    noz.position.set(1.95 * s, -0.1, 6.92); g.add(noz); nozzles.push(noz);
    const fl = new THREE.Mesh(flameGeo, flameMat);
    fl.position.set(1.95 * s, -0.1, 6.95); g.add(fl); flames.push(fl);
  }
  const light = new THREE.PointLight(0x6fd0ff, 0, 25, 2);
  light.position.set(0, -1, 12); g.add(light);
  return { group: g, flames, nozzles, light, laserOrigin: new THREE.Vector3(0, -0.75, -7.4) };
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
