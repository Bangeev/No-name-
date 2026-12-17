import * as THREE from 'three';
import { quality } from './quality.js';
import { mulberry32 } from './noise.js';
import { NovaFx } from './systems/nova.js'; // [shields]

// Lightweight combat and flight effects. Every system is a handful of pooled meshes that are hidden
// (zero draw calls) while idle. Call fx.init(scene) once and fx.update(dt, camera, warp) every frame.

const additive = (opts) => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, ...opts });
const quadVert = /* glsl */`varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

// ---------- mining / combat beam ----------
const beamFrag = /* glsl */`
uniform vec3 uCol; uniform float uLen, uTime, uHit;
varying vec2 vUv;
void main(){
  float x = vUv.x, y = vUv.y * 0.5 + 0.5;                       // x across the beam, y from muzzle (0) to target (1)
  float wob = 0.85 + 0.15 * sin(y * uLen * 0.35 - uTime * 55.0) + 0.08 * sin(y * uLen * 1.3 + uTime * 31.0);
  float core = exp(-x * x * 70.0);
  float glow = exp(-x * x * 7.0) * 0.55 * wob;
  float ends = smoothstep(0.0, 0.015, y) * mix(1.0 - smoothstep(0.8, 1.0, y), 1.0, uHit);
  vec3 col = (vec3(1.0) * core * 2.0 + uCol * (glow * 1.3 + core * 1.0)) * ends;
  gl_FragColor = vec4(col, 1.0);
}`;
// ---------- impact flare + heat glow (one billboard) ----------
const flareFrag = /* glsl */`
uniform vec3 uCol; uniform float uTime, uHeat, uOn;
varying vec2 vUv;
void main(){
  float r = length(vUv);
  float a = atan(vUv.y, vUv.x) + uTime * 1.7;
  float flick = 0.8 + 0.2 * sin(uTime * 63.0) * sin(uTime * 37.0 + 1.0);
  float spikes = pow(abs(cos(a * 2.0)), 24.0) * exp(-r * 5.0) * 1.2;
  float hot = exp(-r * r * 60.0) * 3.0 + exp(-r * r * 9.0) * 0.9;
  vec3 col = (vec3(1.0, 0.95, 0.9) * hot + uCol * (spikes + exp(-r * 3.5) * 0.35)) * flick * uOn;
  col += vec3(1.0, 0.35, 0.08) * exp(-r * r * 5.0) * uHeat * 1.3;  // rock heating up under the beam
  gl_FragColor = vec4(col * smoothstep(1.0, 0.7, r), 1.0);
}`;
// ---------- explosion shockwave ring + flash ----------
const boomFrag = /* glsl */`
uniform float uAge, uFlash; uniform vec3 uCol;
varying vec2 vUv;
void main(){
  float r = length(vUv), a = uAge;
  float w = 0.03 + 0.1 * a;
  float ring = exp(-pow((r - mix(0.12, 0.95, sqrt(a))) / w, 2.0)) * pow(1.0 - a, 1.6);
  float flash = (exp(-r * r * 26.0) * 4.0 + exp(-r * r * 5.0) * 0.6) * pow(1.0 - a, 5.0) * uFlash;
  vec3 col = uCol * ring * 0.9 + mix(uCol, vec3(1.0, 0.95, 0.85), 0.6) * flash;
  gl_FragColor = vec4(col * smoothstep(1.0, 0.85, r), 1.0);
}`;
// ---------- shield bubble ----------
const shieldVert = /* glsl */`
varying vec3 vL; varying vec3 vN; varying vec3 vV;
void main(){
  vL = normalize(position);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const shieldFrag = /* glsl */`
uniform vec3 uHit[4]; uniform float uAge[4]; uniform vec3 uCol; uniform float uTime;
varying vec3 vL; varying vec3 vN; varying vec3 vV;
float h(vec3 p){ p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
void main(){
  float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
  // faint cellular lattice
  vec3 q = vL * 9.0; vec3 c = floor(q); vec3 f = fract(q) - 0.5;
  float cell = smoothstep(0.38, 0.5, max(max(abs(f.x), abs(f.y)), abs(f.z))) * (0.5 + 0.5 * h(c));
  float e = 0.0, glow = 0.0;
  for (int i = 0; i < 4; i++) {
    float a = uAge[i];
    if (a >= 1.0) continue;
    float d = distance(vL, uHit[i]);
    float k = 1.0 - a;
    e += exp(-d * d * 28.0) * k * k * 2.4;                                   // impact spot
    e += exp(-pow((d - a * 1.6) * 11.0, 2.0)) * k * k * 0.7;                     // ripple across the bubble
    glow = max(glow, k * k);
  }
  float a = (e * (0.55 + 0.9 * cell) + fres * glow * 0.35) * (0.3 + 0.7 * fres);
  gl_FragColor = vec4(uCol * a, 1.0);
}`;
// ---------- warp streaks (computed in the vertex shader) ----------
const warpVert = /* glsl */`
attribute vec4 aSeed; attribute float aEnd;
uniform float uTime, uWarp;
varying float vA;
void main(){
  float ang = aSeed.x * 6.2832, rad = mix(9.0, 46.0, aSeed.y);
  float z = -260.0 + fract(aSeed.z + uTime * (0.55 + 0.4 * aSeed.w)) * 280.0;  // streams toward the camera
  float len = (18.0 + 50.0 * aSeed.w) * uWarp;
  vec3 p = vec3(cos(ang) * rad, sin(ang) * rad * 0.7, z - aEnd * len);
  vA = (1.0 - aEnd) * smoothstep(-260.0, -150.0, z) * smoothstep(20.0, 0.0, z) * uWarp;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const warpFrag = /* glsl */`varying float vA; void main(){ gl_FragColor = vec4(vec3(0.55, 0.75, 1.0) * vA * 2.2, 1.0); }`;

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _n = new THREE.Vector3(), BEAM_COL = new THREE.Color('#7fe8ff'), _box = new THREE.Box3(), _bb = new THREE.Box3();
const BOOMS = 6;

class Fx {
  init(scene) {
    this.scene = scene; this.t = 0;
    const quad = new THREE.PlaneGeometry(2, 2);
    // beam
    this.beamMat = additive({ vertexShader: quadVert, fragmentShader: beamFrag, side: THREE.DoubleSide,
      uniforms: { uCol: { value: new THREE.Color() }, uLen: { value: 1 }, uTime: { value: 0 }, uHit: { value: 0 } } });
    this.beamMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.beamMat);
    this.beamMesh.matrixAutoUpdate = false; this.beamMesh.frustumCulled = false; this.beamMesh.visible = false;
    this.beamMesh.renderOrder = 10;
    scene.add(this.beamMesh);
    this.beamOn = false; this.beamFrom = new THREE.Vector3(); this.beamTo = new THREE.Vector3(); this.beamHit = false;
    // flare
    this.flareMat = additive({ vertexShader: quadVert, fragmentShader: flareFrag, depthTest: false,
      uniforms: { uCol: { value: new THREE.Color() }, uTime: { value: 0 }, uHeat: { value: 0 }, uOn: { value: 1 } } });
    this.flare = new THREE.Mesh(quad, this.flareMat);
    this.flare.visible = false; this.flare.frustumCulled = false; this.flare.renderOrder = 11;
    scene.add(this.flare);
    this.heat = 0; this.heatPos = new THREE.Vector3(); this.flareFade = 0;
    // explosions
    this.booms = Array.from({ length: BOOMS }, (_, i) => {
      const mat = additive({ vertexShader: quadVert, fragmentShader: boomFrag, side: THREE.DoubleSide,
        uniforms: { uAge: { value: 1 }, uFlash: { value: 1 }, uCol: { value: new THREE.Color() } } });
      const mesh = new THREE.Mesh(quad, mat);
      mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 12;
      scene.add(mesh);
      return { mesh, age: 1, life: 1, billboard: true, size: 1 };
    });
    this.boomIdx = 0;
    // shield
    this.shieldMat = additive({ vertexShader: shieldVert, fragmentShader: shieldFrag,
      uniforms: { uHit: { value: Array.from({ length: 4 }, () => new THREE.Vector3(0, 0, 1)) }, uAge: { value: [1, 1, 1, 1] },
        uCol: { value: new THREE.Color('#5fc8ff') }, uTime: { value: 0 } } });
    this.shield = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), this.shieldMat);
    this.shield.visible = false; this.shield.renderOrder = 13;
    this.shieldIdx = 0; this.shieldGroup = null; this.shieldSized = 0;
    // warp streaks
    const N = 140, pos = new Float32Array(N * 6), seed = new Float32Array(N * 8), end = new Float32Array(N * 2);
    const rnd = mulberry32(7);
    for (let i = 0; i < N; i++) {
      const s = [rnd(), rnd(), rnd(), rnd()];
      seed.set(s, i * 8); seed.set(s, i * 8 + 4); end[i * 2] = 0; end[i * 2 + 1] = 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    this.warpMat = additive({ vertexShader: warpVert, fragmentShader: warpFrag, uniforms: { uTime: { value: 0 }, uWarp: { value: 0 } } });
    this.warp = new THREE.LineSegments(g, this.warpMat);
    this.warp.frustumCulled = false; this.warp.visible = false; this.warpN = N;
    this.warpAmt = 0;
    this.novaFx = new NovaFx().init(scene); // [shields]
    return this;
  }

  // [shields] Expanding nova shockwave: flash, light, refracting shell and rings, debris sparks. See systems/nova.js.
  nova(position, radius = 60, duration = 1.8) { return this.novaFx.spawn(position, radius, duration); }

  // Call every frame the laser fires. color: hit colour (CSS/Color) or null when the beam hits nothing.
  beam(from, to, color) {
    this.beamOn = true; this.beamFrom.copy(from); this.beamTo.copy(to); this.beamHit = !!color;
    if (color) {
      this.flareMat.uniforms.uCol.value.set(color);
      if (this.heatPos.distanceToSquared(to) > 36) { this.heatPos.copy(to); this.heat *= 0.5; }
    }
  }

  // Shockwave ring and flash. scale ~1 for a raider, larger for the player ship.
  explosion(pos, scale = 1, color = '#ff8a3a') {
    const spawn = (billboard, size, life, flash) => {
      const b = this.booms[this.boomIdx]; this.boomIdx = (this.boomIdx + 1) % BOOMS;
      b.mesh.position.copy(pos); b.mesh.visible = true; b.billboard = billboard; b.size = size; b.age = 0; b.life = life;
      b.mesh.material.uniforms.uFlash.value = flash; b.mesh.material.uniforms.uCol.value.set(color);
      if (!billboard) b.mesh.quaternion.setFromUnitVectors(_a.set(0, 0, 1), _b.randomDirection());
      b.mesh.scale.setScalar(size * 0.1);
    };
    spawn(true, 26 * scale, 0.8, 1);
    if (quality.level >= 2) spawn(false, 42 * scale, 1.2, 0);
  }

  // Bubble flash where a bolt struck the ship. absorbed=false (hull damage) flashes hot red instead.
  shieldHit(group, from, absorbed = true) {
    if (!group || !from) return;
    if (this.shieldGroup !== group) { this.shield.removeFromParent(); group.add(this.shield); this.shieldGroup = group; this.shieldSized = 0; }
    if (this.shieldSized++ % 20 === 0) this.fitShield(group);
    group.updateMatrixWorld();
    const local = group.worldToLocal(_a.copy(from)).sub(this.shield.position).divide(this.shield.scale);
    if (local.lengthSq() < 1e-6) local.set(0, 0, -1);
    local.normalize();
    const i = this.shieldIdx; this.shieldIdx = (i + 1) % 4;
    this.shieldMat.uniforms.uHit.value[i].copy(local);
    this.shieldMat.uniforms.uAge.value[i] = 0;
    this.shieldMat.uniforms.uCol.value.set(absorbed ? '#5fc8ff' : '#ff5a3a');
    this.shield.visible = true;
  }
  // Size the bubble to whatever ship is attached (block-built ships vary in shape).
  fitShield(group) {
    this.shield.visible = false;
    group.updateMatrixWorld(true);
    _m.copy(group.matrixWorld).invert();
    _box.makeEmpty();
    group.traverse(o => {
      if (!o.isMesh || o === this.shield || !o.geometry) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      _bb.copy(o.geometry.boundingBox).applyMatrix4(_m2.multiplyMatrices(_m, o.matrixWorld));
      _box.union(_bb);
    });
    if (_box.isEmpty()) _box.set(_a.set(-8, -3, -8), _b.set(8, 3, 8));
    _box.getCenter(this.shield.position);
    _box.getSize(_a).multiplyScalar(0.62);
    const m = Math.max(_a.x, _a.y, _a.z);
    _a.lerp(_b.setScalar(m), 0.45).addScalar(2.5); // rounder than the hull's box, still hugging long or flat ships
    this.shield.scale.copy(_a);
  }

  update(dt, camera, warp = 0) {
    this.t += dt;
    this.novaFx.update(dt, camera); // [shields]
    const t = this.t, q = quality.level;
    // beam
    const bm = this.beamMesh;
    bm.visible = this.beamOn;
    if (this.beamOn) {
      const axis = _a.subVectors(this.beamTo, this.beamFrom); const len = axis.length();
      const mid = _b.copy(this.beamFrom).addScaledVector(axis, 0.5);
      axis.divideScalar(Math.max(len, 1e-4));
      const side = _c.subVectors(camera.position, mid).cross(axis);
      if (side.lengthSq() < 1e-6) side.set(1, 0, 0).cross(axis);
      side.normalize();
      const w = 0.75 + Math.min(len, 400) * 0.003;
      const nrm = _n.crossVectors(side, axis);
      bm.matrix.makeBasis(side.multiplyScalar(w), axis.multiplyScalar(len), nrm).setPosition(mid);
      bm.matrixWorldNeedsUpdate = true;
      this.beamMat.uniforms.uLen.value = len; this.beamMat.uniforms.uTime.value = t; this.beamMat.uniforms.uHit.value = this.beamHit ? 1 : 0;
      this.beamMat.uniforms.uCol.value.copy(this.beamHit ? this.flareMat.uniforms.uCol.value : BEAM_COL).lerp(BEAM_COL, 0.5);
    }
    // flare + heat
    const hitting = this.beamOn && this.beamHit;
    this.heat = hitting ? Math.min(1, this.heat + dt * 0.5) : Math.max(0, this.heat - dt * 0.7);
    this.flareFade = hitting ? 1 : Math.max(0, this.flareFade - dt * 6);
    this.flare.visible = this.flareFade > 0 || (q > 0 && this.heat > 0.01);
    if (this.flare.visible) {
      // pull the flare slightly toward the camera so it isn't swallowed by the rock it sits on
      const p = hitting ? this.beamTo : this.heatPos;
      const d = camera.position.distanceTo(p);
      this.flare.position.copy(p).addScaledVector(_a.subVectors(camera.position, p).normalize(), Math.min(4, d * 0.1));
      this.flare.quaternion.copy(camera.quaternion);
      this.flare.scale.setScalar(5 + d * 0.025);
      const u = this.flareMat.uniforms;
      u.uTime.value = t; u.uHeat.value = q > 0 ? this.heat : 0; u.uOn.value = this.flareFade;
    }
    this.beamOn = false;
    // explosions
    for (const b of this.booms) {
      if (!b.mesh.visible) continue;
      b.age += dt / b.life;
      if (b.age >= 1) { b.mesh.visible = false; continue; }
      b.mesh.material.uniforms.uAge.value = b.age;
      b.mesh.scale.setScalar(b.size);
      if (b.billboard) b.mesh.quaternion.copy(camera.quaternion);
    }
    // shield
    if (this.shield.visible) {
      const ages = this.shieldMat.uniforms.uAge.value;
      let any = false;
      for (let i = 0; i < 4; i++) { if (ages[i] < 1) { ages[i] = Math.min(1, ages[i] + dt * 1.6); any = true; } }
      this.shield.visible = any;
    }
    // warp streaks ride on the camera
    this.warpAmt += ((q > 0 ? warp : 0) - this.warpAmt) * (1 - Math.exp(-4 * dt));
    if (this.warp.parent !== camera) camera.add(this.warp);
    this.warp.visible = this.warpAmt > 0.02;
    if (this.warp.visible) {
      this.warpMat.uniforms.uTime.value = t; this.warpMat.uniforms.uWarp.value = this.warpAmt;
      this.warp.geometry.setDrawRange(0, (q >= 2 ? this.warpN : this.warpN / 2) * 2);
    }
  }
}

export const fx = new Fx();
