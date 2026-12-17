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

// ---------- [combat] muzzle flashes and impact sparks (one instanced billboard pool) ----------
const flashVert = /* glsl */`
attribute float aAge; attribute float aSeed;
varying vec2 vUv; varying vec3 vCol; varying float vAge; varying float vSeed;
void main(){
  vUv = uv * 2.0 - 1.0; vAge = aAge; vSeed = aSeed;
  #ifdef USE_INSTANCING_COLOR
  vCol = instanceColor;
  #else
  vCol = vec3(1.0);
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`;
const flashFrag = /* glsl */`
varying vec2 vUv; varying vec3 vCol; varying float vAge; varying float vSeed;
void main(){
  if (vAge >= 1.0) discard;
  float r = length(vUv), k = 1.0 - vAge;
  float a = atan(vUv.y, vUv.x) + vSeed * 6.2832;
  float spikes = pow(abs(cos(a * 2.0)), 18.0) * exp(-r * 2.6) * 1.4 + pow(abs(cos(a * 3.0 + 1.0)), 30.0) * exp(-r * 4.0) * 0.8;
  float core = exp(-r * r * 22.0) * 3.0, halo = exp(-r * r * 4.5) * 0.7;
  float lum = clamp(max(max(vCol.r, vCol.g), vCol.b), 0.0, 1.5);
  vec3 col = (vec3(1.0, 0.97, 0.92) * core * lum + vCol * (halo + spikes)) * k * k;
  gl_FragColor = vec4(col * smoothstep(1.0, 0.75, r), 1.0);
}`;
// ---------- [combat] beam trails (railgun slugs, lightning): fading ribbons ----------
const trailFrag = /* glsl */`
uniform vec3 uCol; uniform float uAge, uTime;
varying vec2 vUv;
void main(){
  float x = vUv.x, y = vUv.y * 0.5 + 0.5, k = 1.0 - uAge;
  float w = mix(0.12, 1.0, uAge);                                       // the ribbon swells as it fades
  float core = exp(-x * x / (w * w * 0.02)) * k * k * k;
  float glow = exp(-x * x / (w * w * 0.3)) * k * k;
  float swirl = 0.6 + 0.4 * sin(y * 90.0 - uTime * 30.0 + x * 6.0);
  vec3 col = vec3(1.0) * core * 2.5 + uCol * glow * (0.7 + 0.5 * swirl);
  gl_FragColor = vec4(col * smoothstep(0.0, 0.02, y), 1.0);
}`;
// ---------- [combat] shield bubble for other ships (one hit each, pooled) ----------
const bubbleFrag = /* glsl */`
uniform vec3 uHit; uniform float uAge; uniform vec3 uCol;
varying vec3 vL; varying vec3 vN; varying vec3 vV;
float h(vec3 p){ p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
void main(){
  float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
  vec3 q = vL * 7.0; vec3 c = floor(q); vec3 f = fract(q) - 0.5;
  float hex = smoothstep(0.36, 0.5, max(max(abs(f.x), abs(f.y)), abs(f.z))) * (0.4 + 0.6 * h(c));
  float d = distance(vL, uHit), k = 1.0 - uAge;
  float e = exp(-d * d * 14.0) * k * k * 2.2 + exp(-pow((d - uAge * 1.4) * 9.0, 2.0)) * k * k * 0.8;
  float a = (e * (0.5 + hex) + fres * k * k * 0.4) * (0.35 + 0.65 * fres);
  gl_FragColor = vec4(uCol * a, 1.0);
}`;
const FLASHES = 128, TRAILS = 12, BUBBLES = 6;
// Expansion curve of the nova weapon's damage front: fast at first, easing out.
export const novaFront = age => 1 - Math.pow(1 - Math.min(1, age), 2.4);

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _n = new THREE.Vector3(), BEAM_COL = new THREE.Color('#7fe8ff'), _box = new THREE.Box3(), _bb = new THREE.Box3();
const BOOMS = 10; // [combat] was 6: busier fights
const _col = new THREE.Color(); // [combat]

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
    // [combat] flashes
    {
      const g = new THREE.PlaneGeometry(2, 2);
      this.flashAge = new Float32Array(FLASHES).fill(1); this.flashSeed = new Float32Array(FLASHES);
      g.setAttribute('aAge', new THREE.InstancedBufferAttribute(this.flashAge, 1).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(this.flashSeed, 1));
      this.flashMesh = new THREE.InstancedMesh(g, additive({ vertexShader: flashVert, fragmentShader: flashFrag, depthTest: true }), FLASHES);
      this.flashMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.flashMesh.setColorAt(0, new THREE.Color());
      this.flashMesh.frustumCulled = false; this.flashMesh.renderOrder = 14; this.flashMesh.count = 0;
      this.flashes = Array.from({ length: FLASHES }, () => ({ pos: new THREE.Vector3(), size: 1, life: 1, age: 1, follow: null }));
      this.flashIdx = 0; this.flashLive = 0;
      scene.add(this.flashMesh);
    }
    // [combat] trails
    this.trails = Array.from({ length: TRAILS }, () => {
      const mat = additive({ vertexShader: quadVert, fragmentShader: trailFrag, side: THREE.DoubleSide,
        uniforms: { uCol: { value: new THREE.Color() }, uAge: { value: 1 }, uTime: { value: 0 } } });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      mesh.matrixAutoUpdate = false; mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 10;
      scene.add(mesh);
      return { mesh, from: new THREE.Vector3(), to: new THREE.Vector3(), width: 1, life: 1, age: 1 };
    });
    this.trailIdx = 0;
    // [combat] bubbles
    this.bubbleGeo = new THREE.SphereGeometry(1, 28, 18);
    this.bubbles = Array.from({ length: BUBBLES }, () => {
      const mesh = new THREE.Mesh(this.bubbleGeo, additive({ vertexShader: shieldVert, fragmentShader: bubbleFrag,
        uniforms: { uHit: { value: new THREE.Vector3(0, 0, 1) }, uAge: { value: 1 }, uCol: { value: new THREE.Color() } } }));
      mesh.visible = false; mesh.renderOrder = 13;
      return { mesh, age: 1 };
    });
    this.bubbleIdx = 0;
    return this;
  }

  // [shields] Expanding nova shockwave: flash, light, refracting shell and rings, debris sparks. See systems/nova.js.
  // [combat] weapons pass a colour too; their damage front follows novaFront, close to NovaFx's own curve.
  nova(position, radius = 60, duration = 1.8, color = null) {
    if (color) { this.explosion(position, 3.2, color); this.flash(position, '#ffffff', radius * 0.5, 0.5); }
    return this.novaFx.spawn(position, radius, duration);
  }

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

  // [combat] Muzzle flash or impact spark. size in metres; life in seconds. follow: optional Object3D the
  // flash rides on (muzzle flashes stay on a moving gun), with pos in its local space.
  flash(pos, color = '#ffd27a', size = 3, life = 0.09, follow = null, intensity = 1) {
    const i = this.flashIdx; this.flashIdx = (i + 1) % FLASHES;
    const f = this.flashes[i];
    f.pos.copy(pos); f.size = size; f.life = life; f.age = 0; f.follow = follow;
    this.flashSeed[i] = Math.random();
    this.flashMesh.setColorAt(i, _col.set(color).multiplyScalar(intensity));
    this.flashMesh.instanceColor.needsUpdate = true;
    this.flashMesh.geometry.attributes.aSeed.needsUpdate = true;
    this.flashLive = Math.max(this.flashLive, i + 1);
  }
  // [combat] A fading ribbon from `from` to `to` (railgun slug path).
  trail(from, to, color = '#bfe9ff', width = 2, life = 0.6) {
    const tr = this.trails[this.trailIdx]; this.trailIdx = (this.trailIdx + 1) % TRAILS;
    tr.from.copy(from); tr.to.copy(to); tr.width = width; tr.life = life; tr.age = 0;
    tr.mesh.material.uniforms.uCol.value.set(color);
    tr.mesh.visible = true;
  }
  // [combat] Shield flash on another ship's bubble. group: the ship; point: world hit point.
  bubble(group, point, radius, color = '#ff6a5a') {
    if (!group) return;
    const b = this.bubbles[this.bubbleIdx]; this.bubbleIdx = (this.bubbleIdx + 1) % BUBBLES;
    if (b.mesh.parent !== group) { b.mesh.removeFromParent(); group.add(b.mesh); }
    group.updateMatrixWorld();
    const s = radius / Math.max(1e-6, group.scale.x);
    b.mesh.scale.setScalar(s); b.mesh.position.set(0, 0, 0);
    const local = group.worldToLocal(_a.copy(point)).divideScalar(s);
    if (local.lengthSq() < 1e-6) local.set(0, 0, -1);
    b.mesh.material.uniforms.uHit.value.copy(local.normalize());
    b.mesh.material.uniforms.uCol.value.set(color);
    b.age = 0; b.mesh.visible = true;
  }
  get novaActive() { return this.novaFx.list.some(n => n.on); }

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
    // [combat] flashes
    if (this.flashLive) {
      const fm = this.flashMesh;
      let live = 0;
      for (let i = 0; i < this.flashLive; i++) {
        const f = this.flashes[i];
        if (f.age >= 1) { this.flashAge[i] = 1; continue; }
        f.age += dt / f.life;
        this.flashAge[i] = Math.min(1, f.age);
        if (f.follow) _a.copy(f.pos).applyMatrix4(f.follow.matrixWorld); else _a.copy(f.pos);
        const s = f.size * (0.6 + 0.6 * Math.min(1, f.age * 3));
        _m.compose(_a, camera.quaternion, _c.set(s, s, s));
        fm.setMatrixAt(i, _m);
        live = i + 1;
      }
      fm.count = live; this.flashLive = live;
      fm.instanceMatrix.needsUpdate = true;
      fm.geometry.attributes.aAge.needsUpdate = true;
    }
    // [combat] trails
    for (const tr of this.trails) {
      if (!tr.mesh.visible) continue;
      tr.age += dt / tr.life;
      if (tr.age >= 1) { tr.mesh.visible = false; continue; }
      const axis = _a.subVectors(tr.to, tr.from); const len = axis.length();
      const mid = _b.copy(tr.from).addScaledVector(axis, 0.5);
      axis.divideScalar(Math.max(len, 1e-4));
      const side = _c.subVectors(camera.position, mid).cross(axis);
      if (side.lengthSq() < 1e-6) side.set(1, 0, 0).cross(axis);
      side.normalize();
      const nrm = _n.crossVectors(side, axis);
      tr.mesh.matrix.makeBasis(side.multiplyScalar(tr.width * (1 + tr.age * 2)), axis.multiplyScalar(len), nrm).setPosition(mid);
      tr.mesh.matrixWorldNeedsUpdate = true;
      tr.mesh.material.uniforms.uAge.value = tr.age; tr.mesh.material.uniforms.uTime.value = t;
    }
    // [combat] bubbles
    for (const b of this.bubbles) {
      if (!b.mesh.visible) continue;
      b.age += dt * 2.2;
      if (b.age >= 1) { b.mesh.visible = false; continue; }
      b.mesh.material.uniforms.uAge.value = b.age;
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
