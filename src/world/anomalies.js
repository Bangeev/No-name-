// Anomalies: eerie sites with exotic matter, radiation and a loot cache.
//  - rift: a humming tear in space, a swirling violet vortex with a ring of glowing motes
//  - remnant: the cooling shell of a dead star around a pulsing core
// Plus the rotating nova site: one flare per NOVA_PERIOD at a site picked from the wall clock, with
// fresh exotic shards each time. Exotic matter forms as shards orbiting each site; pilots mine them
// with the beam. Radiation drains shields near the centre, then hull.
import * as THREE from 'three';
import { mulberry32, hash3 } from '../noise.js';
import { MATERIALS } from '../parts/api.js';
import { quality } from '../quality.js';
import { ANOMALIES, novaNow, WORLD_SEED } from './poi.js';
import { crateGeo, crateGlowGeo, CRATE_CORE } from './wrecks.js';

const SHARD_UNITS = 5, SHARD_HPU = 16;
const NOISE = `
float anH(vec3 p){ p = fract(p*vec3(443.897,441.423,437.195)); p += dot(p, p.yzx+19.19); return fract((p.x+p.y)*p.z); }
float anN(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(anH(i), anH(i+vec3(1,0,0)), f.x), mix(anH(i+vec3(0,1,0)), anH(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(anH(i+vec3(0,0,1)), anH(i+vec3(1,0,1)), f.x), mix(anH(i+vec3(0,1,1)), anH(i+vec3(1,1,1)), f.x), f.y), f.z); }
float anF(vec3 p){ return anN(p) * 0.5 + anN(p * 2.07 + 3.1) * 0.27 + anN(p * 4.3 + 7.7) * 0.15 + anN(p * 8.9) * 0.08; }`;
const time = { value: 0 };

