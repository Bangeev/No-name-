// Force fields that are not ship shields:
//  - docking curtains: an animated energy sheet over each station's docking bay; ships ripple it as they pass;
//  - the outpost "Force field" build block (fieldBlockMaterial, one instanced draw call for every field block);
//  - a shield bubble around the player outpost's core that stops raider bolts.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { quality } from '../quality.js';
import { shields } from './shields.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _q = new THREE.Quaternion();
const UPV = new THREE.Vector3(0, 1, 0);
const time = { value: 0 };

const HEX = /* glsl */`
vec3 hexc(vec2 uv){
  const vec2 r = vec2(1.0, 1.7320508); const vec2 h = vec2(0.5, 0.8660254);
  vec2 a = mod(uv, r) - h; vec2 b = mod(uv - h, r) - h;
  vec2 g = dot(a, a) < dot(b, b) ? a : b; vec2 q = abs(g);
  return vec3(0.5 - max(dot(q, vec2(0.5, 0.8660254)), q.x), uv - g);
}
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`;

// ---------- build block ----------
const blockVert = /* glsl */`
varying vec2 vUv; varying vec3 vW; varying vec3 vN; varying vec3 vV;
void main(){
  vUv = uv;
  vec4 p = vec4(position, 1.0);
#ifdef USE_INSTANCING
  p = instanceMatrix * p;
#endif
  vec4 wp = modelMatrix * p;
  vW = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); vV = cameraPosition - wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const blockFrag = /* glsl */`
