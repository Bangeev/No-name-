// Dev gallery for the parts catalog (parts.html, not part of the game bundle).
// Every registered part on a turntable grid with its stats, plus the example blueprints assembled
// with a minimal stand-in for the ship runtime. URL params: ?cat=engine, ?view=designs, ?part=id,
// ?spin=0, ?boxes=1, ?q=0..3 (quality tier), ?paint=#hex, ?az=deg&el=deg (camera angles).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { quality } from '../quality.js';
import { createSky, bakeSky, SUN_DIR } from '../sky.js';
import { createPost } from '../post.js';
import { CELL, ROT, SLOTS, CATEGORIES, allParts, getPart } from './api.js';
import { getSlotMaterials } from './materials.js';
import { tris } from './kit.js';
import './catalog/index.js';
import { DESIGNS } from './catalog/designs.js';

const P = new URLSearchParams(location.search);
if (P.has('q')) quality.set(+P.get('q'), { persist: false });

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, quality.maxPixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 5000);
scene.add(new THREE.HemisphereLight(0x6f80b8, 0x2a1820, 0.9));
const fill = new THREE.DirectionalLight(0x9fb4ff, 0.9);
fill.position.set(0.3, 0.6, 1); camera.add(fill); camera.add(fill.target); fill.target.position.set(0, 0, -1);
scene.add(camera);
const sun = new THREE.DirectionalLight(0xfff0dd, 2.8);
sun.position.copy(SUN_DIR).multiplyScalar(1000);
scene.add(sun);
scene.add(createSky());
bakeSky(renderer, scene);
const post = createPost(renderer, scene, camera);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

const MATS = getSlotMaterials();
const PAINTS = ['#d9dde2', '#5a6270', '#b8323c', '#3466c2', '#d9962e', '#3a9a6e', '#e8e4da', '#2b2f36'];
const CAT_PAINT = { cockpit: '#d9dde2', wing: '#3466c2', engine: '#5a6270', power: '#e8e4da', cargo: '#d9962e', armor: '#5a6270', utility: '#d9dde2', cosmetic: '#b8323c', structure: '#d9dde2' };
let paintOverride = P.get('paint');

// ---------- building ----------
// Builds a part into per-slot merged meshes (what the ship runtime does for a whole ship).
function buildPart(def, paint, rot = 0, rotY = 0) {
  const lists = Object.fromEntries(SLOTS.map(s => [s, []]));
  const col = new THREE.Color();
  def.build({
    add(slot, geo, color) {
      if (!lists[slot]) throw new Error(`${def.id}: unknown slot ${slot}`);
      for (const k of ['position', 'normal', 'uv']) if (!geo.attributes[k]) throw new Error(`${def.id}: ${slot} geometry lacks ${k}`);
      const g = geo.index ? geo.toNonIndexed() : geo;
      col.set(slot === 'paint' ? paint : color ?? '#ffffff');
      const n = g.attributes.position.count, a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { a[i * 3] = col.r; a[i * 3 + 1] = col.g; a[i * 3 + 2] = col.b; }
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
      lists[slot].push(g);
    },
  });
  const group = new THREE.Group();
  let t = 0;
  const box = new THREE.Box3();
  for (const s of SLOTS) {
    if (!lists[s].length) continue;
    const g = mergeGeometries(lists[s], false);
    if (!g) throw new Error(`${def.id}: could not merge slot ${s} (attribute mismatch)`);
    t += tris(g);
    g.computeBoundingBox(); box.union(g.boundingBox);
    group.add(new THREE.Mesh(g, MATS[s]));
  }
  return { group, tris: t, box };
}

// Checks the geometry stays inside the footprint box.
function footprintIssue(def, box) {
  const h = def.size.map(v => v * CELL / 2), tol = 0.006; // decals sit 4 mm proud
  const d = [-h[0] - box.min.x, box.max.x - h[0], -h[1] - box.min.y, box.max.y - h[1], -h[2] - box.min.z, box.max.z - h[2]];
  const faces = ['-x', '+x', '-y', '+y', '-z', '+z'].map((f, i) => d[i] > tol ? `${f} ${(d[i] * 100).toFixed(1)}cm` : '').filter(Boolean);
  return faces.length ? 'outside footprint ' + faces.join(' ') : '';
}

