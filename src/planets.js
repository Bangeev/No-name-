import * as THREE from 'three';
import { fbm3 } from './noise.js';
import { SUN_DIR } from './sky.js';

const ramp = (stops, t) => {
  t = Math.min(1, Math.max(0, t));
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [a, ca] = stops[i - 1], [b, cb] = stops[i], k = (t - a) / (b - a || 1);
      return [ca[0] + (cb[0] - ca[0]) * k, ca[1] + (cb[1] - ca[1]) * k, ca[2] + (cb[2] - ca[2]) * k];
    }
  }
  return stops[stops.length - 1][1];
};
const PAL = {
  gas: [[0, [120, 70, 40]], [0.3, [200, 140, 90]], [0.5, [235, 210, 170]], [0.7, [170, 95, 60]], [1, [90, 50, 40]]],
  rock: [[0, [60, 25, 20]], [0.4, [140, 60, 35]], [0.55, [190, 100, 60]], [0.7, [120, 70, 50]], [1, [230, 200, 170]]],
  ice: [[0, [40, 80, 130]], [0.4, [120, 180, 220]], [0.6, [210, 235, 250]], [1, [255, 255, 255]]],
};
function planetTexture(kind, seed) {
  const W = 512, H = 256, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const lat = (y / H - 0.5) * Math.PI, cl = Math.cos(lat), sy = Math.sin(lat);
    for (let x = 0; x < W; x++) {
      const lon = (x / W) * Math.PI * 2, dx = cl * Math.cos(lon), dz = cl * Math.sin(lon);
      let col;
      if (kind === 'gas') {
        const n = fbm3(dx * 2 + seed, sy * 2, dz * 2, 4);
        const b = Math.sin(sy * 22 + n * 7) * 0.5 + 0.5;
        col = ramp(PAL.gas, b * 0.75 + n * 0.3);
      } else if (kind === 'rock') {
        const n = fbm3(dx * 2.5 + seed, sy * 2.5, dz * 2.5, 5);
        col = ramp(PAL.rock, n * 1.3 - 0.15 + Math.abs(sy) * 0.35);
      } else {
        const n = fbm3(dx * 3 + seed, sy * 3, dz * 3, 5);
        const crack = Math.abs(fbm3(dx * 8, sy * 8, dz * 8, 3, 9) - 0.5) < 0.025;
        col = ramp(PAL.ice, n * 1.2 - 0.1);
        if (crack) col = [col[0] * 0.5, col[1] * 0.7, col[2] * 0.9];
      }
      const i = (y * W + x) * 4;
      img.data[i] = col[0]; img.data[i + 1] = col[1]; img.data[i + 2] = col[2]; img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
const atmoVert = `varying vec3 vN; varying vec3 vV;
void main(){ vec4 wp = modelMatrix*vec4(position,1.0); vN = normalize(mat3(modelMatrix)*normal); vV = normalize(cameraPosition - wp.xyz); gl_Position = projectionMatrix*viewMatrix*wp; }`;
const atmoFrag = `uniform vec3 color; uniform vec3 sunDir; varying vec3 vN; varying vec3 vV;
void main(){ float f = pow(1.0 - max(dot(vN, vV), 0.0), 2.5); float lit = smoothstep(-0.35, 0.5, dot(vN, sunDir));
 gl_FragColor = vec4(color * f * (0.15 + lit) * 2.2, 1.0); }`;

function ringTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 4;
  const g = c.getContext('2d');
  for (let x = 0; x < 512; x++) {
    const t = x / 512;
    const a = (0.35 + 0.65 * Math.abs(Math.sin(t * 40) * Math.sin(t * 13 + 1))) * (t < 0.05 || t > 0.97 ? 0.2 : 1) * (Math.abs(t - 0.62) < 0.02 ? 0.05 : 1);
    g.fillStyle = `rgba(${210 - t * 60 | 0},${180 - t * 50 | 0},${150 - t * 40 | 0},${a.toFixed(3)})`;
    g.fillRect(x, 0, 1, 4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const PLANETS = [
  { name: 'Kessa', kind: 'gas', pos: [7000, -1800, -9000], r: 2600, atmo: '#ffb070', ring: true, seed: 3 },
  { name: 'Ruun', kind: 'rock', pos: [-8000, 1100, -1200], r: 900, atmo: '#ff7a50', seed: 7 },
  { name: 'Thale', kind: 'ice', pos: [-6000, -800, 3200], r: 1100, atmo: '#6fd6ff', seed: 11 },
];

export function createPlanets(scene) {
  return PLANETS.map(p => {
    const group = new THREE.Group();
    group.position.fromArray(p.pos);
    const body = new THREE.Mesh(new THREE.SphereGeometry(p.r, 96, 64),
      new THREE.MeshStandardMaterial({ map: planetTexture(p.kind, p.seed), roughness: 0.9, metalness: 0 }));
    body.rotation.z = 0.3;
    group.add(body);
    const atmo = new THREE.Mesh(new THREE.SphereGeometry(p.r * 1.07, 64, 48), new THREE.ShaderMaterial({
      uniforms: { color: { value: new THREE.Color(p.atmo) }, sunDir: { value: SUN_DIR } },
      vertexShader: atmoVert, fragmentShader: atmoFrag,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    }));
    group.add(atmo);
    if (p.ring) {
      const inner = p.r * 1.35, outer = p.r * 2.3;
      const rg = new THREE.RingGeometry(inner, outer, 160, 1);
      const pos = rg.attributes.position, uv = rg.attributes.uv, v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i); uv.setXY(i, (v.length() - inner) / (outer - inner), 0.5); }
      const ring = new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ map: ringTexture(), transparent: true, side: THREE.DoubleSide, roughness: 1, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2 + 0.35; ring.rotation.y = 0.2;
      group.add(ring);
    }
    scene.add(group);
    return { ...p, group, body, position: group.position };
  });
}
