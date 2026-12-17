// Force-field shader shared by ship shields and the outpost bubble.
// Geometry is a unit sphere scaled to the shield's ellipsoid radii (uRadii). The lattice is a triplanar hex grid in
// metric space so cells keep the same size on long and flat hulls. Impacts are uniform arrays: uHits[i] = (unit
// direction, age 0..1; >= 1 means unused), uHitP[i] = (strength, spread, hot, 0).
import * as THREE from 'three';
import { quality } from '../quality.js';

export const MAX_HITS = 8;

const vert = /* glsl */`
uniform vec3 uRadii;
varying vec3 vU; varying vec3 vM; varying vec3 vN; varying vec3 vV;
void main(){
  vU = normalize(position);
  vM = position * uRadii;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * (normal / (uRadii * uRadii)));
  vV = cameraPosition - wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const frag = /* glsl */`
uniform vec4 uHits[HITS]; uniform vec4 uHitP[HITS];
uniform vec3 uColA, uColB, uColHot, uFacing;
uniform float uLoad, uTime, uCollapse, uFlicker, uFaceAmt, uRad, uCell, uAlpha, uIdle;
varying vec3 vU; varying vec3 vM; varying vec3 vN; varying vec3 vV;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
// x: distance to the nearest hex edge (0 on the edge, 0.5 at the centre); yz: cell id
vec3 hexc(vec2 uv){
  const vec2 r = vec2(1.0, 1.7320508); const vec2 h = vec2(0.5, 0.8660254);
  vec2 a = mod(uv, r) - h; vec2 b = mod(uv - h, r) - h;
  vec2 g = dot(a, a) < dot(b, b) ? a : b;
  vec2 q = abs(g);
  return vec3(0.5 - max(dot(q, vec2(0.5, 0.8660254)), q.x), uv - g);
}
void main(){
  vec3 N = normalize(vN), V = normalize(vV);
  float fres = 1.0 - abs(dot(N, V));
  fres = fres * fres * (0.6 + 0.4 * fres);
  // ---- hex lattice ----
  float edge = 0.5; vec2 id = vec2(0.0);
#if HEX == 2
  vec3 w = abs(vU); w = w * w; w = w * w; w /= dot(w, vec3(1.0));
  vec3 hx = hexc(vM.zy * uCell), hy = hexc(vM.xz * uCell), hz = hexc(vM.xy * uCell);
  edge = hx.x * w.x + hy.x * w.y + hz.x * w.z;
  id = w.x > w.y && w.x > w.z ? hx.yz : w.y > w.z ? hy.yz + 17.0 : hz.yz + 41.0;
#elif HEX == 1
  vec3 w = abs(vU);
  vec3 hh = w.x > w.y && w.x > w.z ? hexc(vM.zy * uCell) : w.y > w.z ? hexc(vM.xz * uCell) : hexc(vM.xy * uCell);
  edge = hh.x; id = hh.yz;
#endif
  float aa = max(fwidth(edge), 0.004);
  float line = 1.0 - smoothstep(0.0, aa * 1.6 + 0.02, edge);
  float cellH = h21(id);
  // ---- impacts ----
  float spot = 0.0, ring = 0.0, reveal = 0.0, hot = 0.0;
  for (int i = 0; i < HITS; i++) {
    vec4 H = uHits[i];
    if (H.w >= 1.0) continue;
    vec4 P = uHitP[i];
    float d = length(vU - H.xyz), k = 1.0 - H.w, s = P.y;
    float is = 1.0 / (s * s);
    spot += exp(-d * d * 34.0 * is) * k * k * P.x;
    ring += exp(-pow((d - H.w * 1.35 * s) * 10.0 / s, 2.0)) * k * P.x;
    reveal += exp(-d * d * 7.0 * is) * k * (0.35 + 0.65 * k);
    hot = max(hot, P.z * k * exp(-d * d * 9.0 * is));
  }
  reveal = min(reveal, 1.5);
  vec3 col = mix(uColA, uColB, uLoad);
  float face = max(0.0, dot(vU, uFacing)) * uFaceAmt;
  float lat = fres * (0.35 + face * 0.9) + reveal;
  float e = spot * 1.7 + ring * 0.85 + line * lat * (0.55 + spot) + fres * (uIdle + reveal * 0.22 + face * 0.4);
  // radiation crawl: noisy violet sheets drifting over the field
  if (uRad > 0.0) {
    float c = sin(dot(vM, vec3(0.9, 0.6, 0.75)) * 0.9 + uTime * 2.7 + cellH * 6.283) * sin(dot(vM, vec3(-0.5, 0.8, 0.3)) * 1.3 - uTime * 1.9);
    float r = uRad * (smoothstep(0.2, 0.9, c) * (0.4 + line) + fres * 0.5);
    e += r; col = mix(col, vec3(0.72, 0.42, 1.0), clamp(uRad * 0.7 + r * 1.5, 0.0, 0.85));
  }
  // reboot flicker: cells snap back on one by one
  if (uFlicker > 0.0) {
    float on = step(cellH, uFlicker) * step(0.45, fract(sin(floor(uTime * 22.0) * 7.31 + cellH * 41.0) * 43758.5453));
    e += on * (line * 1.4 + 0.1) * (0.4 + fres) + fres * 0.35 * uFlicker;
  }
  // collapse: the whole lattice lights up, then cells burn out in random order
  if (uCollapse < 1.0) {
    float l = (uCollapse - cellH * 0.6) / 0.3;
    float pre = 1.0 - step(0.0, l);
    float burn = l >= 0.0 && l < 1.0 ? 1.0 - l : 0.0;
    e += pre * (line * 1.5 + fres * 0.7 + 0.1) + burn * burn * (line * 3.5 + 0.6) + exp(-uCollapse * 12.0) * (0.8 + fres * 2.0);
    col = mix(col, uColHot, 0.35 + 0.4 * burn);
  }
  col = mix(col, uColHot, clamp(hot, 0.0, 1.0));
  gl_FragColor = vec4(col * e * uAlpha, 1.0);
}`;

const hexLevel = () => (quality.level >= 2 ? 2 : 1);
const hitCount = () => (quality.level === 0 ? 4 : MAX_HITS);
const mats = new Set();
quality.onChange(() => mats.forEach(m => {
  const H = hexLevel(), N = hitCount();
  if (m.defines.HEX !== H || m.defines.HITS !== N) { m.defines.HEX = H; m.defines.HITS = N; m.needsUpdate = true; }
}));

export const SHIELD_COLORS = {
  calm: new THREE.Color('#4fc4ff'), // full shield
  load: new THREE.Color('#c25cff'), // nearly drained
  hot: new THREE.Color('#ff6a3a'),  // collapse and hull hits
};

// A new material per shield (its uniforms are its own); all of them share one compiled program per quality tier.
export function createShieldMaterial(opts = {}) {
  const m = new THREE.ShaderMaterial({
    defines: { HEX: hexLevel(), HITS: hitCount() },
    uniforms: {
      uHits: { value: Array.from({ length: MAX_HITS }, () => new THREE.Vector4(0, 0, 1, 1)) },
      uHitP: { value: Array.from({ length: MAX_HITS }, () => new THREE.Vector4(1, 1, 0, 0)) },
      uRadii: { value: new THREE.Vector3(1, 1, 1) },
      uColA: { value: (opts.colA || SHIELD_COLORS.calm).clone() },
      uColB: { value: (opts.colB || SHIELD_COLORS.load).clone() },
      uColHot: { value: (opts.colHot || SHIELD_COLORS.hot).clone() },
      uFacing: { value: new THREE.Vector3(0, 0, -1) },
      uLoad: { value: 0 }, uTime: { value: 0 }, uCollapse: { value: 1 }, uFlicker: { value: 0 }, uFaceAmt: { value: 0 },
      uRad: { value: 0 }, uCell: { value: opts.cell ?? 0.55 }, uAlpha: { value: opts.alpha ?? 1 }, uIdle: { value: opts.idle ?? 0 },
    },
    vertexShader: vert, fragmentShader: frag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
  });
  mats.add(m);
  const dispose = m.dispose.bind(m);
  m.dispose = () => { mats.delete(m); dispose(); };
  return m;
}

export const SHIELD_GEO = new THREE.SphereGeometry(1, 48, 32);
