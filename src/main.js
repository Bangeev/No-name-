import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x05060a, 0.035);

const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 200);
camera.position.set(0, 6, 14);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.6;

scene.add(new THREE.AmbientLight(0x404a6a, 0.6));
const key = new THREE.PointLight(0x66aaff, 60, 40);
key.position.set(0, 4, 0);
scene.add(key);

// Glowing core
const core = new THREE.Mesh(
  new THREE.IcosahedronGeometry(1.4, 3),
  new THREE.MeshStandardMaterial({ color: 0x223355, emissive: 0x3399ff, emissiveIntensity: 1.6, metalness: 0.3, roughness: 0.2, flatShading: true })
);
core.position.y = 2;
scene.add(core);

// Field of animated pillars
const COUNT = 40;
const pillars = new THREE.InstancedMesh(
  new THREE.BoxGeometry(0.35, 1, 0.35),
  new THREE.MeshStandardMaterial({ metalness: 0.6, roughness: 0.35 }),
  COUNT * COUNT
);
const dummy = new THREE.Object3D();
const color = new THREE.Color();
scene.add(pillars);

// Orbiting particles
const P = 3000;
const pos = new Float32Array(P * 3);
for (let i = 0; i < P; i++) {
  const r = 3 + Math.random() * 9, a = Math.random() * Math.PI * 2;
  pos.set([Math.cos(a) * r, Math.random() * 8, Math.sin(a) * r], i * 3);
}
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
const particles = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: 0x88ccff, size: 0.05, transparent: true, opacity: 0.8 }));
scene.add(particles);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 1.1, 0.6, 0.15));

const clock = new THREE.Clock();
function tick() {
  const t = clock.getElapsedTime();
  let i = 0;
  for (let x = 0; x < COUNT; x++) for (let z = 0; z < COUNT; z++) {
    const px = (x - COUNT / 2) * 0.5, pz = (z - COUNT / 2) * 0.5;
    const d = Math.hypot(px, pz);
    const h = 0.2 + (Math.sin(d * 1.2 - t * 2.2) + 1) * 0.9 * Math.exp(-d * 0.08);
    dummy.position.set(px, h / 2 - 1, pz);
    dummy.scale.set(1, h, 1);
    dummy.updateMatrix();
    pillars.setMatrixAt(i, dummy.matrix);
    pillars.setColorAt(i, color.setHSL(0.58 + h * 0.08, 0.8, 0.25 + h * 0.15));
    i++;
  }
  pillars.instanceMatrix.needsUpdate = true;
  pillars.instanceColor.needsUpdate = true;

  core.rotation.set(t * 0.3, t * 0.5, 0);
  core.position.y = 2 + Math.sin(t * 1.5) * 0.3;
  particles.rotation.y = t * 0.05;

  controls.update();
  composer.render();
  requestAnimationFrame(tick);
}
tick();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});
