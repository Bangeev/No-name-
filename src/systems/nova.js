// Nova: an expanding shockwave with a blinding flash, a refracting shell, twin distortion rings and debris sparks.
// Exposed as fx.nova(position, radius, duration). Pooled: four novas can run at once; idle novas cost no draw calls.
// While a nova is young it also lifts the scene's hemisphere light, so nearby hulls light up without adding a
// real light (which would recompile every lit material).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { quality } from '../quality.js';
import { mulberry32 } from '../noise.js';

const additive = opts => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, ...opts });
const POOL = 4, SPARKS = 420;

const flashFrag = /* glsl */`
uniform float uAge; varying vec2 vUv;
void main(){
  float r = length(vUv), a = uAge;
  float core = exp(-r * r * 40.0) * 6.0 + exp(-r * r * 6.0) * 1.2;
  float streak = exp(-abs(vUv.y) * 40.0) * exp(-abs(vUv.x) * 2.2) * 1.6;
  float k = pow(max(0.0, 1.0 - a * 2.2), 2.0);
  vec3 col = mix(vec3(0.55, 0.7, 1.0), vec3(1.0, 0.96, 0.9), exp(-r * 6.0)) * (core + streak) * k;
  gl_FragColor = vec4(col * smoothstep(1.0, 0.6, r), 1.0);
}`;
const quadVert = /* glsl */`varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const shellVert = /* glsl */`
varying vec3 vN; varying vec3 vV; varying vec3 vL;
void main(){ vL = normalize(position); vec4 wp = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal);
  vV = cameraPosition - wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`;
const shellFrag = /* glsl */`
uniform float uAge, uSeed; varying vec3 vN; varying vec3 vV; varying vec3 vL;
void main(){
  float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  float a = uAge;
  // interference bands that crawl over the shell: reads as heat distortion at the limb
  float bands = 0.5 + 0.5 * sin(dot(vL, vec3(0.6, 0.8, 0.2)) * 26.0 + uSeed * 9.0 - a * 30.0) * sin(dot(vL, vec3(-0.7, 0.2, 0.7)) * 19.0 + a * 21.0);
  float limb = pow(f, 3.0) * 2.4 + pow(f, 10.0) * 3.0;
  float fade = pow(1.0 - a, 1.4);
  vec3 col = mix(vec3(1.0, 0.85, 0.7), vec3(0.45, 0.6, 1.0), smoothstep(0.0, 0.5, a));
  col += vec3(0.6, 0.3, 1.0) * bands * f * 0.6;
  gl_FragColor = vec4(col * (limb * (0.6 + 0.4 * bands) + 0.04) * fade, 1.0);
}`;

const ringFrag = /* glsl */`
uniform float uAge; varying vec2 vUv;
void main(){
  float r = length(vUv), a = uAge;
  if (r > 1.0) discard;
  float R = mix(0.05, 1.0, 1.0 - pow(1.0 - a, 2.2));
  float w = 0.018 + 0.05 * a;
  // chromatic triple edge: red, green and blue crests at slightly different radii, like refraction
  vec3 crest = vec3(exp(-pow((r - R - w * 0.9) / w, 2.0)), exp(-pow((r - R) / w, 2.0)), exp(-pow((r - R + w * 0.9) / w, 2.0)));
  float wake = 0.0;
  for (int i = 1; i < 4; i++) { float ri = R - float(i) * (0.07 + 0.05 * a); wake += exp(-pow((r - ri) / (w * 0.6), 2.0)) * (0.5 / float(i)); }
  float inner = smoothstep(R, 0.0, r) * 0.12 * (1.0 - a);
  vec3 col = (crest * vec3(1.3, 1.1, 1.6) + vec3(0.5, 0.65, 1.0) * (wake + inner)) * pow(1.0 - a, 1.3) * 1.6;
  gl_FragColor = vec4(col * smoothstep(1.0, 0.94, r), 1.0);
}`;

const sparkVert = /* glsl */`
attribute vec4 aSeed; uniform float uAge, uRadius, uScale; uniform vec3 uOrigin; uniform mat3 uRot;
varying float vA; varying vec3 vC;
void main(){
  vec3 dir = uRot * normalize(position);
  float spd = 0.55 + 0.75 * aSeed.x, life = 0.45 + 0.55 * aSeed.y;
  float t = clamp(uAge / life, 0.0, 1.0);
  float travel = (1.0 - pow(1.0 - t, 2.5)) * uRadius * spd * 1.25;
  vec3 p = uOrigin + dir * travel;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vA = (1.0 - t) * step(uAge, life);
  vC = mix(vec3(1.0, 0.75, 0.4), vec3(0.6, 0.8, 1.0), aSeed.z) * (1.5 + 2.5 * (1.0 - t));
  gl_PointSize = vA > 0.0 ? clamp((0.45 + 0.9 * aSeed.w * aSeed.w) * (0.5 + 0.5 * uRadius / 40.0) * uScale / max(-mv.z, 1.0), 1.0, 28.0) : 0.0;
  gl_Position = projectionMatrix * mv;
}`;
const sparkFrag = /* glsl */`varying float vA; varying vec3 vC;
void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vC * vA * smoothstep(0.5, 0.0, d), 1.0); }`;

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion();

export class NovaFx {
  init(scene) {
    this.scene = scene; this.list = []; this.idx = 0;
    this.hemi = null; this.boost = 0;
    quality.onChange(() => { this.boost = 0; this.hemi = null; });
    const quad = new THREE.PlaneGeometry(2, 2);
    const shellGeo = new THREE.SphereGeometry(1, 40, 24);
    const ringGeo = mergeGeometries([new THREE.PlaneGeometry(2, 2), new THREE.PlaneGeometry(2, 2).rotateX(Math.PI / 2).rotateZ(0.5)]);
    const rnd = mulberry32(911);
    const sp = new Float32Array(SPARKS * 3), seed = new Float32Array(SPARKS * 4);
    for (let i = 0; i < SPARKS; i++) {
      _a.set(rnd() * 2 - 1, (rnd() * 2 - 1) * 0.7, rnd() * 2 - 1);
      if (_a.lengthSq() < 0.01) _a.set(1, 0, 0);
      _a.normalize(); sp.set([_a.x, _a.y, _a.z], i * 3);
      seed.set([rnd(), rnd(), rnd(), rnd()], i * 4);
    }
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    sparkGeo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    for (let i = 0; i < POOL; i++) {
      const flash = new THREE.Mesh(quad, additive({ vertexShader: quadVert, fragmentShader: flashFrag, depthTest: false, uniforms: { uAge: { value: 1 } } }));
      const shell = new THREE.Mesh(shellGeo, additive({ vertexShader: shellVert, fragmentShader: shellFrag, side: THREE.DoubleSide, forceSinglePass: true, uniforms: { uAge: { value: 1 }, uSeed: { value: 0 } } }));
      const rings = new THREE.Mesh(ringGeo, additive({ vertexShader: quadVert, fragmentShader: ringFrag, side: THREE.DoubleSide, forceSinglePass: true, uniforms: { uAge: { value: 1 } } }));
      const sparks = new THREE.Points(sparkGeo, additive({ vertexShader: sparkVert, fragmentShader: sparkFrag,
        uniforms: { uAge: { value: 1 }, uRadius: { value: 1 }, uScale: { value: 500 }, uOrigin: { value: new THREE.Vector3() }, uRot: { value: new THREE.Matrix3() } } }));
      const n = { flash, shell, rings, sparks, age: 1, life: 1, radius: 1, pos: new THREE.Vector3(), on: false };
      for (const m of [flash, shell, rings, sparks]) { m.visible = false; m.frustumCulled = false; m.renderOrder = 14; scene.add(m); }
      flash.renderOrder = 15;
      this.list.push(n);
    }
    return this;
  }

  // position: world Vector3, radius: metres the shockwave reaches, duration: seconds.
  spawn(position, radius = 60, duration = 1.8) {
    const n = this.list[this.idx]; this.idx = (this.idx + 1) % POOL;
    n.pos.copy(position); n.radius = radius; n.life = Math.max(0.3, duration); n.age = 0; n.on = true;
    n.flash.position.copy(position);
    n.shell.position.copy(position);
    n.rings.position.copy(position);
    n.rings.quaternion.setFromUnitVectors(_a.set(0, 0, 1), _b.randomDirection());
    n.shell.material.uniforms.uSeed.value = Math.random();
    n.sparks.material.uniforms.uOrigin.value.copy(position);
    n.sparks.material.uniforms.uRadius.value = radius;
    n.sparks.material.uniforms.uRot.value.setFromMatrix4(_m.makeRotationFromQuaternion(_q.setFromUnitVectors(_a.set(0, 1, 0), _b.randomDirection())));
    for (const m of [n.flash, n.shell, n.rings, n.sparks]) m.visible = true;
    n.sparks.visible = quality.level > 0;
    return { position: n.pos, radius, duration: n.life };
  }

  update(dt, camera) {
    if (!this.hemi) this.hemi = this.scene.children.find(o => o.isHemisphereLight) || null;
    let light = 0;
    const scale = (camera.isPerspectiveCamera ? 1 / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) : 1) * innerHeight * Math.min(devicePixelRatio, 2);
    for (const n of this.list) {
      if (!n.on) continue;
      n.age += dt / n.life;
      if (n.age >= 1) { n.on = false; for (const m of [n.flash, n.shell, n.rings, n.sparks]) m.visible = false; continue; }
      const a = n.age, R = n.radius;
      const grow = 1 - Math.pow(1 - a, 2.2);
      n.flash.material.uniforms.uAge.value = a;
      n.flash.quaternion.copy(camera.quaternion);
      n.flash.scale.setScalar(R * (0.55 + 0.6 * a));
      n.flash.visible = a < 0.46;
      n.shell.material.uniforms.uAge.value = a;
      n.shell.scale.setScalar(Math.max(0.01, R * 0.95 * grow));
      n.rings.material.uniforms.uAge.value = a;
      n.rings.scale.setScalar(R * 1.15);
      n.sparks.material.uniforms.uAge.value = a * n.life;
      n.sparks.material.uniforms.uScale.value = scale;
      const d = camera.position.distanceTo(n.pos);
      light += Math.pow(Math.max(0, 1 - a * 3), 2) * THREE.MathUtils.clamp(1.6 * R / Math.max(d, 1), 0, 2.5);
    }
    if (this.hemi) { this.hemi.intensity += light - this.boost; this.boost = light; }
  }
}
