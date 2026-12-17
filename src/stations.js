import * as THREE from 'three';
import { panelTexture, windowTexture, solarTexture, repeat } from './textures.js';
import { mergeStatic, instanceBlinkers } from './merge.js'; // [perf]

const PANEL = panelTexture(5), WIN = windowTexture(6), SOLAR = solarTexture();
const hull = (rx = 1, ry = 1, tint = '#c9d0d8', glow = 1.8) => new THREE.MeshStandardMaterial({
  color: tint, map: repeat(PANEL, rx, ry), metalness: 0.6, roughness: 0.45,
  emissive: '#ffe2b0', emissiveMap: repeat(WIN, rx, ry), emissiveIntensity: glow,
});
const dark = new THREE.MeshStandardMaterial({ color: '#2b313c', metalness: 0.8, roughness: 0.4 });
const glow = (c, k = 4) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k) });
const solar = new THREE.MeshStandardMaterial({ map: SOLAR, metalness: 0.7, roughness: 0.25, emissive: '#0a1a50', emissiveIntensity: 0.4 });

function blinkers(group, pts, list) {
  const geo = new THREE.SphereGeometry(2.2, 8, 6);
  pts.forEach((p, i) => {
    const m = new THREE.Mesh(geo, glow(i % 2 ? '#ff3344' : '#33ff88', 6));
    m.position.copy(p); group.add(m);
    list.push({ mesh: m, phase: i * 0.37 });
  });
}
// [gfx] Chasing guide lights: one Points draw per station, animated entirely in the vertex shader.
// Each light has a phase along its lane; a bright pulse runs along the lane toward the dock.
const guideMat = new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 }, uScale: { value: 500 } },
  vertexShader: `attribute float aPhase; attribute vec3 aColor; uniform float uTime, uScale; varying vec3 vC; varying float vB;
    void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0);
      float k = fract(aPhase - uTime * 0.45);
      vB = 0.22 + 1.6 * pow(1.0 - k, 10.0) + 0.5 * pow(1.0 - fract(k + 0.5), 14.0);
      vC = aColor; gl_PointSize = clamp(4.5 * uScale / -mv.z, 1.5, 40.0); gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `varying vec3 vC; varying float vB;
    void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.05, d); gl_FragColor = vec4(vC * vB * a * a * 3.0, 1.0); }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
});
function guides(group, lanes, color) {
  const pos = [], ph = [], col = [], c = new THREE.Color(color);
  lanes.forEach(lane => lane.forEach((p, i) => { pos.push(p.x, p.y, p.z); ph.push(i / lane.length); col.push(c.r, c.g, c.b); }));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aPhase', new THREE.Float32BufferAttribute(ph, 1));
  g.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
  const pts = new THREE.Points(g, guideMat);
  pts.onBeforeRender = (r, s, cam) => {
    guideMat.uniforms.uTime.value = performance.now() / 1000;
    guideMat.uniforms.uScale.value = r.getDrawingBufferSize(_gs).y / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov || 60) / 2));
  };
  group.add(pts);
  return pts;
}
const _gs = new THREE.Vector2();
const lane = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const circle = (n, r, y) => lane(n, i => new THREE.Vector3(Math.cos(i / n * Math.PI * 2) * r, y, Math.sin(i / n * Math.PI * 2) * r));

function tube(a, b, r, mat) {
  const d = new THREE.Vector3().subVectors(b, a);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 10), mat);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return m;
}

function haven() {
  const g = new THREE.Group(), spin = [], blink = [];
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(34, 34, 120, 32), hull(6, 3)));
  for (const s of [1, -1]) {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(34, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), hull(4, 1));
    cap.position.y = 60 * s; cap.scale.y = 0.6 * s; g.add(cap);
  }
  const ring = new THREE.Group();
  const torus = new THREE.Mesh(new THREE.TorusGeometry(175, 17, 20, 120), hull(40, 2));
  torus.rotation.x = Math.PI / 2; ring.add(torus);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    ring.add(tube(new THREE.Vector3(Math.cos(a) * 30, 0, Math.sin(a) * 30), new THREE.Vector3(Math.cos(a) * 165, 0, Math.sin(a) * 165), 5, dark));
  }
  const pts = [];
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * 194, 0, Math.sin(a) * 194)); }
  blinkers(ring, pts, blink);
  g.add(ring); spin.push({ obj: ring, axis: 'y', speed: 0.08 });
  for (const s of [1, -1]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(200, 2, 48), solar);
    p.position.set(150 * s, 95, 0); g.add(p);
    g.add(tube(new THREE.Vector3(30 * s, 95, 0), new THREE.Vector3(52 * s, 95, 0), 3, dark));
  }
  const ant = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 3, 150, 8), dark);
  ant.position.y = 150; g.add(ant);
  blinkers(g, [new THREE.Vector3(0, 226, 0)], blink);
  const dockRing = new THREE.Mesh(new THREE.TorusGeometry(44, 2.5, 8, 64), glow('#4fd8ff', 5));
  dockRing.rotation.x = Math.PI / 2; dockRing.position.y = -88; g.add(dockRing);
  guides(g, [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, z]) => lane(12, i => new THREE.Vector3(x * 40, -330 + i * 20, z * 40))), '#4fd8ff');
  guides(ring, [circle(48, 194, 9), circle(48, 194, -9)], '#ffc46a');
  return { g, spin, blink };
}

