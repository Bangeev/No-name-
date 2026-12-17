import * as THREE from 'three';
import { fbm3 } from './noise.js';
import { SUN_DIR } from './sky.js';
import { quality } from './quality.js';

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
  const W = quality.level >= 2 ? 1024 : 512, H = W / 2, c = document.createElement('canvas');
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
        // [gfx] soft-edged cracks instead of a hard threshold: no stair-stepped pixel lines
        const crack = Math.max(0, 1 - Math.abs(fbm3(dx * 8, sy * 8, dz * 8, 3, 9) - 0.5) / 0.03);
        col = ramp(PAL.ice, n * 1.2 - 0.1);
        const k = crack * crack * 0.8;
        col = [col[0] * (1 - k * 0.5), col[1] * (1 - k * 0.3), col[2] * (1 - k * 0.1)];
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

// [gfx] Atmosphere: the shell works out how far above the limb each pixel's view ray passes, so the glow peaks
// just outside the surface and fades smoothly into space (no hard outer edge). Sunlit side is brighter, the
// terminator warms to a sunset tint, and a back-lit planet shows a thin forward-scattering halo.
const atmoVert = `varying vec3 vW;
void main(){ vec4 wp = modelMatrix*vec4(position,1.0); vW = wp.xyz; gl_Position = projectionMatrix*viewMatrix*wp; }`;
const atmoFrag = `uniform vec3 color; uniform vec3 sunDir; uniform vec3 center; uniform float radius, shell, aurora, uTime; varying vec3 vW;
float ah(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float an(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(ah(i), ah(i+vec2(1,0)), f.x), mix(ah(i+vec2(0,1)), ah(i+vec2(1,1)), f.x), f.y); }
void main(){
  vec3 d = normalize(vW - cameraPosition);
  vec3 oc = center - cameraPosition;
  float tc = dot(oc, d);
  vec3 cp = cameraPosition + d * tc;                    // closest point of the view ray to the planet centre
  float b = length(cp - center) / radius;
  float h = (b - 1.0) / (shell - 1.0);                  // 0 at the surface, 1 at the top of the shell
  vec3 n = normalize(cp - center);
  float mu = dot(n, sunDir);
  float lit = smoothstep(-0.25, 0.45, mu);
  float glow = b > 1.0 ? exp(-h * 3.2) * (1.0 - smoothstep(0.6, 1.0, h)) : pow(b, 10.0) * 0.55;
  vec3 c = color * (0.04 + lit * 1.6);
  c = mix(c, vec3(1.0, 0.45, 0.2) * 1.4, (1.0 - abs(mu)) * lit * 0.45);   // sunset band
  float fwd = pow(max(dot(d, sunDir), 0.0), 8.0) * smoothstep(0.4, -0.2, mu) * 1.6;  // back-lit halo
  vec3 col = (c + color * fwd) * glow;
  if (aurora > 0.0) {
    // polar curtains on the night side, in the planet's own frame
    // over the disc use where the view ray enters the upper atmosphere; past the limb use the closest point
    float r2 = radius * 1.02;
    float e = r2 * r2 - dot(cp - center, cp - center);
    vec3 lp = normalize(e > 0.0 ? cameraPosition + d * (tc - sqrt(e)) - center : cp - center);
    float lat = abs(lp.y);
    float th = atan(lp.z, lp.x);
    float wob = an(lp.xz * 7.0 + uTime * 0.05) * 6.0;
    float curtain = pow(0.5 + 0.5 * sin(th * 24.0 + wob + uTime * 0.2), 3.0) * (0.4 + 0.6 * an(lp.xz * 15.0 - uTime * 0.1));
    float band = smoothstep(0.72, 0.8, lat) * smoothstep(0.95, 0.85, lat);
    vec3 ac = mix(vec3(0.2, 1.0, 0.55), vec3(0.8, 0.3, 1.0), smoothstep(0.0, 0.6, h));
    col += ac * band * curtain * (1.0 - lit) * aurora * (b > 1.0 ? exp(-h * 2.0) : 0.6);
  }
  gl_FragColor = vec4(col * 1.25, 1.0);
}`;