// Assembles a blueprint ({part, cell, rot, paint}[]) as the ship runtime would: rotated footprint,
// anchor cell = min corner after rotation.
export function assemble(bp, paints) {
  const ship = new THREE.Group(), q = new THREE.Quaternion();
  let t = 0; const missing = new Set(), occ = new Map(), clash = [];
  for (const e of bp.parts) {
    const def = getPart(e.part);
    if (!def) { missing.add(e.part); continue; }
    const r = e.rot | 0;
    const sz = new THREE.Vector3(...def.size).applyQuaternion(ROT[r]);
    const ext = [Math.abs(Math.round(sz.x)), Math.abs(Math.round(sz.y)), Math.abs(Math.round(sz.z))];
    for (let x = 0; x < ext[0]; x++) for (let y = 0; y < ext[1]; y++) for (let z = 0; z < ext[2]; z++) {
      const key = [e.cell[0] + x, e.cell[1] + y, e.cell[2] + z].join(',');
      if (occ.has(key)) clash.push(`${e.part} overlaps ${occ.get(key)} at ${key}`); else occ.set(key, e.part);
    }
    const { group, tris: n } = buildPart(def, paints[e.paint | 0] ?? paints[0]);
    t += n;
    q.copy(ROT[r]);
    group.quaternion.copy(q);
    group.position.set((e.cell[0] + ext[0] / 2) * CELL, (e.cell[1] + ext[1] / 2) * CELL, (e.cell[2] + ext[2] / 2) * CELL);
    ship.add(group);
  }
  if (missing.size) console.warn('blueprint uses unknown parts', [...missing]);
  if (clash.length) console.warn(bp.id + ': ' + clash.slice(0, 8).join('; '));
  // centre on the bounding box
  const b = new THREE.Box3().setFromObject(ship), c = b.getCenter(new THREE.Vector3());
  for (const ch of ship.children) ch.position.sub(c);
  return { group: ship, tris: t, size: b.getSize(new THREE.Vector3()) };
}

// ---------- layout ----------
const world = new THREE.Group(); scene.add(world);
const labels = document.getElementById('labels');
let items = [], spin = P.get('spin') !== '0', boxes = P.get('boxes') === '1';
const view = P.get('view') || (P.get('part') ? 'part' : 'parts');
const sheet = view === 'sheet';
let cat = P.get('cat') || 'all';

function clear() {
  for (const it of items) it.obj.traverse(o => o.geometry?.dispose());
  world.clear(); labels.innerHTML = ''; items = [];
}
function label(html) { const d = document.createElement('div'); d.className = 'lbl'; d.innerHTML = html; labels.appendChild(d); return d; }
const fmt = o => Object.entries(o || {}).map(([k, v]) => `${k} ${v}`).join(' · ');

function showParts() {
  clear();
  let list = allParts();
  if (view === 'part') list = list.filter(p => p.id === P.get('part'));
  else if (cat !== 'all') list = list.filter(p => p.category === cat);
  const perRow = Math.max(3, Math.ceil(Math.sqrt(list.length * 1.6)));
  let x = 0, z = 0, rowDepth = 0, col = 0, maxX = 0, totalTris = 0;
  const issues = [];
  for (const def of list) {
    const paint = paintOverride || CAT_PAINT[def.category] || PAINTS[0];
    let built;
    try { built = buildPart(def, paint); } catch (e) { console.error(e); issues.push(def.id + ': ' + e.message); continue; }
    const fx = def.size[0] * CELL, fz = def.size[2] * CELL;
    const span = Math.max(fx, fz, 3) + 2.5;
    if (col >= perRow) { col = 0; x = 0; z += rowDepth; rowDepth = 0; }
    const holder = new THREE.Group();
    holder.position.set(x + span / 2, def.size[1] * CELL / 2, z + span / 2);
    holder.add(built.group);
    const fp = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(...def.size.map(v => v * CELL))), new THREE.LineBasicMaterial({ color: 0x3f6f9f, transparent: true, opacity: 0.55 }));
    fp.visible = boxes; built.group.add(fp);
    world.add(holder);
    const issue = footprintIssue(def, built.box);
    if (issue) { issues.push(def.id + ': ' + issue); console.warn(def.id, issue); }
    totalTris += built.tris;
    const el = label(`<div class="n">${def.name}</div><div class="s">${def.id} · ${def.size.join('×')} · T${def.tier}${def.unique ? ' · unique' : ''} · ${built.tris} tris</div>` +
      `<div class="s">${def.mass} t · ${def.hp} hp${Object.keys(def.stats).length ? ' · ' + fmt(def.stats) : ''}</div><div class="s">${fmt(def.cost)}</div>` +
      (issue ? `<div class="w">${issue}</div>` : ''));
    items.push({ obj: holder, spinObj: built.group, fp, el, def, tris: built.tris, radius: Math.max(0.6, built.box.getSize(new THREE.Vector3()).length() / 2), center: built.box.getCenter(new THREE.Vector3()), anchor: new THREE.Vector3(0, -def.size[1] * CELL / 2 - 0.3, span / 2 - 0.6) });
    x += span; maxX = Math.max(maxX, x); rowDepth = Math.max(rowDepth, span + 1.6); col++;
  }
  z += rowDepth;
  world.position.set(-maxX / 2, 0, -z / 2);
  document.getElementById('sum').textContent = `${list.length} parts · ${totalTris} tris` + (issues.length ? ` · ${issues.length} issues` : '');
  frameBox(view === 'part' ? 0.8 : 1);
  window.__issues = issues;
  window.__stats = items.map(i => ({ id: i.def.id, cells: i.def.size[0] * i.def.size[1] * i.def.size[2], tris: i.tris }));
}

