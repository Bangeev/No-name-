// Thumbnails rendered from real part and ship geometry, on a small renderer of their own so the game's
// renderer state and post pipeline are never touched. Results are data URLs.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { layout } from './layout.js';
import { ShipMesh, partsMesh, partGeo } from './mesh.js';

let T = null;
function ctx() {
  if (T) return T;
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  const scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.55;
  pm.dispose();
  scene.add(new THREE.HemisphereLight(0x9fb4e8, 0x1c1622, 0.9));
  const key = new THREE.DirectionalLight(0xfff2e0, 2.2); key.position.set(30, 50, -20); scene.add(key);
  const rim = new THREE.DirectionalLight(0x6fa8ff, 1.3); rim.position.set(-40, 10, 40); scene.add(rim);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 5000);
  T = { renderer, scene, camera };
  return T;
}
const VIEW = new THREE.Vector3(1, 0.75, -1.25).normalize();
function frameOn(camera, obj, aspect, k = 1) {
  const box = new THREE.Box3().setFromObject(obj), s = box.getBoundingSphere(new THREE.Sphere());
  camera.aspect = aspect;
  const fit = s.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * k;
  camera.position.copy(s.center).addScaledVector(VIEW, fit);
  camera.near = fit / 50; camera.far = fit * 4;
  camera.lookAt(s.center); camera.updateProjectionMatrix(); camera.updateMatrixWorld();
}

/** Picture of a design (array of placed parts). */
export function designThumb(design, w = 192, h = 128) {
  try {
    const { renderer, scene, camera } = ctx();
    renderer.setSize(w, h, false);
    const sm = new ShipMesh(layout(design), null, new THREE.Vector3(), { lod: false, cull: true });
    scene.add(sm.group);
    frameOn(camera, sm.group, w / h, 0.92);
    renderer.setClearColor(0x000000, 0); renderer.clear();
    renderer.render(scene, camera);
    const url = renderer.domElement.toDataURL('image/webp', 0.85);
    sm.dispose();
    return url;
  } catch (e) { console.warn('thumbnail failed', e); return ''; }
}

/** Sprite sheet of part icons: { url, size, cols, index: Map(id -> n) }. */
export function partSheet(defs, size = 72) {
  const { renderer, scene, camera } = ctx();
  const cols = Math.min(defs.length, 8), rows = Math.ceil(defs.length / cols);
  renderer.setSize(cols * size, rows * size, false);
  renderer.setClearColor(0x000000, 0); renderer.setScissorTest(true); renderer.clear();
  const index = new Map();
  defs.forEach((def, n) => {
    const x = n % cols, y = Math.floor(n / cols);
    partGeo(def);
    const sm = partsMesh([{ id: def.id, c: [0, 0, 0], r: 0, p: 0 }]);
    scene.add(sm.group);
    frameOn(camera, sm.group, 1, 0.82);
    renderer.setViewport(x * size, (rows - 1 - y) * size, size, size);
    renderer.setScissor(x * size, (rows - 1 - y) * size, size, size);
    renderer.render(scene, camera);
    sm.dispose();
    index.set(def.id, n);
  });
  renderer.setScissorTest(false);
  return { url: renderer.domElement.toDataURL('image/png'), size, cols, rows, index };
}
