import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { quality } from './quality.js';
import { SUN_DIR } from './sky.js';

// Post-processing per tier:
//   low    : scene -> bloom (quarter-res chain) -> grade (ACES, vignette, dither)
//   medium : scene -> bloom -> grade + sun flare -> FXAA
//   high   : 4x MSAA scene -> bloom -> grade + sun flare and starburst
//   ultra  : high + edge chromatic aberration and film grain
const BLOOM = [
  { strength: 0.55, radius: 0.35, threshold: 0.95, scale: 0.5 },
  { strength: 0.62, radius: 0.42, threshold: 0.9, scale: 1 },
  { strength: 0.65, radius: 0.45, threshold: 0.9, scale: 1 },
  { strength: 0.68, radius: 0.48, threshold: 0.88, scale: 1 },
];
const SUN_R = 0.0215; // angular radius of the sun disc drawn by sky.js

const gradeVert = /* glsl */`
uniform sampler2D tDiffuse; uniform vec2 uSun, uSunR; uniform float uSunOn;
varying vec2 vUv; varying float vVis;
void main(){
  vUv = uv; vVis = 0.0;
#ifdef FLARE
  // Occlusion test done once per vertex: how much of the sun disc is still blazing in the HDR frame.
  if (uSunOn > 0.0) {
    float v = 0.0;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.7854;
      vec3 c = textureLod(tDiffuse, uSun + vec2(cos(a), sin(a)) * uSunR * (i < 4 ? 0.35 : 0.75), 0.0).rgb;
      v += smoothstep(4.0, 10.0, dot(c, vec3(0.2126, 0.7152, 0.0722)));
    }
    vec3 c0 = textureLod(tDiffuse, uSun, 0.0).rgb;
    vVis = (v + 2.0 * smoothstep(4.0, 10.0, dot(c0, vec3(0.2126, 0.7152, 0.0722)))) / 10.0 * uSunOn;
  }
#endif
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const gradeFrag = /* glsl */`
uniform sampler2D tDiffuse; uniform vec2 uSun, uRes; uniform float uAspect, uTime, uExposure;
varying vec2 vUv; varying float vVis;
float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 sfRRT(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
vec3 sfAces(vec3 c){
  const mat3 I = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 O = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  return clamp(O * sfRRT(I * (c * uExposure / 0.6)), 0.0, 1.0);
}
vec3 sfSrgb(vec3 c){ return mix(pow(c, vec3(1.0 / 2.4)) * 1.055 - 0.055, c * 12.92, step(c, vec3(0.0031308))); }
float ghost(vec2 uv, vec2 p, float r){ float d = length((uv - p) * vec2(uAspect, 1.0)); return smoothstep(r, r * 0.55, d) * (0.6 + 0.4 * smoothstep(r * 0.4, r, d)); }
void main(){
  vec2 uv = vUv;
#ifdef CHROMA
  vec2 cc = uv - 0.5; vec2 off = cc * dot(cc, cc) * 0.014;
  vec3 col = vec3(texture2D(tDiffuse, uv + off).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - off).b);
#else
  vec3 col = texture2D(tDiffuse, uv).rgb;
#endif
#ifdef FLARE
  if (vVis > 0.001) {
    vec2 ts = (uv - uSun) * vec2(uAspect, 1.0);
    float dist = length(ts);
    vec3 fl = vec3(1.0, 0.8, 0.6) * 0.05 / (1.0 + dist * dist * 30.0);                    // veiling glare
    fl += vec3(0.5, 0.68, 1.0) * exp(-abs(ts.y) * 160.0) * exp(-abs(ts.x) * 2.6) * 0.55; // anamorphic streak
    vec2 axis = vec2(0.5) - uSun;
    fl += vec3(0.35, 0.55, 1.0) * ghost(uv, uSun + axis * 1.45, 0.05) * 0.10;
    fl += vec3(1.0, 0.55, 0.3) * ghost(uv, uSun + axis * 1.9, 0.11) * 0.06;
    fl += vec3(0.5, 1.0, 0.6) * ghost(uv, uSun + axis * 2.35, 0.03) * 0.12;
    fl += vec3(0.8, 0.45, 1.0) * ghost(uv, uSun + axis * 0.55, 0.022) * 0.10;
  #ifdef STARBURST
    float ang = atan(ts.y, ts.x);
    float rays = pow(abs(cos(ang * 3.0)), 60.0) + 0.5 * pow(abs(cos(ang * 3.0 + 0.5236)), 120.0);
    fl += vec3(1.0, 0.88, 0.75) * rays * exp(-dist * 9.0) * 0.5;
  #endif
    col += fl * vVis;
  }
#endif
  col = sfAces(col);
  // gentle grade: cool shadows, warm highlights
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col *= mix(vec3(0.94, 0.98, 1.06), vec3(1.03, 1.0, 0.96), smoothstep(0.1, 0.7, l));
  vec2 v = (uv - 0.5) * vec2(uAspect * 0.75, 1.0);
  col *= 1.0 - 0.32 * smoothstep(0.25, 0.95, dot(v, v) * 1.6);
  col = sfSrgb(col);
  float n = hash(uv * uRes + fract(uTime) * 61.0);
#ifdef GRAIN
  col += (n - 0.5) * 0.024 * (1.0 - l * 0.7);
#endif
  col += (hash(uv * uRes + 17.0) - 0.5) / 255.0; // dither: no banding in dark gradients
  gl_FragColor = vec4(col, 1.0);
}`;

export function createPost(renderer, scene, camera) {
  let composer, bloom, grade, fxaa, level = -1, w = innerWidth, h = innerHeight, pr = renderer.getPixelRatio();
  const _v = new THREE.Vector3(), _f = new THREE.Vector3();

  function build() {
    composer?.passes.forEach(p => p.dispose?.()); composer?.dispose();
    level = quality.level;
    pr = renderer.getPixelRatio();
    const rt = new THREE.WebGLRenderTarget(w * pr, h * pr, { type: THREE.HalfFloatType, samples: level >= 2 ? 4 : 0 });
    composer = new EffectComposer(renderer, rt);
    composer.addPass(new RenderPass(scene, camera));
    const B = BLOOM[level];
    bloom = new UnrealBloomPass(new THREE.Vector2(w, h), B.strength, B.radius, B.threshold);
    const setSize = bloom.setSize.bind(bloom);
    bloom.setSize = (x, y) => setSize(Math.max(1, Math.round(x * B.scale)), Math.max(1, Math.round(y * B.scale)));
    composer.addPass(bloom);
    const defines = {};
    if (level >= 1) defines.FLARE = '';
    if (level >= 2) defines.STARBURST = '';
    if (level >= 3) { defines.CHROMA = ''; defines.GRAIN = ''; }
    grade = new ShaderPass(new THREE.ShaderMaterial({
      defines, vertexShader: gradeVert, fragmentShader: gradeFrag,
      uniforms: { tDiffuse: { value: null }, uSun: { value: new THREE.Vector2() }, uSunR: { value: new THREE.Vector2() }, uSunOn: { value: 0 },
        uRes: { value: new THREE.Vector2() }, uAspect: { value: 1 }, uTime: { value: 0 }, uExposure: { value: 1.05 } },
    }));
    composer.addPass(grade);
    fxaa = null;
    if (level === 1) { fxaa = new ShaderPass(FXAAShader); composer.addPass(fxaa); }
    resize();
  }
  function resize() {
    pr = renderer.getPixelRatio();
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    grade.uniforms.uRes.value.set(w * pr, h * pr);
    grade.uniforms.uAspect.value = w / h;
    fxaa?.material.uniforms.resolution.value.set(1 / (w * pr), 1 / (h * pr));
  }
  function updateSun() {
    const u = grade.uniforms;
    camera.getWorldDirection(_f);
    _v.copy(camera.position).addScaledVector(SUN_DIR, 1000).project(camera);
    const facing = _f.dot(SUN_DIR);
    const on = facing > 0 && Math.abs(_v.x) < 1.1 && Math.abs(_v.y) < 1.1;
    u.uSunOn.value = on ? THREE.MathUtils.smoothstep(1.1 - Math.max(Math.abs(_v.x), Math.abs(_v.y)), 0, 0.15) : 0;
    u.uSun.value.set(_v.x * 0.5 + 0.5, _v.y * 0.5 + 0.5);
    const ry = SUN_R / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * 0.5;
    u.uSunR.value.set(ry * h / w, ry);
  }
  build();
  quality.onChange(build);
  return {
    get composer() { return composer; },
    get bloom() { return bloom; },
    setSize(W, H) { w = W; h = H; resize(); },
    render() {
      if (renderer.getPixelRatio() !== pr) resize(); // dynamic resolution elsewhere may change it
      grade.uniforms.uTime.value = performance.now() / 1000;
      updateSun();
      composer.render();
    },
    // Render another scene/camera through the same pipeline (e.g. the shipyard), sun flare off.
    renderWith(sc, cam) {
      if (renderer.getPixelRatio() !== pr) resize();
      const rp = composer.passes[0], s0 = rp.scene, c0 = rp.camera;
      rp.scene = sc; rp.camera = cam; grade.uniforms.uSunOn.value = 0;
      composer.render();
      rp.scene = s0; rp.camera = c0;
    },
  };
}
