// Cosmic nova event: a distant star flares, brightens the sky and, for a few minutes, seeds a field of
// exotic-matter rocks whose radiation drains shields.
//
// Hook for the universe/economy system (see README "Cosmic nova and exotic fields"):
//   cosmic.setExoticSpawner(fn)   fn({ center, radius, duration }) => { hazards: [{ pos, r }], remove() } | null
//       Replace the built-in exotic field with your own (for example mineable rocks in your asteroid field).
//       `hazards` drive radiation and are read every frame, so keep the array live. Return null to fall back.
//   cosmic.spawnExoticField(center, { radius, duration }) spawns a field now, through the spawner if one is set.
//   cosmic.trigger({ dir, fieldAt })  starts a full nova event now (sky flare, then the field).
//   cosmic.exposure(pos)               radiation 0..~1.5 at a point (AI can steer clear).
//   cosmic.contacts()                  [{ pos, kind: 'hazard', hostile: false, name }] for the scanner.
//   cosmic.on(fn)                      fn('nova', { dir }) | fn('field', field) | fn('fieldEnd', field)
import * as THREE from 'three';
import { quality } from '../quality.js';
import { hud } from '../ui/hud.js';
import { SUN_DIR } from '../sky.js';
import { shields } from './shields.js';
import { mulberry32, fbm3 } from '../noise.js';

const FIRST_EVENT = [14 * 60, 22 * 60], NEXT_EVENT = [25 * 60, 40 * 60];
const FIELD_LIFE = 240, FIELD_R = 230, FIELD_DELAY = 7;
const DRAIN = 10; // shield points per second at exposure 1
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();