function showDesigns() {
  clear();
  let x = 0; const gap = 6, built = [];
  for (const d of DESIGNS.filter(d => !P.get('design') || d.id === P.get('design'))) {
    const a = assemble(d, d.paints);
    built.push([d, a]);
  }
  const total = built.reduce((s, [, a]) => s + a.size.x + gap, -gap);
  for (const [d, a] of built) {
    const holder = new THREE.Group();
    holder.position.set(-total / 2 + x + a.size.x / 2, 0, 0);
    holder.add(a.group); world.add(holder);
    const el = label(`<div class="n">${d.name}</div><div class="s">${d.parts.length} parts · ${a.tris} tris · ${a.size.x.toFixed(0)}×${a.size.y.toFixed(0)}×${a.size.z.toFixed(0)} m</div><div class="s">${d.desc}</div>`);
    items.push({ obj: holder, spinObj: a.group, el, anchor: new THREE.Vector3(0, -a.size.y / 2 - 1, a.size.z / 2) });
    x += a.size.x + gap;
  }
  window.__issues = [];
  document.getElementById('sum').textContent = `${DESIGNS.length} designs`;
  frameBox(P.get('design') ? 0.75 : 1);
}

function frameBox(k) {
  world.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(world), s = b.getBoundingSphere(new THREE.Sphere());
  const az = THREE.MathUtils.degToRad(+(P.get('az') ?? 35)), el = THREE.MathUtils.degToRad(+(P.get('el') ?? 32));
  const fov = THREE.MathUtils.degToRad(camera.fov / 2), d = s.radius / Math.sin(Math.min(fov, Math.atan(Math.tan(fov) * camera.aspect))) * 0.82 * k;
  camera.position.set(s.center.x + Math.sin(az) * Math.cos(el) * d, s.center.y + Math.sin(el) * d, s.center.z + Math.cos(az) * Math.cos(el) * d);
  controls.target.copy(s.center); controls.update();
}
function frame(extent, k) {
  const az = THREE.MathUtils.degToRad(+(P.get('az') ?? 35)), el = THREE.MathUtils.degToRad(+(P.get('el') ?? 32));
  const d = extent * 0.95 * k / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.62 * Math.max(1, 1.4 / camera.aspect);
  camera.position.set(Math.sin(az) * Math.cos(el) * d, Math.sin(el) * d, Math.cos(az) * Math.cos(el) * d);
  controls.target.set(0, 0, 0); controls.update();
}