// Clouds: a thin procedural layer with its own slow drift, lit only by the sun.
const cloudVert = `varying vec3 vP; varying vec3 vN;
void main(){ vP = position; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const cloudFrag = `uniform vec3 sunDir; uniform float uTime, radius; varying vec3 vP; varying vec3 vN;
float ch(vec3 p){ p = fract(p*vec3(443.897,441.423,437.195)); p += dot(p, p.yzx+19.19); return fract((p.x+p.y)*p.z); }
float cn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(ch(i), ch(i+vec3(1,0,0)), f.x), mix(ch(i+vec3(0,1,0)), ch(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(ch(i+vec3(0,0,1)), ch(i+vec3(1,0,1)), f.x), mix(ch(i+vec3(0,1,1)), ch(i+vec3(1,1,1)), f.x), f.y), f.z); }
void main(){
  vec3 p = vP / radius * 3.0;
  float sw = uTime * 0.01;
  p.xz = mat2(cos(sw), -sin(sw), sin(sw), cos(sw)) * p.xz;
  vec3 w = p + vec3(cn(p * 1.5), cn(p * 1.5 + 4.0), cn(p * 1.5 + 9.0)) * 0.9;
  float n = cn(w) * 0.5 + cn(w * 2.1) * 0.27 + cn(w * 4.3) * 0.15 + cn(w * 9.0) * 0.08;
  float bands = 0.6 + 0.4 * sin(vP.y / radius * 9.0 + n * 4.0);
  float a = smoothstep(0.5, 0.75, n * bands + 0.12);
  float lit = smoothstep(-0.12, 0.35, dot(normalize(vN), sunDir));
  gl_FragColor = vec4(vec3(0.95, 0.97, 1.0) * (0.02 + lit * 0.85), a * 0.8);
}`;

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
  { name: 'Ruun', kind: 'rock', pos: [-8000, 1100, -1200], r: 900, atmo: '#ff7a50', seed: 7, cities: true },
  { name: 'Thale', kind: 'ice', pos: [-6000, -800, 3200], r: 1100, atmo: '#6fd6ff', seed: 11, clouds: true, aurora: true },
];

// [gfx] Planet surfaces are lit by the sun alone (no camera fill light), so every world has a real day and
// night side. Ringed worlds get the ring's shadow on the body and the body's shadow on the ring.
const SUN_COL = new THREE.Color(0xfff0dd).multiplyScalar(2.5); // a touch under the scene's sun light: bright ice and gas read without clipping
const PLANET_GLSL = `
uniform vec3 uSunCol, uSunW, uCenter, uRingN; uniform float uRadius, uRingIn, uRingOut, uCities;
uniform sampler2D uRingTex;
varying vec3 vWP; varying vec3 vOP;
float ph(vec3 p){ p = fract(p*vec3(443.897,441.423,437.195)); p += dot(p, p.yzx+19.19); return fract((p.x+p.y)*p.z); }
float pn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(ph(i), ph(i+vec3(1,0,0)), f.x), mix(ph(i+vec3(0,1,0)), ph(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(ph(i+vec3(0,0,1)), ph(i+vec3(1,0,1)), f.x), mix(ph(i+vec3(0,1,1)), ph(i+vec3(1,1,1)), f.x), f.y), f.z); }
`;
function planetMaterial(p, map, ringInfo) {
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.9, metalness: 0 });
  mat.envMapIntensity = 0;
  const u = {
    uSunCol: { value: SUN_COL }, uSunW: { value: SUN_DIR }, uCenter: { value: new THREE.Vector3(...p.pos) },
    uRingN: { value: ringInfo ? ringInfo.normal : new THREE.Vector3(0, 1, 0) }, uRadius: { value: p.r },
    uRingIn: { value: ringInfo ? ringInfo.inner : 0 }, uRingOut: { value: ringInfo ? ringInfo.outer : 0 },
    uRingTex: { value: ringInfo ? ringInfo.tex : null }, uCities: { value: p.cities ? 1 : 0 },
  };
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    const q = quality.level;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vOP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vOP = transformed;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + PLANET_GLSL)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      {
        vec3 sunV = normalize((viewMatrix * vec4(uSunW, 0.0)).xyz);
        float ndl = dot(normal, sunV);
        float shade = 1.0;
        ${ringInfo && q > 0 ? `
        float dn = dot(uSunW, uRingN);
        if (abs(dn) > 1e-3) {
          float t = dot(uCenter - vWP, uRingN) / dn;
          if (t > 0.0) {
            float rr = (length(vWP + uSunW * t - uCenter) - uRingIn) / (uRingOut - uRingIn);
            if (rr > 0.0 && rr < 1.0) shade = 1.0 - texture2D(uRingTex, vec2(rr, 0.5)).a * 0.85;
          }
        }` : ''}
        reflectedLight.directDiffuse = uSunCol * smoothstep(-0.08, 0.6, ndl) * max(ndl + 0.08, 0.0) / 1.08 * RECIPROCAL_PI * diffuseColor.rgb * shade;
        reflectedLight.directSpecular = vec3(0.0);
        reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * 0.22 + diffuseColor.rgb * 0.015; // faint nebula-lit night side
        ${p.cities && q > 0 ? `
        // city lights: clustered on a continental noise, visible only on the night side
        vec3 op = normalize(vOP);
        float pop = smoothstep(0.55, 0.75, pn(op * 3.0 + 2.0) * 0.7 + pn(op * 9.0) * 0.3) * smoothstep(0.05, 0.4, 1.0 - abs(op.y));
        float c1 = smoothstep(0.55, 0.9, pn(op * 140.0)) * 0.7 + smoothstep(0.6, 0.85, pn(op * 45.0 + 7.0)) * 0.5;
        float night = smoothstep(0.08, -0.25, ndl);
        totalEmissiveRadiance += vec3(1.0, 0.62, 0.3) * c1 * pop * night * 0.7;` : ''}
      }`);
  };
  mat.customProgramCacheKey = () => `planet-${p.name}-${Math.min(quality.level, 1)}`;
  return mat;
}
function ringMaterial(p, tex) {
  const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, roughness: 1, depthWrite: false });
  mat.envMapIntensity = 0;
  const u = { uSunCol: { value: SUN_COL }, uSunW: { value: SUN_DIR }, uCenter: { value: new THREE.Vector3(...p.pos) }, uRadius: { value: p.r } };
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSunCol, uSunW, uCenter; uniform float uRadius; varying vec3 vWP;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      {
        // planet shadow: does the ray toward the sun hit the planet?
        vec3 oc = vWP - uCenter;
        float b = dot(oc, uSunW), c = dot(oc, oc) - uRadius * uRadius;
        float lit = 1.0;
        if (b < 0.0) lit = smoothstep(-uRadius * 0.04, uRadius * 0.04, sqrt(max(c - b * b + uRadius * uRadius, 0.0)) - uRadius);
        vec3 sunV = normalize((viewMatrix * vec4(uSunW, 0.0)).xyz);
        reflectedLight.directDiffuse = uSunCol * (0.3 + 0.7 * abs(dot(normal, sunV))) * RECIPROCAL_PI * diffuseColor.rgb * lit;
        reflectedLight.directSpecular = vec3(0.0);
        reflectedLight.indirectDiffuse *= 0.3;
      }`);
  };
  mat.customProgramCacheKey = () => 'planet-ring';
  return mat;
}

export function createPlanets(scene) {
  const list = PLANETS.map(p => {
    const group = new THREE.Group();
    group.position.fromArray(p.pos);
    let ringInfo = null, ring = null;
    if (p.ring) {
      const inner = p.r * 1.35, outer = p.r * 2.3;
      const rg = new THREE.RingGeometry(inner, outer, 160, 1);
      const pos = rg.attributes.position, uv = rg.attributes.uv, v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i); uv.setXY(i, (v.length() - inner) / (outer - inner), 0.5); }
      const tex = ringTexture();
      ring = new THREE.Mesh(rg, ringMaterial(p, tex));
      ring.rotation.x = -Math.PI / 2 + 0.35; ring.rotation.y = 0.2;
      ring.updateMatrix();
      ringInfo = { normal: new THREE.Vector3(0, 0, 1).applyQuaternion(ring.quaternion), inner, outer, tex };
    }
    const body = new THREE.Mesh(new THREE.SphereGeometry(p.r, 96, 64), planetMaterial(p, planetTexture(p.kind, p.seed), ringInfo));
    body.rotation.z = 0.3;
    group.add(body);
    let clouds = null;
    if (p.clouds) {
      clouds = new THREE.Mesh(new THREE.SphereGeometry(p.r * 1.012, 72, 40), new THREE.ShaderMaterial({
        uniforms: { sunDir: { value: SUN_DIR }, uTime: { value: 0 }, radius: { value: p.r * 1.012 } },
        vertexShader: cloudVert, fragmentShader: cloudFrag, transparent: true, depthWrite: false,
      }));
      clouds.rotation.z = 0.3;
      clouds.onBeforeRender = () => { clouds.material.uniforms.uTime.value = performance.now() / 1000; };
      group.add(clouds);
    }
    const shell = 1.07;
    const atmo = new THREE.Mesh(new THREE.SphereGeometry(p.r * shell, 64, 48), new THREE.ShaderMaterial({
      uniforms: { color: { value: new THREE.Color(p.atmo) }, sunDir: { value: SUN_DIR }, center: { value: group.position }, radius: { value: p.r },
        shell: { value: shell }, aurora: { value: 0 }, uTime: { value: 0 } },
      vertexShader: atmoVert, fragmentShader: atmoFrag,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    }));
    if (p.aurora) atmo.onBeforeRender = () => { atmo.material.uniforms.uTime.value = performance.now() / 1000; };
    group.add(atmo);
    if (ring) group.add(ring);
    scene.add(group);
    const apply = () => {
      if (clouds) clouds.visible = quality.level > 0;
      atmo.material.uniforms.aurora.value = p.aurora && quality.level > 0 ? 1 : 0;
      body.material.needsUpdate = true;
    };
    apply(); quality.onChange(apply);
    return { ...p, group, body, position: group.position };
  });
  return list;
}