// ---------- sky overlay (drawn at the far plane, behind everything) ----------
const skyVert = /* glsl */`varying vec3 vDir; void main(){ vDir = mat3(modelMatrix) * position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const skyFrag = /* glsl */`
uniform vec3 uDir; uniform float uFlare, uGlow, uEcho, uEchoA, uTime;
varying vec3 vDir;
float h(vec3 p){ p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z); }
void main(){
  vec3 d = normalize(vDir);
  vec3 u = normalize(cross(uDir, abs(uDir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), v = cross(uDir, u);
  vec2 p = vec2(dot(d, u), dot(d, v));
  float r = length(p);
  float px = max(fwidth(r), 1e-5);
  // star core: a few pixels wide however far you zoom, plus bloom-feeding halo
  float core = exp(-pow(r / (px * (2.0 + 5.0 * uFlare)), 2.0)) * 30.0 + exp(-r * r * 9000.0) * 6.0 + exp(-r * 120.0) * 1.4;
  float ang = atan(p.y, p.x);
  float spikes = (pow(abs(cos(ang * 2.0 + 0.4)), 300.0) + 0.6 * pow(abs(cos(ang * 2.0 + 1.185)), 500.0)) * exp(-r * 22.0) * 3.0;
  float glow = exp(-r * 6.0) * 0.9 + exp(-r * 1.8) * 0.22;
  // light echo: a ragged shell of lit gas expanding away from the star
  float wob = n3(d * 9.0) * 0.6 + n3(d * 23.0) * 0.4;
  float echo = exp(-pow((r - uEcho * (0.85 + 0.3 * wob)) / (0.012 + uEcho * 0.08), 2.0)) * (0.35 + wob) * uEchoA;
  vec3 col = vec3(0.75, 0.85, 1.0) * (core + spikes) * uFlare + mix(vec3(0.55, 0.45, 1.0), vec3(0.4, 0.9, 1.0), wob) * glow * uGlow
           + mix(vec3(1.0, 0.45, 0.6), vec3(0.45, 0.6, 1.0), wob) * echo * 0.35;
  gl_FragColor = vec4(col, 1.0);
}`;

// ---------- exotic rocks ----------
function rockGeometry(seed) {
  const g = new THREE.IcosahedronGeometry(1, 2); // non-indexed
  const p = g.attributes.position, vein = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    _a.fromBufferAttribute(p, i);
    const n = fbm3(_a.x * 1.6 + seed, _a.y * 1.6, _a.z * 1.6, 3, 5);
    const k = 0.72 + n * 0.55;
    p.setXYZ(i, _a.x * k, _a.y * k * 0.85, _a.z * k);
    const r = Math.abs(fbm3(_a.x * 3.1, _a.y * 3.1 + seed, _a.z * 3.1, 3, 9) - 0.5);
    vein[i] = Math.max(0, 1 - r * 9); // bright along thin ridges of the noise
  }
  g.setAttribute('aVein', new THREE.BufferAttribute(vein, 1));
  g.computeVertexNormals();
  return g;
}
const pulse = { value: 1 };
function rockMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: '#2b1d3f', metalness: 0.55, roughness: 0.38, emissive: '#9a5cff', flatShading: true });
  m.onBeforeCompile = sh => {
    sh.uniforms.uPulse = pulse;
    sh.vertexShader = 'attribute float aVein;\nvarying float vVein;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvVein = aVein;');
    sh.fragmentShader = 'varying float vVein;\nuniform float uPulse;\n' + sh.fragmentShader.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * (0.05 + vVein * vVein * 3.2 * uPulse);');
  };
  m.customProgramCacheKey = () => 'exoticRock';
  return m;
}
const hazeVert = /* glsl */`varying vec3 vN; varying vec3 vV; varying vec3 vL;
void main(){ vL = position; vec4 wp = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vV = cameraPosition - wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`;
const hazeFrag = /* glsl */`uniform float uTime, uFade; varying vec3 vN; varying vec3 vV; varying vec3 vL;
void main(){ float c = abs(dot(normalize(vN), normalize(vV)));
  float swirl = 0.6 + 0.4 * sin(vL.x * 5.0 + uTime * 0.7) * sin(vL.y * 7.0 - uTime * 0.5) * sin(vL.z * 6.0 + uTime * 0.4);
  gl_FragColor = vec4(vec3(0.42, 0.2, 0.9) * pow(c, 2.5) * 0.22 * swirl * uFade, 1.0); }`;

function builtInField(scene, center, radius, duration) {
  const rnd = mulberry32((Math.random() * 1e9) | 0);
  const N = quality.level === 0 ? 18 : 34;
  const geos = [rockGeometry(rnd() * 50), rockGeometry(rnd() * 50 + 100)];
  const mat = rockMaterial();
  const meshes = geos.map(g => { const m = new THREE.InstancedMesh(g, mat, N); m.count = 0; m.frustumCulled = false; scene.add(m); return m; });
  const hazards = [];
  for (let i = 0; i < N; i++) {
    _a.set(rnd() * 2 - 1, (rnd() * 2 - 1) * 0.45, rnd() * 2 - 1);
    if (_a.length() > 1) _a.normalize();
    const r = 6 + Math.pow(rnd(), 2) * 22;
    hazards.push({ pos: center.clone().addScaledVector(_a, radius * 0.85), r, mesh: meshes[i % 2], slot: meshes[i % 2].count++,
      rot: new THREE.Quaternion().random(), spin: new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize(), w: 0.05 + rnd() * 0.15 });
  }
  const haze = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uFade: { value: 0 } }, vertexShader: hazeVert, fragmentShader: hazeFrag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true }));
  haze.position.copy(center); haze.scale.set(radius * 1.25, radius * 0.75, radius * 1.25);
  scene.add(haze);
  let age = 0;
  return {
    center, radius, hazards, builtIn: true,
    update(dt) {
      age += dt;
      const grow = THREE.MathUtils.smoothstep(age, 0, 4), shrink = 1 - THREE.MathUtils.smoothstep(age, duration - 8, duration);
      const k = grow * shrink;
      for (const h of hazards) {
        h.rot.multiply(_q.setFromAxisAngle(h.spin, h.w * dt));
        h.mesh.setMatrixAt(h.slot, _m.compose(h.pos, h.rot, _s.setScalar(Math.max(0.001, h.r * k))));
        h.live = k;
      }
      meshes.forEach(m => { m.instanceMatrix.needsUpdate = true; });
      haze.material.uniforms.uTime.value += dt;
      haze.material.uniforms.uFade.value = k;
      return age < duration;
    },
    remove() {
      meshes.forEach(m => { scene.remove(m); });
      geos.forEach(g => g.dispose()); mat.dispose();
      scene.remove(haze); haze.geometry.dispose(); haze.material.dispose();
    },
  };
}

export function createCosmic({ scene, sky }) {
  const overlayMat = new THREE.ShaderMaterial({
    uniforms: { uDir: { value: new THREE.Vector3(0, 1, 0) }, uFlare: { value: 0 }, uGlow: { value: 0 }, uEcho: { value: 0 }, uEchoA: { value: 0 }, uTime: { value: 0 } },
    vertexShader: skyVert, fragmentShader: skyFrag, side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  // a 150-degree cap of the sky around the star, inside the sky sphere; only drawn during an event
  const overlay = new THREE.Mesh(new THREE.SphereGeometry(980, 48, 20, 0, Math.PI * 2, 0, 1.3), overlayMat);
  overlay.frustumCulled = false; overlay.visible = false; overlay.renderOrder = -999;
  sky.add(overlay);
  let hemi = null, boost = 0;
  quality.onChange(() => { boost = 0; hemi = null; });
  const listeners = new Set();
  const emit = (type, d) => listeners.forEach(fn => { try { fn(type, d); } catch (e) { console.error(e); } });
  let spawner = null, event = null, fields = [];
  let timer = FIRST_EVENT[0] + Math.random() * (FIRST_EVENT[1] - FIRST_EVENT[0]);
  let warned = false;

  function spawnExoticField(center, o = {}) {
    const radius = o.radius || FIELD_R, duration = o.duration || FIELD_LIFE;
    let f = null;
    if (spawner) { try { f = spawner({ center: center.clone(), radius, duration }); } catch (e) { console.error(e); } }
    if (f) { const age = { t: 0 }; f = { center: center.clone(), radius, builtIn: false, ...f, update: f.update || (dt => (age.t += dt) < duration) }; }
    else f = builtInField(scene, center.clone(), radius, duration);
    fields.push(f);
    emit('field', f);
    return f;
  }

  function pickDir() {
    // somewhere visible but away from the sun's glare
    for (let i = 0; i < 20; i++) { _a.randomDirection(); _a.y = Math.abs(_a.y) * 0.6 + 0.08; _a.normalize(); if (_a.dot(SUN_DIR) < 0.6) break; }
    return _a.clone();
  }

  const api = {
    trigger(o = {}) {
      const dir = (o.dir ? o.dir.clone() : pickDir()).normalize();
      overlayMat.uniforms.uDir.value.copy(dir);
      overlay.quaternion.setFromUnitVectors(_b.set(0, 1, 0), dir);
      overlay.visible = true;
      event = { t: 0, dir, fieldAt: o.fieldAt || null, spawned: false };
      hud.notice?.('A distant star has gone nova', 'gold');
      emit('nova', { dir });
      return event;
    },
    spawnExoticField,
    setExoticSpawner(fn) { spawner = typeof fn === 'function' ? fn : null; },
    exposure(pos) {
      let e = 0;
      for (const f of fields) {
        const df = pos.distanceTo(f.center);
        if (df > f.radius * 1.6 + 60) continue;
        e += 0.12 * Math.max(0, 1 - df / (f.radius * 1.3)) * (f.hazards?.[0]?.live ?? 1);
        for (const h of f.hazards || []) {
          const d = Math.max(pos.distanceTo(h.pos), h.r);
          const k = (h.r * 2.2) / d;
          e += k * k * 0.35 * (h.live ?? 1);
        }
      }
      return Math.min(e, 1.5);
    },
    contacts() { return fields.map(f => ({ pos: f.center, kind: 'hazard', hostile: false, name: 'Exotic field' })); },
    get fields() { return fields; },
    get active() { return !!event; },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    // g: { ship: {pos, vel}, runtime, mode, isSafe(pos) }
    update(dt, g) {
      const flying = g.mode === 'flight' || g.mode === 'build';
      if (flying && !event) { timer -= dt; if (timer <= 0) { timer = NEXT_EVENT[0] + Math.random() * (NEXT_EVENT[1] - NEXT_EVENT[0]); api.trigger(); } }
      // sky
      let light = 0;
      if (event) {
        const t = (event.t += dt);
        const rise = THREE.MathUtils.smoothstep(t, 0, 1.6);
        const flare = rise * (0.3 + 0.7 * Math.exp(-Math.max(0, t - 3) / 14)) * (1 - THREE.MathUtils.smoothstep(t, 150, 240));
        const u = overlayMat.uniforms;
        u.uFlare.value = flare * (1 + 0.04 * Math.sin(t * 13));
        u.uGlow.value = rise * (0.35 + 0.65 * Math.exp(-Math.max(0, t - 2) / 25)) * (1 - THREE.MathUtils.smoothstep(t, 150, 240));
        u.uEcho.value = 0.02 + Math.sqrt(t / 240) * 0.38;
        u.uEchoA.value = THREE.MathUtils.smoothstep(t, 4, 20) * (1 - THREE.MathUtils.smoothstep(t, 180, 240));
        u.uTime.value = t;
        light = rise * Math.exp(-Math.max(0, t - 2) / 10) * 0.9;
        if (!event.spawned && t > FIELD_DELAY) {
          event.spawned = true;
          let at = event.fieldAt;
          if (!at && g.ship) {
            for (let i = 0; i < 10; i++) {
              _a.randomDirection(); _a.y *= 0.25; _a.normalize();
              at = g.ship.pos.clone().addScaledVector(_a, 900 + Math.random() * 500);
              if (!g.isSafe?.(at)) break;
            }
          }
          if (at) {
            spawnExoticField(at);
            const d = g.ship ? Math.round(at.distanceTo(g.ship.pos)) : 0;
            hud.notice?.(`Exotic matter condensing ${d > 1000 ? (d / 1000).toFixed(1) + ' km' : d + ' m'} away. Its radiation drains shields`, 'warn');
          }
        }
        if (t > 240) { event = null; overlay.visible = false; }
      }
      if (!hemi) hemi = scene.children.find(o => o.isHemisphereLight) || null;
      if (hemi) { hemi.intensity += light - boost; boost = light; }
      // fields
      pulse.value = 0.75 + 0.25 * Math.sin(performance.now() / 1000 * 2.3);
      for (let i = fields.length - 1; i >= 0; i--) {
        const f = fields[i];
        if (!f.update(dt)) { f.remove?.(); fields.splice(i, 1); emit('fieldEnd', f); }
      }
      // ship: radiation and rock collisions
      if (!g.ship || !fields.length) { warned = false; return 0; }
      const e = api.exposure(g.ship.pos);
      if (g.runtime && e > 0.01) shields.drain(g.runtime, DRAIN * e * dt, Math.min(1, e * 1.4));
      if (e > 0.25 && !warned) { warned = true; hud.notice?.('Radiation! Shields are draining', 'warn'); }
      if (e < 0.08) warned = false;
      const R = g.runtime?.radius || 8;
      for (const f of fields) for (const h of f.hazards || []) {
        if (!f.builtIn || (h.live ?? 1) < 0.2) continue;
        const min = h.r * (h.live ?? 1) * 0.8 + R * 0.6;
        const d = g.ship.pos.distanceTo(h.pos);
        if (d < min && d > 1e-3) {
          _a.subVectors(g.ship.pos, h.pos).divideScalar(d);
          g.ship.pos.copy(h.pos).addScaledVector(_a, min);
          const vn = g.ship.vel.dot(_a);
          if (vn < 0) g.ship.vel.addScaledVector(_a, -vn * 1.5);
        }
      }
      return e;
    },
  };
  return api;
}