// ---------- UI ----------
const cats = document.getElementById('cats');
for (const c of ['all', ...CATEGORIES.filter(c => allParts().some(p => p.category === c)), 'designs']) {
  const b = document.createElement('button'); b.textContent = c;
  if ((view === 'designs' && c === 'designs') || (view === 'parts' && c === cat)) b.className = 'on';
  b.onclick = () => { const u = new URL(location.href); u.searchParams.delete('part'); if (c === 'designs') { u.searchParams.set('view', 'designs'); u.searchParams.delete('cat'); } else { u.searchParams.delete('view'); u.searchParams.set('cat', c); } location.href = u; };
  cats.appendChild(b);
}
const sel = document.getElementById('paint');
sel.innerHTML = '<option value="">paint: by category</option>' + PAINTS.map(p => `<option ${p === paintOverride ? 'selected' : ''}>${p}</option>`).join('');
sel.onchange = () => { paintOverride = sel.value || null; view === 'designs' ? showDesigns() : showParts(); };
const spinBtn = document.getElementById('spin'); spinBtn.className = spin ? 'on' : '';
spinBtn.onclick = () => { spin = !spin; spinBtn.className = spin ? 'on' : ''; };
const boxBtn = document.getElementById('boxes'); boxBtn.className = boxes ? 'on' : '';
boxBtn.onclick = () => { boxes = !boxes; boxBtn.className = boxes ? 'on' : ''; items.forEach(i => { if (i.fp) i.fp.visible = boxes; }); };

view === 'designs' ? showDesigns() : showParts();
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); post.setSize(innerWidth, innerHeight); });

const v = new THREE.Vector3(), clock = new THREE.Clock();
const startYaw = THREE.MathUtils.degToRad(+(P.get('yaw') ?? -35));
items.forEach(i => { i.spinObj.rotation.y = startYaw; });
let frames = 0;
// Contact sheet: one viewport per part, each framed on its own part (no post-processing).
function renderSheet() {
  const sheetCam = camera; camera.fov = 30; renderer.toneMappingExposure = 1.75;
  const n = items.length, aspect = innerWidth / (innerHeight - 40);
  const cols = Math.max(1, Math.ceil(Math.sqrt(n * aspect))), rows = Math.ceil(n / cols);
  const tw = innerWidth / cols, th = (innerHeight - 40) / rows;
  const az = THREE.MathUtils.degToRad(+(P.get('az') ?? 35)), el = THREE.MathUtils.degToRad(+(P.get('el') ?? 28));
  renderer.setScissorTest(true);
  renderer.autoClear = true;
  items.forEach((it, idx) => {
    items.forEach(o => { o.obj.visible = o === it; });
    const cx = idx % cols, cy = Math.floor(idx / cols);
    const x = cx * tw, y = innerHeight - 40 - (cy + 1) * th;
    renderer.setViewport(x, y, tw, th); renderer.setScissor(x, y, tw, th);
    sheetCam.aspect = tw / th; sheetCam.updateProjectionMatrix();
    const c = new THREE.Vector3(); it.obj.getWorldPosition(c); if (it.center) c.add(it.center.clone().applyEuler(it.spinObj.rotation));
    const d = it.radius / Math.sin(THREE.MathUtils.degToRad(sheetCam.fov / 2)) * (sheetCam.aspect < 1 ? 1 / sheetCam.aspect : 1) * 0.92;
    sheetCam.position.set(c.x + Math.sin(az) * Math.cos(el) * d, c.y + Math.sin(el) * d, c.z + Math.cos(az) * Math.cos(el) * d);
    sheetCam.lookAt(c);
    sheetCam.updateMatrixWorld();
    renderer.render(scene, sheetCam);
    it.el.style.left = (x + tw / 2) + 'px'; it.el.style.top = (innerHeight - y - 46) + 'px'; it.el.style.display = '';
    it.el.style.transform = 'translate(-50%, -100%)';
  });
  items.forEach(o => { o.obj.visible = true; });
  renderer.setScissorTest(false);
}
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  if (spin) items.forEach(i => { i.spinObj.rotation.y += dt * 0.35; });
  if (sheet) { renderSheet(); if (++frames === 3) window.__ready = true; return; }
  controls.update();
  post.render();
  for (const i of items) {
    v.copy(i.anchor); i.obj.localToWorld(v); v.project(camera);
    const vis = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
    i.el.style.display = vis ? '' : 'none';
    if (vis) { i.el.style.left = ((v.x * 0.5 + 0.5) * innerWidth) + 'px'; i.el.style.top = ((-v.y * 0.5 + 0.5) * innerHeight) + 'px'; }
  }
  if (++frames === 3) window.__ready = true;
});