function forge() {
  const g = new THREE.Group(), spin = [], blink = [];
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(24, 32, 560, 20), hull(4, 14, '#b9b2a8')));
  const mods = [[60, 150, 0], [-55, 60, 30], [40, -40, -50], [-40, 210, -40], [50, 260, 40], [-60, -120, 0]];
  mods.forEach(([x, y, z], i) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(70, 46, 60), hull(2, 1, i % 2 ? '#a9b1bb' : '#c2a98f'));
    b.position.set(x, y, z); g.add(b);
    g.add(tube(new THREE.Vector3(0, y, 0), new THREE.Vector3(x * 0.6, y, z * 0.6), 6, dark));
  });
  const furnace = new THREE.Mesh(new THREE.SphereGeometry(52, 32, 24), new THREE.MeshStandardMaterial({ color: '#331408', emissive: '#ff5a12', emissiveIntensity: 2.6, roughness: 0.6 }));
  furnace.position.y = -240; g.add(furnace);
  const cage = new THREE.Mesh(new THREE.TorusGeometry(70, 4, 8, 64), dark);
  cage.position.y = -240; g.add(cage); spin.push({ obj: cage, axis: 'x', speed: 0.3 });
  [80, 200].forEach((y, i) => {
    const r = new THREE.Mesh(new THREE.TorusGeometry(130, 9, 14, 90), hull(30, 1));
    r.rotation.x = Math.PI / 2;
    const holder = new THREE.Group(); holder.position.y = y; holder.add(r); g.add(holder);
    spin.push({ obj: holder, axis: 'y', speed: i ? -0.12 : 0.1 });
  });
  const crane = new THREE.Mesh(new THREE.BoxGeometry(220, 6, 6), dark);
  crane.position.y = 290; g.add(crane); spin.push({ obj: crane, axis: 'y', speed: 0.05 });
  blinkers(g, [new THREE.Vector3(110, 290, 0), new THREE.Vector3(-110, 290, 0), new THREE.Vector3(0, 300, 0)], blink);
  guides(g, [0, 1, 2, 3].map(k => lane(16, i => new THREE.Vector3(Math.cos(k * Math.PI / 2 + 0.785) * 36, -200 + i * 26, Math.sin(k * Math.PI / 2 + 0.785) * 36))), '#ffb050');
  return { g, spin, blink };
}

function harbor() {
  const g = new THREE.Group(), spin = [], blink = [];
  const glass = new THREE.MeshStandardMaterial({ color: '#bfe9ff', transparent: true, opacity: 0.35, metalness: 0.1, roughness: 0.05, emissive: '#2a9cff', emissiveIntensity: 0.6, depthWrite: false });
  const domes = [[0, 0, 0, 70], [150, 20, 40, 48], [-130, -10, 60, 52], [40, -20, -150, 44], [-60, 40, -110, 38]];
  const centers = domes.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  domes.forEach(([x, y, z, r], i) => {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.95, r * 0.7, r * 0.5, 24), hull(4, 1, '#d6dde6'));
    base.position.set(x, y - r * 0.25, z); g.add(base);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), glass);
    dome.position.set(x, y, z); g.add(dome);
    const inner = new THREE.Mesh(new THREE.ConeGeometry(r * 0.3, r * 0.7, 6), hull(1, 1, '#ffffff', 3));
    inner.position.set(x, y + r * 0.3, z); g.add(inner);
    if (i) g.add(tube(centers[0], centers[i], 7, dark));
  });
  const dish = new THREE.Mesh(new THREE.SphereGeometry(90, 32, 12, 0, Math.PI * 2, 0, 0.55), new THREE.MeshStandardMaterial({ color: '#e6ebf2', metalness: 0.5, roughness: 0.3, side: THREE.DoubleSide }));
  dish.position.set(0, -130, 0); dish.rotation.x = Math.PI; g.add(dish);
  g.add(tube(new THREE.Vector3(0, -40, 0), new THREE.Vector3(0, -150, 0), 5, dark));
  const holder = new THREE.Group(); holder.add(dish); g.add(holder); spin.push({ obj: holder, axis: 'y', speed: 0.1 });
  blinkers(g, centers.map((c, i) => c.clone().add(new THREE.Vector3(0, domes[i][3] + 6, 0))), blink);
  guides(g, centers.slice(1).map(c => lane(10, i => new THREE.Vector3().lerpVectors(c, centers[0], i / 10).add(new THREE.Vector3(0, 9, 0)))), '#7fe0ff');
  return { g, spin, blink };
}

