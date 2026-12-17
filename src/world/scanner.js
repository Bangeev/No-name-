// Scanner pulse visual: a bright shell that sweeps out from the ship, with a faint grid.
import * as THREE from 'three';

export const SCAN_RANGE = 5000;      // POIs inside this radius are identified and saved
export const SIGNAL_RANGE = 11000;   // POIs inside this radius show as unknown signals for a while
export const DEPOSIT_RANGE = 1600;   // asteroid deposits highlighted
export const SCAN_COOLDOWN = 6;
const SWEEP = 2.4;

export function createScannerFx(scene) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uK: { value: 0 } },
    vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main(){ vP = position; vec4 wp = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `uniform float uK; varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main(){
        float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 3.0);
        vec3 p = normalize(vP);
        float lat = abs(fract(asin(p.y) * 6.0) - 0.5), lon = abs(fract(atan(p.z, p.x) * 3.8197) - 0.5);
        float grid = smoothstep(0.47, 0.5, max(lat, lon)) * 0.5;
        float fade = (1.0 - uK) * (1.0 - uK);
        gl_FragColor = vec4(vec3(0.35, 0.85, 1.0) * (rim * 1.8 + grid * 0.32) * fade, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
  mesh.visible = false; mesh.frustumCulled = false;
  scene.add(mesh);
  let t = -1;
  return {
    start(pos) { t = 0; mesh.position.copy(pos); mesh.visible = true; },
    update(dt, pos) {
      if (t < 0) return;
      t += dt;
      const k = Math.min(1, t / SWEEP);
      mesh.position.copy(pos);
      mesh.scale.setScalar(20 + (1 - Math.pow(1 - k, 2.2)) * SCAN_RANGE);
      mat.uniforms.uK.value = k;
      if (k >= 1) { t = -1; mesh.visible = false; }
    },
  };
}