// Glowing gas shell: bright at the rim, filamentary, see-through in the middle.
function shellMat(c1, c2, swirl, power) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: time, uC1: { value: new THREE.Color(c1) }, uC2: { value: new THREE.Color(c2) }, uSwirl: { value: swirl }, uPow: { value: power } },
    vertexShader: `varying vec3 vP; varying vec3 vN; varying vec3 vV;
      void main(){ vP = position; vec4 wp = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `uniform float uTime, uSwirl, uPow; uniform vec3 uC1, uC2; varying vec3 vP; varying vec3 vN; varying vec3 vV;
      ${NOISE}
      void main(){
        vec3 p = normalize(vP);
        float a = uSwirl * uTime * 0.05 + p.y * uSwirl * 2.0;
        p.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * p.xz;
        float n = anF(p * 3.0 + vec3(0.0, uTime * 0.02, 0.0));
        float fil = pow(1.0 - abs(anN(p * 9.0 + n * 2.0) * 2.0 - 1.0), 6.0);
        float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), uPow);
        vec3 col = mix(uC1, uC2, n) * (rim * (0.35 + n) + fil * rim * 1.6);
        gl_FragColor = vec4(col, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
}
// Vortex disc for the rift: spiral arms falling into a black core.
function vortexMat() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: time },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float uTime; varying vec2 vUv; ${NOISE}
      void main(){
        float r = length(vUv); if (r > 1.0) discard;
        float a = atan(vUv.y, vUv.x);
        float spiral = a + 4.0 / (r + 0.15) - uTime * 0.6;
        float arms = pow(0.5 + 0.5 * sin(spiral * 3.0 + anN(vec3(vUv * 4.0, uTime * 0.1)) * 3.0), 3.0);
        float n = anF(vec3(cos(spiral), sin(spiral), r * 3.0) * 2.0);
        float ring = smoothstep(0.08, 0.3, r) * smoothstep(1.0, 0.45, r);
        vec3 col = mix(vec3(0.35, 0.1, 0.9), vec3(1.0, 0.45, 0.95), n) * arms * ring * 2.2;
        col += vec3(0.6, 0.5, 1.0) * smoothstep(0.16, 0.12, abs(r - 0.16)) * 3.0; // event-horizon glint
        gl_FragColor = vec4(col, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
}
const shardGeo = new THREE.OctahedronGeometry(1, 0).scale(0.55, 1.6, 0.55);
const shardMat = new THREE.MeshStandardMaterial({ color: '#c9a8ff', emissive: '#8a4dff', emissiveIntensity: 2.6, metalness: 0.2, roughness: 0.15, flatShading: true });
const coreMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#bfe2ff').multiplyScalar(6) });
const crateMat = new THREE.MeshStandardMaterial({ color: '#4a4f5a', metalness: 0.7, roughness: 0.4 });
const crateGlow = new THREE.MeshBasicMaterial({ color: '#ffffff' });

let dotTex = null;
function dot() {
  if (dotTex) return dotTex;
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const x = c.getContext('2d'), gr = x.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 32, 32);
  return (dotTex = new THREE.CanvasTexture(c));
}
function motes(n, r0, r1, color, rng) {
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, r = r0 + Math.pow(rng(), 0.7) * (r1 - r0);
    pos[i * 3] = Math.cos(a) * r; pos[i * 3 + 1] = (rng() - 0.5) * r * 0.12; pos[i * 3 + 2] = Math.sin(a) * r;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({ map: dot(), color: new THREE.Color(color).multiplyScalar(2.5), size: 5, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
}

// Builds one site. def: { id, name, kind, pos, r, rad, dps, shards, cache? }
function buildSite(scene, def, scale = 1) {
  const rng = mulberry32(hash3(Math.round(def.pos.x), Math.round(def.pos.z), WORLD_SEED));
  const group = new THREE.Group();
  group.position.copy(def.pos);
  const spinner = new THREE.Group(); group.add(spinner);
  let pulse = null;
  if (def.kind === 'rift') {
    const disc = new THREE.Mesh(new THREE.PlaneGeometry(def.r * 4, def.r * 4), vortexMat());
    disc.rotation.x = -Math.PI / 2 + 0.3; group.add(disc);
    const disc2 = disc.clone(); disc2.rotation.x += Math.PI / 2; disc2.scale.setScalar(0.6); group.add(disc2);
    group.add(new THREE.Mesh(new THREE.SphereGeometry(def.r * 2.6, 48, 32), shellMat('#3a0f7a', '#d070ff', 2.0, 2.5)));
    const m = motes(quality.level > 0 ? 2400 : 900, def.r * 1.5, def.r * 5, '#b48cff', rng);
    m.rotation.x = 0.3; spinner.add(m);
  } else {
    const core = new THREE.Mesh(new THREE.SphereGeometry(def.r * 0.22 * scale, 24, 16), coreMat);
    group.add(core); pulse = core;
    group.add(new THREE.Mesh(new THREE.SphereGeometry(def.r * 0.8 * scale, 32, 24), shellMat('#5fb6ff', '#ffffff', 0.5, 1.2)));
    const shell = new THREE.Mesh(new THREE.SphereGeometry(def.rad * 0.6 * scale, 64, 40), shellMat('#ff5a2a', '#ffc07a', 0.3, 1.8));
    group.add(shell);
    const m = motes(quality.level > 0 ? 1800 : 700, def.r * scale, def.rad * 0.55 * scale, '#ffb070', rng);
    spinner.add(m);
  }
  // shards orbit the site
  const n = def.shards;
  const shards = new THREE.InstancedMesh(shardGeo, shardMat, n);
  const items = [];
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, rr = def.r * (2 + rng() * 3.5) * scale, y = (rng() - 0.5) * def.r * 1.2 * scale;
    const size = 3 + rng() * 4;
    const local = new THREE.Vector3(Math.cos(a) * rr, y, Math.sin(a) * rr);
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(rng() * 6, rng() * 6, rng() * 6));
    const it = { id: `ax:${def.id}:${i}`, world: true, kind: 'shard', type: 'exotic', label: `Exotic shard · ${def.name}`,
      local, quat, size, pos: new THREE.Vector3(), r: size, pickR: size * 2.2, units: SHARD_UNITS, taken: 0,
      maxHp: SHARD_UNITS * SHARD_HPU, hp: SHARD_UNITS * SHARD_HPU, hpu: SHARD_HPU, dead: false, site: null, inst: i };
    items.push(it);
  }
  spinner.add(shards);
  const setShard = it => {
    const k = it.dead ? 0 : it.size * (0.35 + 0.65 * it.hp / it.maxHp);
    _m.compose(it.local, it.quat, _s.setScalar(k));
    shards.setMatrixAt(it.inst, _m);
    shards.instanceMatrix.needsUpdate = true;
  };
  items.forEach(setShard);
  shards.computeBoundingSphere();
  // the cache: one container near the heart of the site
  let cache = null;
  if (def.cache) {
    const crate = new THREE.InstancedMesh(crateGeo, crateMat, 1), glow = new THREE.InstancedMesh(crateGlowGeo, crateGlow, 1);
    const local = new THREE.Vector3(def.r * 1.3, def.r * 0.35, 0);
    _m.compose(local, _q.setFromEuler(new THREE.Euler(0.4, 1.1, 0.2)), _s.setScalar(1.6));
    crate.setMatrixAt(0, _m); glow.setMatrixAt(0, _m); glow.setColorAt(0, CRATE_CORE);
    crate.computeBoundingSphere(); glow.computeBoundingSphere();
    group.add(crate, glow);
    cache = { ...def.cache, local, pos: local.clone().add(def.pos), looted: false, mesh: glow, inst: 0, site: def.name };
  }
  scene.add(group);
  const site = { def, group, spinner, shards, items, setShard, cache, pulse, scale };
  items.forEach(it => { it.site = site; });
  return site;
}
function disposeSite(scene, s) {
  scene.remove(s.group);
  s.group.traverse(o => { if (o.geometry && o.geometry !== shardGeo && o.geometry !== crateGeo && o.geometry !== crateGlowGeo) o.geometry.dispose(); if (o.material && o.material !== shardMat && o.material !== coreMat && o.material !== crateMat && o.material !== crateGlow) o.material.dispose?.(); });
}