function prism() {
  const g = new THREE.Group(), spin = [], blink = [];
  const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(70, 0), new THREE.MeshStandardMaterial({ color: '#ff8ae8', emissive: '#d22bd0', emissiveIntensity: 2.2, metalness: 0.3, roughness: 0.15, flatShading: true }));
  crystal.scale.y = 1.6; g.add(crystal); spin.push({ obj: crystal, axis: 'y', speed: 0.2 });
  [0, 1, 2].forEach(i => {
    const holder = new THREE.Group();
    const t = new THREE.Mesh(new THREE.TorusGeometry(150 + i * 28, 6, 10, 120), hull(30, 1, '#d8d2e6'));
    holder.add(t);
    holder.rotation.set(i * 0.9, i * 0.5, 0);
    g.add(holder);
    spin.push({ obj: t, axis: i === 1 ? 'y' : 'x', speed: 0.15 + i * 0.07 });
  });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    const p = new THREE.Vector3(Math.cos(a) * 260, (i % 2 ? 40 : -40), Math.sin(a) * 260);
    const m = new THREE.Mesh(new THREE.BoxGeometry(60, 24, 60), hull(2, 1, '#cfc8e0'));
    m.position.copy(p); m.lookAt(0, p.y, 0); g.add(m);
    g.add(tube(new THREE.Vector3(0, p.y * 0.3, 0), p, 4, dark));
    blinkers(g, [p.clone().add(new THREE.Vector3(0, 16, 0))], blink);
  }
  guides(g, [circle(40, 112, 0)], '#ff8ae8');
  return { g, spin, blink };
}

// [world] Anvil Yards: a capital drydock. Open truss gantries around a half-built capital hull.
function anvil() {
  const g = new THREE.Group(), spin = [], blink = [];
  const beamMat = hull(20, 1, '#a8aeb8', 1.2);
  for (const sx of [1, -1]) for (const sy of [1, -1]) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(14, 14, 620), beamMat);
    b.position.set(sx * 120, sy * 80, 0); g.add(b);
  }
  for (let i = 0; i < 9; i++) {
    const z = -280 + i * 70;
    for (const sy of [1, -1]) { const r = new THREE.Mesh(new THREE.BoxGeometry(254, 8, 8), dark); r.position.set(0, sy * 80, z); g.add(r); }
    for (const sx of [1, -1]) { const r = new THREE.Mesh(new THREE.BoxGeometry(8, 174, 8), dark); r.position.set(sx * 120, 0, z); g.add(r); }
  }
  // the capital hull on the slipway: finished plating toward the bow, bare ribs aft
  const hullMat = hull(8, 2, '#8d96a3', 0.6);
  const bow = new THREE.Mesh(new THREE.CylinderGeometry(20, 62, 220, 8, 1).rotateX(Math.PI / 2), hullMat);
  bow.position.z = -170; bow.scale.y = 0.62; g.add(bow);
  const mid = new THREE.Mesh(new THREE.BoxGeometry(110, 70, 120), hullMat);
  mid.position.z = 0; g.add(mid);
  for (let i = 0; i < 6; i++) {
    const rib = new THREE.Mesh(new THREE.TorusGeometry(58, 3.5, 6, 24, Math.PI * 1.2), dark);
    rib.position.z = 80 + i * 32; rib.rotation.z = -Math.PI * 0.1; rib.scale.y = 0.75; g.add(rib);
  }
  const keel = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 220), dark);
  keel.position.set(0, -42, 160); g.add(keel);
  // hab block, crane and welding arcs
  const hab = new THREE.Mesh(new THREE.BoxGeometry(90, 60, 110), hull(3, 1, '#c7ccd4', 2));
  hab.position.set(0, 160, -40); g.add(hab);
  g.add(tube(new THREE.Vector3(0, 88, -40), new THREE.Vector3(0, 130, -40), 7, dark));
  const crane = new THREE.Group();
  const arm = new THREE.Mesh(new THREE.BoxGeometry(6, 6, 240), dark); arm.position.z = 60; crane.add(arm);
  crane.position.set(0, 96, 0); g.add(crane); spin.push({ obj: crane, axis: 'y', speed: 0.04 });
  const weld = glow('#9fd8ff', 9);
  for (let i = 0; i < 4; i++) {
    const w = new THREE.Mesh(new THREE.SphereGeometry(2.5, 8, 6), weld);
    w.position.set((i % 2 ? 1 : -1) * 55, (i < 2 ? 1 : -1) * 30, 90 + i * 30); g.add(w);
    blink.push({ mesh: w, phase: i * 0.29 });
  }
  const pts = [];
  for (const sx of [1, -1]) for (const sy of [1, -1]) for (const z of [-310, 310]) pts.push(new THREE.Vector3(sx * 120, sy * 80, z));
  blinkers(g, pts, blink);
  guides(g, [[1, 0], [-1, 0]].map(([x]) => lane(16, i => new THREE.Vector3(x * 60, -110, -420 + i * 26))), '#ffd27a');
  return { g, spin, blink };
}