uniform float uTime; uniform vec3 uCol; uniform vec4 uRip[4];
varying vec2 vUv; varying vec3 vW; varying vec3 vN; varying vec3 vV;
${HEX}
void main(){
  vec3 N = normalize(vN), V = normalize(vV);
  float fres = 1.0 - abs(dot(N, V));
  vec2 e2 = min(vUv, 1.0 - vUv); float edge = min(e2.x, e2.y);
  float frame = smoothstep(0.045, 0.0, edge) + smoothstep(0.2, 0.0, edge) * 0.25;
  vec3 an = abs(N);
  vec2 p = an.x > 0.5 ? vW.zy : an.y > 0.5 ? vW.xz : vW.xy;
  vec3 hx = hexc(p * 0.9);
  float line = 1.0 - smoothstep(0.0, 0.05, hx.x);
  float cell = h21(hx.yz);
  float shimmer = 0.5 + 0.5 * sin(uTime * (1.2 + cell * 2.0) + cell * 30.0);
  float scan = smoothstep(0.85, 1.0, sin(vW.y * 0.35 - uTime * 2.2 + vW.x * 0.05));
  float rip = 0.0;
  for (int i = 0; i < 4; i++) {
    if (uRip[i].w >= 1.0) continue;
    float d = distance(vW, uRip[i].xyz), a = uRip[i].w;
    rip += exp(-pow((d - a * 14.0) * 0.7, 2.0)) * (1.0 - a) * 1.5 + exp(-d * d * 0.05) * (1.0 - a) * 0.6;
  }
  float e = frame * 0.42 + line * (0.05 + 0.08 * shimmer) + 0.012 + scan * 0.07 + fres * 0.06 + rip * (0.3 + line);
  gl_FragColor = vec4(uCol * e, 1.0);
}`;
let blockMat = null;
// Material for the 'field' outpost block. Shared by every field block (one InstancedMesh, one draw call).
export function fieldBlockMaterial() {
  if (blockMat) return blockMat;
  blockMat = new THREE.ShaderMaterial({
    uniforms: { uTime: time, uCol: { value: new THREE.Color('#4cc8ff') }, uRip: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 1)) } },
    vertexShader: blockVert, fragmentShader: blockFrag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
  });
  return blockMat;
}

// ---------- docking curtain ----------
const curtainVert = /* glsl */`varying vec2 vP; varying vec3 vN; varying vec3 vV;
void main(){ vP = position.xy; vec4 wp = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vV = cameraPosition - wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp; }`;
const curtainFrag = /* glsl */`
uniform float uTime, uR, uNear; uniform vec3 uCol; uniform vec4 uRip[4];
varying vec2 vP; varying vec3 vN; varying vec3 vV;
${HEX}
void main(){
  float r = length(vP) / uR;
  if (r > 1.0) discard;
  float ang = atan(vP.y, vP.x);
  float view = abs(dot(normalize(vN), normalize(vV)));
  vec3 hx = hexc(vP / uR * 9.0);
  float line = 1.0 - smoothstep(0.0, 0.06, hx.x);
  float cell = h21(hx.yz);
  float rim = smoothstep(0.86, 1.0, r) * smoothstep(1.0, 0.97, r);
  float rings = pow(0.5 + 0.5 * sin(r * 34.0 - uTime * 3.0), 6.0) * 0.22 * smoothstep(1.0, 0.3, r);
  float sweep = pow(0.5 + 0.5 * cos(ang * 3.0 - uTime * 1.3), 10.0) * (1.0 - r) * 0.35;
  float rip = 0.0, ripCore = 0.0;
  for (int i = 0; i < 4; i++) {
    if (uRip[i].w >= 1.0) continue;
    float a = uRip[i].w, d = distance(vP, uRip[i].xy) / uR;
    rip += exp(-pow((d - a * 0.9) * 18.0, 2.0)) * (1.0 - a) * 1.6;
    ripCore += exp(-d * d * 60.0) * (1.0 - a) * (1.0 - a) * 2.0;
  }
  float pulse = 0.85 + 0.15 * sin(uTime * 2.0 + cell * 6.283);
  float e = 0.025 + line * (0.06 + 0.12 * uNear) * pulse + rim * 0.35 + rings * 0.6 + sweep * 0.6 + (rip + ripCore) * (0.5 + line) + uNear * 0.03;
  e *= 0.6 + 0.4 * (1.0 - view * 0.6);
  gl_FragColor = vec4(uCol * e, 1.0);
}`;

// Docking bays, in station-local metres: centre, normal, radius. Haven uses its own dock ring; the others get gates.
const BAYS = {
  haven: { pos: [0, -88, 0], n: [0, 1, 0], r: 42, frame: false, col: '#4fd8ff' },
  forge: { pos: [0, -330, 0], n: [0, 1, 0], r: 40, frame: true, col: '#ffb050' },
  harbor: { pos: [-240, 0, -60], n: [1, 0, 0], r: 36, frame: true, col: '#7fe0ff' },
  prism: { pos: [0, -175, 0], n: [0, 1, 0], r: 38, frame: true, col: '#ff8ae8' },
};
const frameMat = new THREE.MeshStandardMaterial({ color: '#3a414d', metalness: 0.85, roughness: 0.38 });
function gateFrame(r, col) {
  const metal = [], glow = [];
  metal.push(new THREE.TorusGeometry(r + 3, 2.6, 10, 72).toNonIndexed());
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    metal.push(new THREE.BoxGeometry(7, 9, 6.5).rotateZ(a).translate(Math.cos(a) * (r + 3), Math.sin(a) * (r + 3), 0).toNonIndexed());
    glow.push(new THREE.BoxGeometry(1.2, 4.5, 7).rotateZ(a).translate(Math.cos(a) * (r + 6.6), Math.sin(a) * (r + 6.6), 0).toNonIndexed());
  }
  glow.push(new THREE.TorusGeometry(r + 0.4, 0.55, 6, 72).toNonIndexed());
  const g = new THREE.Group();
  g.add(new THREE.Mesh(mergeGeometries(metal), frameMat));
  g.add(new THREE.Mesh(mergeGeometries(glow), new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(4) })));
  return g;
}

function makeCurtain(station, bay) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: time, uR: { value: bay.r }, uNear: { value: 0 }, uCol: { value: new THREE.Color(bay.col) },
      uRip: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 1)) } },
    vertexShader: curtainVert, fragmentShader: curtainFrag,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
  });
  const holder = new THREE.Group();
  holder.position.fromArray(bay.pos);
  holder.quaternion.setFromUnitVectors(_a.set(0, 0, 1), _b.fromArray(bay.n).normalize());
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(bay.r, 64), mat);
  mesh.renderOrder = 12;
  holder.add(mesh);
  if (bay.frame) holder.add(gateFrame(bay.r, bay.col));
  station.group.add(holder);
  return { station, bay, holder, mesh, mat, side: 0, rip: 0, world: new THREE.Vector3(), normal: new THREE.Vector3() };
}

function ripple(rips, x, y, z) {
  let best = 0;
  for (let i = 0; i < rips.length; i++) if (rips[i].w > rips[best].w) best = i;
  rips[best].set(x, y, z, 0);
}

/**
 * @param {{scene, stations, build, outpostCore: THREE.Vector3, particles?}} o
 */
export function createForceFields(o) {
  const curtains = o.stations.map(st => BAYS[st.id] && makeCurtain(st, BAYS[st.id])).filter(Boolean);
  // ---------- outpost bubble ----------
  const bubbleGroup = new THREE.Group();
  bubbleGroup.position.copy(o.outpostCore);
  o.scene.add(bubbleGroup);
  const bubbleRt = { group: bubbleGroup, parts: [], shieldHooks: [], stats: { shieldMax: 600, shieldRegen: 40 }, radius: 36 };
  const bubble = shields.attach(bubbleRt, { persistent: true, idle: 0.11, radii: new THREE.Vector3(36, 36, 36), cell: 0.16, alpha: 0.9 });
  let bubbleR = 36, shipInside = null, buildKey = -1;
  function fitBubble() {
    // grow to cover the outpost: blocks within 150 m of the core
    let far = 0;
    const C = o.cell;
    for (const b of o.build.blocks.values()) {
      _a.set(b.x * C, b.y * C, b.z * C);
      const d = _a.distanceTo(o.outpostCore);
      if (d < 150) far = Math.max(far, d + C * 0.9);
    }
    const r = THREE.MathUtils.clamp(far + 8, 30, 150);
    if (Math.abs(r - bubbleR) > 0.5) {
      bubbleR = r; bubble.opts.radii.setScalar(r); bubbleRt.radius = r; shields.refit(bubbleRt);
    }
  }
  fitBubble();

  const blockRips = fieldBlockMaterial().uniforms.uRip.value;
  let lastFieldCell = '';
  const sparkCol = new THREE.Color();
  const sparks = at => { if (o.particles) for (let k = 0; k < (quality.level ? 10 : 4); k++) o.particles.emit(at, _b.randomDirection().multiplyScalar(30), sparkCol.setRGB(0.8, 1.6, 3), 1.4, 0.35, 3); };

  return {
    curtains, bubbleRt,
    update(dt, t, g) {
      time.value = t;
      const ship = g.ship;
      // field blocks: ripple ages, and a ripple when the ship flies into one
      for (const r of blockRips) if (r.w < 1) r.w = Math.min(1, r.w + dt / 1.1);
      if (ship && o.build.blocks.size) {
        const C = o.cell, k = o.build.key(Math.round(ship.pos.x / C), Math.round(ship.pos.y / C), Math.round(ship.pos.z / C));
        const b = o.build.blocks.get(k);
        if (b?.id === 'field' && k !== lastFieldCell) ripple(blockRips, ship.pos.x, ship.pos.y, ship.pos.z);
        lastFieldCell = b?.id === 'field' ? k : '';
      }
      // docking curtains
      for (const c of curtains) {
        const u = c.mat.uniforms;
        for (const r of u.uRip.value) if (r.w < 1) r.w = Math.min(1, r.w + dt / 1.6);
        if (!ship) continue;
        if (!c.placed) { c.placed = true; c.holder.getWorldPosition(c.world); c.normal.set(0, 0, 1).applyQuaternion(c.holder.getWorldQuaternion(_q)); } // stations do not move
        const rel = _a.subVectors(ship.pos, c.world);
        const sd = rel.dot(c.normal);
        const lateral = _b.copy(rel).addScaledVector(c.normal, -sd).length();
        const near = THREE.MathUtils.clamp(1 - (Math.abs(sd) + Math.max(0, lateral - c.bay.r)) / 160, 0, 1);
        u.uNear.value += (near - u.uNear.value) * (1 - Math.exp(-4 * dt));
        const side = Math.sign(sd);
        if (c.side && side !== c.side && lateral < c.bay.r) {
          // crossing: ripple in the curtain's own plane
          c.mesh.worldToLocal(_c.copy(ship.pos));
          ripple(u.uRip.value, _c.x, _c.y, 0);
          g.onCurtain?.(c.station);
        }
        c.side = side || c.side;
      }
      // outpost bubble: grow with the outpost, stop bolts, ripple when the ship passes through
      if (o.build.version !== buildKey) { buildKey = o.build.version; fitBubble(); }
      if (g.bolts) for (const bolt of g.bolts) {
        if (bolt.life <= 0) continue;
        const reach = bubbleR + bolt.vel.length() * Math.max(dt, 1 / 30) * 1.05;
        if (bolt.mesh.position.distanceToSquared(o.outpostCore) > reach * reach) continue;
        _a.copy(bolt.mesh.position).addScaledVector(bolt.vel, -Math.max(dt, 1 / 30) * 1.05);
        const hit = shields.intersectSegment(bubbleRt, _a, bolt.mesh.position, _c);
        if (!hit) continue;
        shields.absorb(bubbleRt, hit, g.boltDmg || 8, { type: 'energy' });
        bolt.life = 0; bolt.mesh.visible = false;
        sparks(hit);
      }
      // combat/projectiles.js pool (structure of arrays): enemy shots that cross the bubble are stopped
      // while it holds; once it collapses they pass and torpedoes reach the outpost.
      const P = g.projectiles;
      if (P) for (let i = 0; i < P.hi; i++) {
        if (!P.on[i] || P.own[i] !== 1) continue; // OWNER.enemy
        _b.set(P.px[i], P.py[i], P.pz[i]);
        _a.set(P.vx[i], P.vy[i], P.vz[i]);
        const step = Math.max(dt, 1 / 30) * 1.05, reach = bubbleR + _a.length() * step;
        if (_b.distanceToSquared(o.outpostCore) > reach * reach) continue;
        _a.multiplyScalar(-step).add(_b);
        const hit = shields.intersectSegment(bubbleRt, _a, _b, _c);
        if (!hit) continue;
        if (shields.absorb(bubbleRt, hit, P.dmg[i] || 8, { type: 'energy' }) > 0) continue;
        P.kill(i);
        sparks(hit);
      }
      if (ship) {
        const inside = ship.pos.distanceTo(o.outpostCore) < bubbleR;
        if (shipInside !== null && inside !== shipInside) {
          const st = shields.get(bubbleRt);
          if (st) { _a.subVectors(ship.pos, o.outpostCore).normalize(); shields.absorb(bubbleRt, _b.copy(o.outpostCore).addScaledVector(_a, bubbleR), 0.01, { type: 'energy' }); }
        }
        shipInside = inside;
      }
    },
  };
}