export function createAnomalies(scene, hooks = {}) {
  const sites = ANOMALIES.map(a => buildSite(scene, a));
  let nova = null;
  const _v = new THREE.Vector3(), _sph = new THREE.Sphere(), _hit = new THREE.Vector3();
  function novaDef(n) {
    return { id: n.id, name: 'Nova remnant', kind: 'remnant', pos: n.pos, r: 90, rad: 900, dps: 11, shards: 26, epoch: n.epoch };
  }
  function refreshNova() {
    const n = novaNow();
    if (nova && nova.def.epoch === n.epoch) return null;
    if (nova) { disposeSite(scene, nova); nova = null; }
    nova = buildSite(scene, novaDef(n), 0.85);
    nova.age0 = n.age;
    hooks.onNova?.(nova, n);
    return nova;
  }
  refreshNova();
  const all = () => (nova ? [...sites, nova] : sites);

  function update(camPos, dt, t) {
    time.value = t;
    for (const s of all()) {
      const d = camPos.distanceTo(s.def.pos);
      s.group.visible = d < 24000;
      if (!s.group.visible) continue;
      s.spinner.rotation.y = (Date.now() / 1000 * 0.02) % (Math.PI * 2);
      if (s.pulse) s.pulse.scale.setScalar(1 + 0.25 * Math.sin(t * 3.2) * Math.sin(t * 0.7));
      s.group.updateMatrixWorld();
      if (d < 4000) for (const it of s.items) it.pos.copy(it.local).applyMatrix4(s.spinner.matrixWorld);
    }
  }
  // Radiation at a point: shield drain per second (0 outside every site).
  function radiation(p) {
    let dps = 0, site = null;
    for (const s of all()) {
      const d = p.distanceTo(s.def.pos);
      if (d >= s.def.rad) continue;
      const k = s.def.dps * Math.pow(1 - d / s.def.rad, 1.5);
      if (k > dps) { dps = k; site = s; }
    }
    return { dps, site };
  }
  function raycast(ray, from, range) {
    let best = null;
    for (const s of all()) {
      if (from.distanceTo(s.def.pos) > range + s.def.r * 7) continue;
      for (const it of s.items) {
        if (it.dead) continue;
        _sph.set(it.pos, it.pickR);
        if (!ray.intersectSphere(_sph, _hit)) continue;
        const dist = ray.origin.distanceTo(it.pos);
        if (dist > range) continue;
        if (!best || dist < best.distance) best = { item: it, point: it.pos.clone(), distance: dist, face: { normal: _v.subVectors(from, it.pos).normalize().clone() } };
      }
    }
    return best;
  }
  function mine(it, dmg) {
    if (it.dead) return 0;
    it.hp = Math.max(0, it.hp - dmg);
    const should = Math.min(it.units, Math.floor((it.maxHp - it.hp) / it.hpu));
    const n = should - it.taken;
    it.taken = should;
    if (it.hp <= 0) it.dead = true;
    it.site.setShard(it);
    return n;
  }
  function setShard(it, f) {
    const hp = Math.max(0, f) * it.maxHp;
    if (it.dead || hp >= it.hp) return false;
    it.hp = hp;
    it.taken = Math.max(it.taken, Math.min(it.units, Math.floor((it.maxHp - hp) / it.hpu)));
    if (hp <= 0) { it.hp = 0; it.dead = true; }
    it.site.setShard(it);
    return true;
  }
  const allShards = () => all().flatMap(s => s.items);
  const caches = () => sites.map(s => s.cache).filter(Boolean);
  return { sites, get nova() { return nova; }, all, refreshNova, update, radiation, raycast, mine, setShard, allShards, caches,
    exoticName: MATERIALS.exotic.name };
}