// [world] Economy data per station. prices: multiplier on MATERIALS[k].value (missing = 1).
// sells: specialities stocked deep and sold cheap. wants: what the contract board asks for.
// refinery: recipe ids from world/economy.js. yardTier: largest part tier the shipyard can build.
export const STATION_DEFS = [
  { id: 'haven', name: 'Haven Ring', blurb: 'Frontier hub. Fair prices for everything.', pos: [0, 0, -450], make: haven,
    prices: { iron: 1, copper: 1, ice: 1, titanium: 1, crystal: 1, iridium: 0.95, helium3: 0.95, exotic: 0.9, plates: 1, circuits: 1.05, optics: 1.05, cores: 1.1 },
    wants: ['iron', 'copper', 'ice'], sells: ['plates'], refinery: ['plates'], yardTier: 2 },
  { id: 'forge', name: 'Forge Spire', blurb: 'Smelters run day and night. Pays well for metals and stamps out alloy plate.', pos: [2700, 150, -2300], make: forge,
    prices: { iron: 1.45, copper: 1.3, ice: 0.8, titanium: 1.5, crystal: 0.9, iridium: 1.35, helium3: 0.85, exotic: 1, plates: 0.82, circuits: 1, optics: 1.1, cores: 1.15 },
    wants: ['iron', 'titanium', 'copper', 'iridium'], sells: ['plates'], refinery: ['plates', 'circuits'], yardTier: 3 },
  { id: 'harbor', name: 'Ice Harbor', blurb: 'Water refinery under the glow of Thale. Grinds lenses and buys gas.', pos: [-3300, -300, 1500], make: harbor,
    prices: { iron: 0.9, copper: 1.1, ice: 1.8, titanium: 1, crystal: 1.1, iridium: 1, helium3: 1.5, exotic: 1.05, plates: 1.1, circuits: 1.1, optics: 0.82, cores: 1.1 },
    wants: ['ice', 'copper', 'helium3'], sells: ['optics'], refinery: ['optics', 'plates'], yardTier: 2 },
  { id: 'prism', name: 'Prism Exchange', blurb: 'Crystal brokers who ask few questions. Circuit foundries and a back room full of data cores.', pos: [1800, 500, 3900], make: prism,
    prices: { iron: 0.8, copper: 1.1, ice: 1, titanium: 1.25, crystal: 1.8, iridium: 1.15, helium3: 1.05, exotic: 1.6, plates: 1.05, circuits: 0.82, optics: 0.95, cores: 1.2 },
    wants: ['crystal', 'titanium', 'exotic'], sells: ['circuits', 'optics'], refinery: ['circuits', 'optics'], yardTier: 2, coreBroker: true },
  { id: 'anvil', name: 'Anvil Yards', blurb: 'Capital drydock on the far side of the belt. Builds hulls of any size and pays top rates for iridium.', pos: [-5200, 600, -5600], make: anvil,
    prices: { iron: 1.1, copper: 1.1, ice: 0.9, titanium: 1.3, crystal: 1.1, iridium: 1.6, helium3: 1.3, exotic: 1.4, plates: 1.25, circuits: 1.25, optics: 1.2, cores: 0.9 },
    wants: ['iridium', 'plates', 'circuits', 'helium3'], sells: ['cores'], refinery: ['cores', 'plates'], yardTier: 4 },
];

export function createStations(scene) {
  return STATION_DEFS.map(def => {
    const { g, spin, blink } = def.make();
    instanceBlinkers(blink); mergeStatic(g, spin.map(s => s.obj), blink.map(b => b.mesh)); // [perf] fewer draw calls, same look
    g.position.fromArray(def.pos);
    scene.add(g);
    const st = { ...def, group: g, position: g.position, dockR: 380 };
    st.update = (t, dt) => {
      spin.forEach(s => { s.obj.rotation[s.axis] += s.speed * dt; });
      blink.forEach(b => { b.mesh.visible = ((t * 0.8 + b.phase) % 1) < 0.5; });
    };
    return st;
  });
}
