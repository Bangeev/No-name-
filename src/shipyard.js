import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ORES } from './asteroids.js';
import { quality } from './quality.js';
import { CATEGORIES, MATERIALS, allParts, getPart, CELL as C } from './parts/api.js';
import { unlocks } from './world/unlocks.js';
import {
  PAINTS, PRESETS, GRID, MAX_PARTS, computeStats, finalStats, validateDesign, encodeDesign, decodeBlueprint, shareCode,
  sanitizeDesign, toDesign, starterDesign, designCost, layout,
} from './shipdesign.js';
import { key, inGrid, rotSize, footprint, attachFaces, mirrorPart, turn, FACE_DIRS, RM } from './core/grid.js';
import { partsMesh, ghostGeometry } from './core/mesh.js';
import { designThumb, partSheet } from './core/thumbs.js';
import { loadBook, saveDesign, deleteDesign } from './core/book.js';
import { reachable } from './core/layout.js';
import './shipyard.css';

// Shipyard: free-form modular ship editor, opened while docked. Materials are paid from a working copy
// of the hold and only committed on Save & launch, so Cancel (or closing the tab) loses nothing.
const STAT_ROWS = [
  ['mass', 'Mass', v => v.toFixed(1) + ' t', 0],
  ['tw', 'Thrust/weight', v => v.toFixed(1), 1],
  ['maxSpeed', 'Top speed', v => Math.round(v) + ' m/s', 1],
  ['turn', 'Turn rate', v => Math.round(v * 100) + '%', 1],
  ['cargo', 'Cargo', v => Math.round(v) + '', 1],
  ['hullMax', 'Hull', v => Math.round(v) + '', 1],
  ['shieldMax', 'Shield', v => Math.round(v) + '', 1],
  ['laserDps', 'Mining', v => v.toFixed(1) + '/s', 1],
  ['power', 'Power', v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1), 1],
];
const fmtDelta = (k, d) => {
  const v = Math.abs(d), s = d > 0 ? '+' : '−';
  if (k === 'turn') return s + Math.round(v * 100) + '%';
  return s + (['mass', 'laserDps', 'tw', 'power'].includes(k) ? v.toFixed(1) : Math.round(v));
};
const matName = k => MATERIALS[k]?.name || ORES[k]?.name || k;
const matColor = k => MATERIALS[k]?.color || ORES[k]?.color || '#ccc';
const costHTML = cost => Object.entries(cost).map(([k, n]) => `<span title="${matName(k)}"><i style="background:${matColor(k)}"></i>${n}</span>`).join('');
const costText = cost => Object.entries(cost).map(([k, n]) => `${n} ${matName(k)}`).join(', ');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CAT_NAME = { structure: 'Hull', cockpit: 'Cockpits', engine: 'Engines', wing: 'Wings', power: 'Power', shield: 'Shields', weapon: 'Weapons', cargo: 'Cargo', utility: 'Utility', cosmetic: 'Cosmetic' };
const CHUNK = 12;
const chunkKey = c => key(Math.floor(c[0] / CHUNK), Math.floor(c[1] / CHUNK), Math.floor(c[2] / CHUNK));
const pk = p => key(...p.c) + ':' + p.id;
const sameP = (a, b) => a.id === b.id && a.c[0] === b.c[0] && a.c[1] === b.c[1] && a.c[2] === b.c[2] && a.r === b.r;
const statsFor = s => ({ ...s, tw: s.thrust / Math.max(0.1, s.mass * 9.81), power: s.powerGen - s.powerUse });

export class Shipyard {
  // opts: { renderer, render(scene, camera), sfx, onLaunch({ design, blueprint, cargo }), onCancel() }
  constructor(opts) {
    this.o = opts;
    this.active = false;
    this.sel = 'core-cube'; this.rot = 0; this.paint = 0; this.tool = 'place'; this.mirror = true;
    this.cat = 'structure'; this.search = '';
    this.parts = new Map(); this.occ = new Map(); this.chunks = new Map();
    this.selection = new Set(); this.clip = null; this.pasting = false;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#060913');
    this.camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.3, 4000);
    this.orbit = { theta: 2.35, phi: 1.08, dist: 40, target: new THREE.Vector3(), goal: new THREE.Vector3() };
    this.buildScene();
    this.buildUI();
  }

  // ---------- scene ----------
  buildScene() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0x8fa6d8, 0x1c1622, 0.7));
    const key1 = new THREE.DirectionalLight(0xfff2e0, 1.6); key1.position.set(30, 50, -20); s.add(key1);
    const rim = new THREE.DirectionalLight(0x6fa8ff, 1.0); rim.position.set(-40, 10, 40); s.add(rim);
    this.floor = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#27405f', transparent: true, opacity: 0.5 }));
    s.add(this.floor);
    this.arrow = new THREE.Mesh(new THREE.ConeGeometry(1.2, 3, 3).rotateX(-Math.PI / 2).rotateZ(Math.PI / 6), new THREE.MeshBasicMaterial({ color: '#3f8fd0', transparent: true, opacity: 0.5 }));
    this.arrow.scale.y = 0.15; s.add(this.arrow);
    this.mirrorPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateY(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#5fd8ff', transparent: true, opacity: 0.025, side: THREE.DoubleSide, depthWrite: false }));
    s.add(this.mirrorPlane);
    this.view = new THREE.Group(); s.add(this.view);
    const ghostMat = () => new THREE.MeshStandardMaterial({ color: '#5fd8ff', emissive: '#1d6a8a', transparent: true, opacity: 0.55, depthWrite: false, metalness: 0.2, roughness: 0.5 });
    this.ghosts = [0, 1].map(() => { const m = new THREE.Mesh(new THREE.BufferGeometry(), ghostMat()); m.visible = false; m.renderOrder = 5; s.add(m); return m; });
    this.ghostKey = ['', ''];
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const overlay = (color, n) => {
      const m = new THREE.InstancedMesh(boxGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false }), n);
      m.count = 0; m.frustumCulled = false; m.renderOrder = 4; s.add(m); return m;
    };
    this.badMesh = overlay('#ff3048', MAX_PARTS); this.warnMesh = overlay('#ffb02e', MAX_PARTS); this.selMesh = overlay('#5fd8ff', MAX_PARTS);
    this.hoverBox = new THREE.LineSegments(new THREE.EdgesGeometry(boxGeo), new THREE.LineBasicMaterial({ color: '#ff4a5a' }));
    this.hoverBox.visible = false; s.add(this.hoverBox);
  }
  ensureEnv() {
    if (this.envDone || !this.o.renderer) return;
    this.envDone = true;
    const pm = new THREE.PMREMGenerator(this.o.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.35;
    pm.dispose();
  }

  // ---------- UI ----------
  buildUI() {
    const el = document.createElement('div');
    el.id = 'yard'; el.hidden = true;
    el.innerHTML = `
      <div id="yView"></div>
      <div class="yrect" hidden></div>
      <header class="ybar">
        <button class="ycancel" data-a="cancel">Cancel</button>
        <div class="ytitle"><b>Shipyard</b><span id="yStation"></span></div>
        <div class="ytools">
          <div class="yseg" role="group" aria-label="Tool">
            <button data-tool="place" aria-pressed="true" title="Build (B)">Build</button><button data-tool="erase" aria-pressed="false" title="Erase (E)">Erase</button><button data-tool="paint" aria-pressed="false" title="Paint (P)">Paint</button><button data-tool="select" aria-pressed="false" title="Box select (S)">Select</button>
          </div>
          <button data-a="mirror" class="ytog" aria-pressed="true" title="Mirror across the centre line (M)">Mirror X</button>
          <button data-a="undo" aria-label="Undo" title="Undo (Ctrl+Z)">↶</button>
          <button data-a="redo" aria-label="Redo" title="Redo (Ctrl+Y)">↷</button>
          <button data-a="book" title="Blueprint book">Blueprints</button>
        </div>
        <button class="ystatsbtn" data-a="stats" aria-pressed="false">Stats</button>
        <button class="primary ylaunch" data-a="launch">Save &amp; launch</button>
      </header>
      <aside class="ypal">
        <div class="yfind"><input id="ySearch" type="search" placeholder="Search parts" aria-label="Search parts" autocomplete="off" spellcheck="false"><small id="yCount"></small></div>
        <div id="yCats" class="ycats" role="tablist"></div>
        <div id="yParts" class="yparts"></div>
        <p id="yDesc" class="ydesc"></p>
        <div id="yPaints" class="ypaints" aria-label="Paint"></div>
      </aside>
      <aside class="yside">
        <h3>Ship stats</h3>
        <div id="yStats"></div>
        <h3>Checks</h3>
        <ul id="yIssues" class="yissues"></ul>
        <h3>Hold <small id="yDelta"></small></h3>
        <ul id="yCargo" class="ycargo"></ul>
      </aside>
      <div class="yrot" role="group" aria-label="Rotate part">
        <button data-a="yaw" title="Yaw (R)">⟳<small>R</small></button><button data-a="pitch" title="Pitch (T)">⤾<small>T</small></button><button data-a="roll" title="Roll (G)">⥁<small>G</small></button>
      </div>
      <div class="ysel" hidden>
        <span id="ySelN"></span>
        <button data-a="sel-copy">Copy</button><button data-a="sel-paint">Paint</button><button data-a="sel-delete" class="danger">Delete</button><button data-a="sel-clear">Clear</button>
      </div>
      <button class="ypaste" data-a="paste" hidden>Paste</button>
      <div id="yStatus" class="ystatus"></div>
      <div id="yMsg" class="ymsg" hidden></div>
      <div id="yHint" class="yhint"></div>
      <div id="yModal" class="ymodal" hidden><div class="ycard"></div></div>`;
    document.body.appendChild(el);
    this.el = el;
    const q = s => el.querySelector(s);
    this.$ = { view: q('#yView'), parts: q('#yParts'), cats: q('#yCats'), search: q('#ySearch'), paints: q('#yPaints'), stats: q('#yStats'), issues: q('#yIssues'),
      cargo: q('#yCargo'), delta: q('#yDelta'), msg: q('#yMsg'), modal: q('#yModal'), status: q('#yStatus'), count: q('#yCount'), desc: q('#yDesc'),
      station: q('#yStation'), hint: q('#yHint'), rect: q('.yrect'), selBar: q('.ysel'), selN: q('#ySelN'), paste: q('.ypaste') };
    this.$.paints.innerHTML = PAINTS.map((p, i) => `<button class="ypaint" data-p="${i}" aria-label="${p.name} paint" title="${p.name}" style="--c:${p.body};--g:${p.glow}"></button>`).join('');
    this.$.stats.innerHTML = STAT_ROWS.map(([k, label]) => `<div class="yrow" data-k="${k}"><span>${label}</span><b></b><em></em></div>`).join('');
    this.$.hint.textContent = quality.isTouch
      ? 'Drag to orbit · Pinch to zoom · Tap a face to build'
      : 'Drag to orbit · Wheel zoom · Click a face to build · Right click erases · R T G rotate · Ctrl+Z / Ctrl+Y · F frames the ship';
    this.$.search.addEventListener('input', () => { this.search = this.$.search.value.trim().toLowerCase(); this.renderPalette(); });
    el.addEventListener('click', e => this.onClick(e));
    this.bindPointer();
    addEventListener('keydown', e => this.onKey(e));
  }
  renderPalette() {
    const yardTier = this.yardTier;
    const all = allParts();
    const cats = CATEGORIES.filter(c => all.some(p => p.category === c));
    if (!cats.includes(this.cat)) this.cat = cats[0];
    this.$.cats.innerHTML = cats.map(c => `<button role="tab" data-cat="${c}" aria-selected="${c === this.cat && !this.search}">${CAT_NAME[c] || c}</button>`).join('');
    const s = this.search;
    const list = all.filter(p => s ? (p.name + ' ' + (p.desc || '') + ' ' + p.id + ' ' + p.category).toLowerCase().includes(s) : p.category === this.cat);
    this.$.parts.innerHTML = list.map(p => {
      const lock = this.lockReason(p, yardTier);
      return `<button class="ypart${lock ? ' locked' : ''}" data-part="${p.id}" title="${esc(lock || p.desc || p.name)}">
        <i class="yicon" data-icon="${p.id}"></i><b>${esc(p.name)}</b><span class="ytier">T${p.tier || 1}</span>
        <span class="ycost">${lock ? `<em>${esc(lock)}</em>` : costHTML(p.cost || {})}</span><small class="yown"></small></button>`;
    }).join('') || '<p class="ydesc">No parts match.</p>';
    this.paintIcons();
    this.refreshPalette();
  }
  lockReason(def, tier = this.yardTier) {
    if (!unlocks.isUnlocked(def.id) && !this.salvaged(def.id)) return unlocks.reason(def.id) || 'Locked'; // a salvaged part needs no licence
    if ((def.tier || 1) > tier) return `This yard builds up to tier ${tier}`;
    return '';
  }
  paintIcons() {
    const sh = this.sheet;
    if (!sh) return;
    this.$.parts.querySelectorAll('.yicon').forEach(i => {
      const n = sh.index.get(i.dataset.icon);
      if (n === undefined) return;
      i.style.backgroundImage = `url(${sh.url})`;
      i.style.backgroundSize = `${sh.cols * 100}% ${sh.rows * 100}%`;
      i.style.backgroundPosition = `${sh.cols > 1 ? (n % sh.cols) / (sh.cols - 1) * 100 : 0}% ${sh.rows > 1 ? Math.floor(n / sh.cols) / (sh.rows - 1) * 100 : 0}%`;
    });
  }
  ensureSheet() {
    const all = allParts();
    if (this.sheet && this.sheet.index.size === all.length) return;
    setTimeout(() => { try { this.sheet = partSheet(all); this.paintIcons(); } catch (e) { console.warn('part icons failed', e); } }, 60);
  }
  refreshPalette() {
    const counts = {};
    for (const p of this.parts.values()) counts[p.id] = (counts[p.id] || 0) + 1;
    this.$.parts.querySelectorAll('.ypart').forEach(b => {
      const d = getPart(b.dataset.part);
      b.classList.toggle('sel', d.id === this.sel && (this.tool === 'place'));
      b.classList.toggle('no', !this.canPlace(d.id));
      const sv = this.salvaged(d.id);
      b.querySelector('.yown').textContent = (counts[d.id] ? '×' + counts[d.id] : '') + (sv ? `${counts[d.id] ? ' · ' : ''}${sv} salvaged` : '');
    });
    this.$.cats.querySelectorAll('[data-cat]').forEach(b => b.setAttribute('aria-selected', b.dataset.cat === this.cat && !this.search));
    const d = getPart(this.sel);
    if (d) {
      const lock = this.lockReason(d);
      this.$.desc.innerHTML = `<b>${esc(d.name)}</b> · ${esc(d.desc || '')} <span class="ydim">${lock ? esc(lock) : 'Costs ' + esc(costText(d.cost || {}))}. ${d.mass} t, ${d.hp} hp.</span>`;
    }
    this.$.paints.querySelectorAll('.ypaint').forEach(b => b.classList.toggle('sel', +b.dataset.p === this.paint));
  }
  onClick(e) {
    const b = e.target.closest('button'); if (!b || !this.active) return;
    if (b.dataset.part) {
      const d = getPart(b.dataset.part), lock = this.lockReason(d);
      if (lock) { this.say(`${d.name}: ${lock}`, 'warn'); return; }
      this.sel = d.id; this.cancelPaste(); if (this.tool !== 'place') this.setTool('place'); else this.refresh(); this.updateHover(); return;
    }
    if (b.dataset.cat) { this.cat = b.dataset.cat; this.search = ''; this.$.search.value = ''; this.renderPalette(); return; }
    if (b.dataset.p) { this.paint = +b.dataset.p; if (this.tool === 'erase' || this.tool === 'select') this.setTool('paint'); this.refresh(); return; }
    if (b.dataset.tool) { this.cancelPaste(); this.setTool(b.dataset.tool); return; }
    if (b.dataset.book) { this.bookAction(b.dataset.book, b.dataset.id); return; }
    switch (b.dataset.a) {
      case 'mirror': this.mirror = !this.mirror; this.refresh(); this.updateHover(); break;
      case 'undo': this.undo(); break;
      case 'redo': this.redo(); break;
      case 'yaw': case 'pitch': case 'roll': this.rotate(b.dataset.a); break;
      case 'stats': this.el.classList.toggle('showstats'); b.setAttribute('aria-pressed', this.el.classList.contains('showstats')); break;
      case 'launch': this.askLaunch(); break;
      case 'cancel': this.askCancel(); break;
      case 'book': this.openBook(); break;
      case 'sel-copy': this.copySel(); break;
      case 'sel-delete': this.deleteSel(); break;
      case 'sel-paint': this.paintSel(); break;
      case 'sel-clear': this.setSelection(new Set()); break;
      case 'paste': this.startPaste(); break;
      case 'modal-back': this.closeModal(); break;
      case 'modal-launch': this.launch(); break;
      case 'modal-discard': this.cancel(); break;
    }
  }
  setTool(t) { this.tool = t; this.el.dataset.tool = t; if (t !== 'select') this.setSelection(new Set(), true); this.refresh(); this.updateHover(); }
  onKey(e) {
    if (!this.active) return;
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName);
    const mod = e.ctrlKey || e.metaKey;
    if (e.code === 'Escape') {
      e.preventDefault();
      if (typing) { document.activeElement.blur(); return; }
      if (!this.$.modal.hidden) this.closeModal();
      else if (this.pasting) this.cancelPaste();
      else if (this.selection.size) this.setSelection(new Set());
      else this.askCancel();
      return;
    }
    if (typing || !this.$.modal.hidden) return;
    if (mod && e.code === 'KeyZ') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if (mod && e.code === 'KeyY') { e.preventDefault(); this.redo(); return; }
    if (mod && e.code === 'KeyC') { e.preventDefault(); this.copySel(); return; }
    if (mod && e.code === 'KeyV') { e.preventDefault(); this.startPaste(); return; }
    if (mod) return;
    switch (e.code) {
      case 'KeyR': this.rotate('yaw', e.shiftKey); break;
      case 'KeyT': this.rotate('pitch', e.shiftKey); break;
      case 'KeyG': this.rotate('roll', e.shiftKey); break;
      case 'KeyB': this.cancelPaste(); this.setTool('place'); break;
      case 'KeyE': this.cancelPaste(); this.setTool('erase'); break;
      case 'KeyP': this.cancelPaste(); this.setTool('paint'); break;
      case 'KeyS': this.cancelPaste(); this.setTool('select'); break;
      case 'KeyM': this.mirror = !this.mirror; this.refresh(); this.updateHover(); break;
      case 'KeyF': this.frameShip(); break;
      case 'Delete': case 'Backspace': if (this.selection.size) { e.preventDefault(); this.deleteSel(); } break;
    }
  }
  rotate(axis, back) {
    if (this.pasting && this.clip) { this.clip = rotateGroup(this.clip, axis, back ? 3 : 1); this.ghostKey = ['', '']; this.updateHover(); return; }
    for (let i = 0; i < (back ? 3 : 1); i++) this.rot = turn(this.rot, axis);
    this.o.sfx?.blip?.(520, 0.04, 'triangle', 0.04);
    this.updateHover();
  }

  // ---------- open / close ----------
  // { design | blueprint, cargo, up, salvage: {partId: count}, stationName, stationId }
  // Salvaged parts ride in the working cargo under '#partId' keys: fitting one uses it instead of materials,
  // and unbolting a weapon puts it back there, so undo, cancel and launch all balance.
  open({ design, blueprint, cargo, up, salvage, stationName, stationId }) {
    this.ensureEnv();
    const d = (design && sanitizeDesign(design)) || toDesign(blueprint) || starterDesign();
    this.design0 = d.map(p => ({ ...p, c: [...p.c] }));
    this.enc0 = JSON.stringify(encodeDesign(this.design0));
    this.cargo = { ...cargo };
    for (const [id, n] of Object.entries(salvage || {})) if (getPart(id) && n > 0) this.cargo['#' + id] = n | 0;
    this.cargo0 = { ...this.cargo };
    this.up = { ...up };
    this.yardTier = unlocks.yardTier(stationId) || 4;
    this.base = statsFor(finalStats(computeStats(this.design0), this.up));
    this.hist = []; this.redoStack = [];
    this.selection = new Set(); this.clip = null; this.pasting = false;
    this.hover = null; this.removeHover = false; this.hideGhosts();
    this.$.station.textContent = stationName ? ` · ${stationName}${this.yardTier < 4 ? ` · tier ${this.yardTier} yard` : ''}` : '';
    this.active = true; this.el.hidden = false;
    document.body.classList.add('yard-open');
    this.el.classList.remove('showstats');
    this.setDesign(this.design0);
    this.renderPalette();
    this.ensureSheet();
    this.frameShip(true);
  }
  close() {
    this.active = false; this.el.hidden = true; this.closeModal();
    document.body.classList.remove('yard-open');
    for (const ch of this.chunks.values()) ch.mesh?.dispose();
    this.chunks.clear(); this.parts.clear(); this.occ.clear();
  }
  design() { return [...this.parts.values()]; }
  get dirty() { return JSON.stringify(encodeDesign(this.design())) !== this.enc0; }
  askCancel() {
    if (!this.dirty) { this.cancel(); return; }
    this.modal(`<h2>Discard changes?</h2><p>Your design goes back to how it was and every material you spent returns to the hold.</p>
      <div class="row"><button data-a="modal-back">Keep building</button><button class="primary danger" data-a="modal-discard">Discard</button></div>`);
  }
  cancel() { this.close(); this.o.onCancel?.(); }
  askLaunch() {
    this.analyze(true);
    const v = this.check;
    if (!v.ok) { this.say(v.errors[0], 'warn'); this.el.classList.add('showstats'); return; }
    const spent = [], back = [];
    for (const k of this.matKeys()) { const d = (this.cargo[k] || 0) - (this.cargo0[k] || 0); if (d < 0) spent.push(`${-d} ${matName(k)}`); if (d > 0) back.push(`${d} ${matName(k)}`); }
    for (const k of Object.keys({ ...this.cargo, ...this.cargo0 })) {
      if (k[0] !== '#') continue;
      const d = (this.cargo[k] || 0) - (this.cargo0[k] || 0), nm = getPart(k.slice(1))?.name || k.slice(1);
      if (d < 0) spent.push(`${-d} salvaged ${nm}`); if (d > 0) back.push(`${d} ${nm} kept as a spare part`);
    }
    const s = this.stats;
    const changes = STAT_ROWS.filter(([k]) => Math.abs(s[k] - this.base[k]) > 1e-6)
      .map(([k, l, , good]) => `<li><span>${l}</span><b class="${!good ? 'neutral' : (s[k] > this.base[k]) ? 'good' : 'bad'}">${fmtDelta(k, s[k] - this.base[k])}</b></li>`).join('');
    this.modal(`<h2>Launch this ship?</h2>
      <p>${spent.length ? `Spends <b>${esc(spent.join(', '))}</b>.` : 'Costs nothing.'}${back.length ? ` Refunds <b>${esc(back.join(', '))}</b>.` : ''}</p>
      ${changes ? `<ul class="ychg">${changes}</ul>` : '<p class="small">Stats are unchanged.</p>'}
      ${v.warnings.map(w => `<p class="ywarn">${esc(w)}</p>`).join('')}
      <div class="row"><button data-a="modal-back">Keep building</button><button class="primary" data-a="modal-launch">Launch</button></div>`);
  }
  launch() {
    this.analyze(true);
    if (!this.check.ok) return;
    const design = this.design().map(p => ({ ...p, c: [...p.c] }));
    const cargo = {}, salvage = {};
    for (const [k, n] of Object.entries(this.cargo)) { if (k[0] === '#') { if (n > 0) salvage[k.slice(1)] = n; } else cargo[k] = n; }
    const out = { design, blueprint: encodeDesign(design), cargo, salvage };
    this.close();
    this.o.onLaunch?.(out);
  }
  modal(html, cls = '') { const c = this.$.modal.firstElementChild; c.className = 'ycard ' + cls; c.innerHTML = html; this.$.modal.hidden = false; this.hideGhosts(); this.$.modal.querySelector('.primary')?.focus(); }
  closeModal() { this.$.modal.hidden = true; }
  say(text, kind = '') {
    const m = this.$.msg;
    m.textContent = text; m.className = 'ymsg ' + kind; m.hidden = false;
    clearTimeout(this._mt); this._mt = setTimeout(() => { m.hidden = true; }, 2800);
    if (kind === 'warn') this.o.sfx?.blip?.(160, 0.15, 'square', 0.06);
  }

  // ---------- design storage and meshes ----------
  setDesign(list) {
    for (const ch of this.chunks.values()) ch.mesh?.dispose();
    this.chunks.clear(); this.parts.clear(); this.occ.clear();
    for (const p of list) this.addPart(p);
    this.flushMeshes(); this.analyze(true); this.refresh();
  }
  cellsOf(p) { const d = getPart(p.id); return d ? footprint(p.c, rotSize(d.size, p.r)) : []; }
  addPart(p) {
    const k = pk(p);
    this.parts.set(k, { id: p.id, c: [...p.c], r: p.r, p: p.p | 0 });
    for (const c of this.cellsOf(p)) this.occ.set(key(...c), k);
    this.touch(p);
  }
  removePart(p) {
    const k = pk(p), cur = this.parts.get(k);
    if (!cur) return;
    for (const c of this.cellsOf(cur)) if (this.occ.get(key(...c)) === k) this.occ.delete(key(...c));
    this.parts.delete(k); this.selection.delete(k);
    this.touch(cur);
  }
  touch(p) {
    const ck = chunkKey(p.c);
    let ch = this.chunks.get(ck); if (!ch) this.chunks.set(ck, ch = { keys: new Set(), mesh: null, dirty: true });
    const k = pk(p);
    if (this.parts.has(k)) ch.keys.add(k); else ch.keys.delete(k);
    ch.dirty = true;
  }
  flushMeshes() {
    for (const [ck, ch] of this.chunks) {
      if (!ch.dirty) continue;
      ch.dirty = false;
      ch.mesh?.dispose(); ch.mesh = null;
      if (!ch.keys.size) { this.chunks.delete(ck); continue; }
      ch.mesh = partsMesh([...ch.keys].map(k => this.parts.get(k)));
      this.view.add(ch.mesh.group);
    }
  }
  // Stats and checks. Big designs re-check a moment after the last edit so editing stays instant.
  analyze(now) {
    clearTimeout(this._at);
    if (!now && this.parts.size > 900) { this._at = setTimeout(() => { this.analyze(true); this.refresh(); }, 160); return; }
    const d = this.design();
    this.lastDesign = d;
    this.check = validateDesign(d);
    this.stats = statsFor(finalStats(computeStats(this.check.L), this.up));
    this.overlay(this.badMesh, [...this.check.bad].map(i => d[i]));
    this.overlay(this.warnMesh, [...this.check.warn].map(i => d[i]));
    this.updateBounds();
  }
  overlay(mesh, list) {
    const m = new THREE.Matrix4(), pos = new THREE.Vector3(), sc = new THREE.Vector3(), q = new THREE.Quaternion();
    let i = 0;
    for (const p of list) {
      if (!p || i >= MAX_PARTS) continue;
      const rs = rotSize(getPart(p.id).size, p.r);
      pos.set((p.c[0] + (rs[0] - 1) / 2) * C, (p.c[1] + (rs[1] - 1) / 2) * C, (p.c[2] + (rs[2] - 1) / 2) * C);
      sc.set(rs[0] * C + 0.12, rs[1] * C + 0.12, rs[2] * C + 0.12);
      mesh.setMatrixAt(i++, m.compose(pos, q, sc));
    }
    mesh.count = i; mesh.instanceMatrix.needsUpdate = true;
  }
  updateBounds() {
    const bb = new THREE.Box3(), v = new THREE.Vector3();
    for (const p of this.parts.values()) {
      const rs = rotSize(getPart(p.id).size, p.r);
      bb.expandByPoint(v.set((p.c[0] - 0.5) * C, (p.c[1] - 0.5) * C, (p.c[2] - 0.5) * C));
      bb.expandByPoint(v.set((p.c[0] + rs[0] - 0.5) * C, (p.c[1] + rs[1] - 0.5) * C, (p.c[2] + rs[2] - 0.5) * C));
    }
    if (bb.isEmpty()) bb.set(v.set(-C, -C, -C), new THREE.Vector3(C, C, C));
    this.bb = bb;
    bb.getCenter(this.orbit.goal);
    this.size = bb.getSize(v).length() / 2 + C;
    // floor grid and mirror plane sized to the ship plus a margin
    const m = 4, x0 = Math.floor(bb.min.x / C) - m, x1 = Math.ceil(bb.max.x / C) + m, z0 = Math.floor(bb.min.z / C) - m, z1 = Math.ceil(bb.max.z / C) + m;
    const y = bb.min.y - C * 1.2, pts = [];
    for (let x = x0; x <= x1; x++) pts.push((x - 0.5) * C, y, (z0 - 0.5) * C, (x - 0.5) * C, y, (z1 - 0.5) * C);
    for (let z = z0; z <= z1; z++) pts.push((x0 - 0.5) * C, y, (z - 0.5) * C, (x1 - 0.5) * C, y, (z - 0.5) * C);
    this.floor.geometry.dispose();
    this.floor.geometry = new THREE.BufferGeometry(); this.floor.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.arrow.position.set(0, y + 0.02, (z0 - 1.5) * C);
    this.mirrorPlane.scale.set(1, bb.max.y - y + 2 * C, (z1 - z0) * C);
    this.mirrorPlane.position.set(0, (bb.max.y + y) / 2 + C / 2, ((z0 + z1) / 2 - 0.5) * C);
  }
  frameShip(instant) {
    this.updateBounds();
    const o = this.orbit;
    if (instant) o.target.copy(o.goal);
    o.dist = THREE.MathUtils.clamp(this.size * 2.6 + 10, 14, this.maxDist());
  }
  maxDist() { return Math.max(90, (this.size || 10) * 7 + 40); }
  refresh() {
    if (!this.check) return;
    const $ = this.$, s = this.stats;
    this.refreshPalette();
    this.el.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === this.tool && !this.pasting));
    this.el.querySelector('[data-a=mirror]').setAttribute('aria-pressed', this.mirror);
    this.el.querySelector('[data-a=undo]').disabled = !this.hist.length;
    this.el.querySelector('[data-a=redo]').disabled = !this.redoStack.length;
    this.el.querySelector('[data-a=launch]').setAttribute('aria-disabled', !this.check.ok);
    this.el.dataset.tool = this.pasting ? 'paste' : this.tool;
    this.mirrorPlane.visible = this.mirror;
    $.count.textContent = `${this.parts.size} / ${MAX_PARTS}`;
    for (const [k, , fmt, good] of STAT_ROWS) {
      const row = $.stats.querySelector(`[data-k="${k}"]`), v = s[k], dv = v - this.base[k];
      row.querySelector('b').textContent = fmt(v);
      if (k === 'power') row.querySelector('b').className = v < 0 ? 'bad' : '';
      const em = row.querySelector('em');
      em.textContent = Math.abs(dv) > 1e-6 ? fmtDelta(k, dv) : '';
      em.className = Math.abs(dv) < 1e-6 ? '' : !good ? 'neutral' : dv > 0 ? 'good' : 'bad';
    }
    const used = this.matKeys().reduce((a, k) => a + (this.cargo[k] || 0), 0);
    const warns = [...this.check.warnings];
    if (s.powerGen < s.powerUse) warns.push(`Power use ${s.powerUse} is above generation ${s.powerGen}: systems will run weak.`);
    if (used > s.cargo) warns.push(`You carry ${used} units but this hold fits ${s.cargo}: mining pauses until you sell.`);
    $.issues.innerHTML = this.check.errors.map(e => `<li class="err">${esc(e)}</li>`).join('') + warns.map(w => `<li class="warn">${esc(w)}</li>`).join('')
      + (this.check.ok ? '<li class="ok">Ready to launch.</li>' : '');
    $.status.className = 'ystatus ' + (!this.check.ok ? 'err' : warns.length ? 'warn' : 'ok');
    $.status.textContent = this.check.ok ? (warns[0] || 'Ready to launch') : this.check.errors[0];
    const keys = this.matKeys().filter(k => (this.cargo[k] || 0) || (this.cargo0[k] || 0));
    let spend = 0, back = 0;
    $.cargo.innerHTML = keys.map(k => {
      const dv = (this.cargo[k] || 0) - (this.cargo0[k] || 0);
      if (dv < 0) spend -= dv; else back += dv;
      return `<li><i style="background:${matColor(k)}"></i>${matName(k)}<b>${this.cargo[k] || 0}</b><em class="${dv < 0 ? 'bad' : dv > 0 ? 'good' : ''}">${dv ? (dv > 0 ? '+' : '−') + Math.abs(dv) : ''}</em></li>`;
    }).join('') || '<li class="ydim">Empty hold. Mine or buy materials to build.</li>';
    $.delta.textContent = spend || back ? `${spend ? 'spend ' + spend : ''}${spend && back ? ' · ' : ''}${back ? 'refund ' + back : ''}` : '';
    $.selBar.hidden = !this.selection.size;
    $.selN.textContent = `${this.selection.size} selected`;
    $.paste.hidden = !this.clip || this.pasting;
  }
  matKeys() { return [...new Set([...Object.keys(MATERIALS), ...Object.keys(this.cargo), ...Object.keys(this.cargo0)])].filter(k => k[0] !== '#'); }
  affords(cost, mult = 1) { return Object.entries(cost).every(([k, n]) => (this.cargo[k] || 0) >= n * mult); }
  salvaged(id) { return this.cargo['#' + id] || 0; }
  // n copies of a part: salvaged ones first, materials for the rest
  canPlace(id, n = 1) { return this.affords(getPart(id)?.cost || {}, Math.max(0, n - this.salvaged(id))); }

  // ---------- editing ----------
  // Material change for a list of {before, after} part edits applied forwards or backwards.
  delta(changes, fwd) {
    const d = {};
    for (const c of changes) {
      const from = fwd ? c.before : c.after, to = fwd ? c.after : c.before;
      if (from && to && from.id === to.id) continue; // repaint or rotate in place: free
      if (from) {
        const def = getPart(from.id), sk = '#' + from.id;
        if (def?.category === 'weapon' || (this.cargo0[sk] || 0) > 0) d[sk] = (d[sk] || 0) + 1; // the part itself goes back on the rack
        else for (const [k, n] of Object.entries(def?.cost || {})) d[k] = (d[k] || 0) + n;
      }
      if (to) {
        const sk = '#' + to.id;
        if ((this.cargo[sk] || 0) + (d[sk] || 0) > 0) d[sk] = (d[sk] || 0) - 1;
        else for (const [k, n] of Object.entries(getPart(to.id)?.cost || {})) d[k] = (d[k] || 0) - n;
      }
    }
    return d;
  }
  shortfall(d) { return Object.keys(d).filter(k => (this.cargo[k] || 0) + d[k] < 0).map(k => `${-((this.cargo[k] || 0) + d[k])} ${k[0] === '#' ? getPart(k.slice(1))?.name || k : matName(k)}`).join(', '); }
  apply(changes, fwd) {
    const d = this.delta(changes, fwd);
    if (Object.keys(d).some(k => (this.cargo[k] || 0) + d[k] < 0)) return d;
    const size = this.parts.size + changes.reduce((a, c) => a + ((fwd ? c.after : c.before) ? 1 : 0) - ((fwd ? c.before : c.after) ? 1 : 0), 0);
    if (size > MAX_PARTS) return 'size';
    for (const k of Object.keys(d)) this.cargo[k] = (this.cargo[k] || 0) + d[k];
    for (const c of changes) { const b = fwd ? c.before : c.after; if (b) this.removePart(b); }
    for (const c of changes) { const a = fwd ? c.after : c.before; if (a) this.addPart(a); }
    return null;
  }
  commit(changes, sound) {
    if (!changes.length) return false;
    const err = this.apply(changes, true);
    if (err === 'size') { this.say(`Part limit reached (${MAX_PARTS})`, 'warn'); return false; }
    if (err) { this.say(`Need ${this.shortfall(err)} more`, 'warn'); return false; }
    this.hist.push(changes); if (this.hist.length > 300) this.hist.shift();
    this.redoStack.length = 0;
    if (sound) this.o.sfx?.blip?.(sound, 0.07, 'square', 0.06);
    this.afterEdit();
    return true;
  }
  afterEdit() { this.flushMeshes(); this.analyze(); this.setSelection(new Set([...this.selection].filter(k => this.parts.has(k))), true); this.refresh(); this.ghostKey = ['', '']; this.updateHover(); }
  undo() {
    const h = this.hist.at(-1); if (!h) return;
    const err = this.apply(h, false);
    if (err) { this.say(err === 'size' ? 'Part limit reached' : `Can't undo: need ${this.shortfall(err)} more`, 'warn'); return; }
    this.redoStack.push(this.hist.pop()); this.afterEdit(); this.o.sfx?.blip?.(330, 0.06, 'triangle', 0.05);
  }
  redo() {
    const h = this.redoStack.at(-1); if (!h) return;
    const err = this.apply(h, true);
    if (err) { this.say(err === 'size' ? 'Part limit reached' : `Can't redo: need ${this.shortfall(err)} more`, 'warn'); return; }
    this.hist.push(this.redoStack.pop()); this.afterEdit(); this.o.sfx?.blip?.(440, 0.06, 'triangle', 0.05);
  }
  partAt(cell) { const k = this.occ.get(key(...cell)); return k ? this.parts.get(k) : null; }
  // The part and, with mirror on, its mirror image (when that differs).
  withMirror(p) {
    const out = [p];
    if (!this.mirror) return out;
    const m = mirrorPart(p);
    if (m && !sameP(m, p)) out.push({ ...m, p: p.p });
    return out;
  }
  // Placement for the selected part against a hovered face.
  placement(tg) {
    const def = getPart(this.sel);
    if (!def || !tg) return null;
    const rs = rotSize(def.size, this.rot), n = tg.normal, pc = tg.cell.map((v, i) => v + n[i]);
    const c = [0, 1, 2].map(a => n[a] > 0 ? pc[a] : n[a] < 0 ? pc[a] - (rs[a] - 1) : pc[a] - Math.floor((rs[a] - 1) / 2));
    return { id: def.id, c, r: this.rot, p: this.paint };
  }
  // Why a placement is not allowed, or ''.
  placeProblem(p, others = []) {
    const def = getPart(p.id);
    const lock = this.lockReason(def); if (lock) return lock;
    const cells = this.cellsOf(p);
    if (cells.some(c => !inGrid(...c))) return 'Outside the build volume';
    const own = new Set(cells.map(c => key(...c)));
    if (cells.some(c => this.occ.has(key(...c)))) return 'Space is taken';
    for (const o of others) if (this.cellsOf(o).some(c => own.has(key(...c)))) return 'Mirror copy overlaps';
    if (def.unique && [...this.parts.values()].some(x => x.id === def.id)) return `Only one ${def.name} per ship`;
    if (def.category === 'cockpit' && def.command !== false && [...this.parts.values()].some(x => { const d = getPart(x.id); return d.category === 'cockpit' && d.command !== false; }))
      return 'A ship has one command cockpit: erase the old one first';
    if (!this.attaches(p, others)) return 'No attachable face touches here';
    return '';
  }
  attaches(p, others) {
    const def = getPart(p.id), rs = rotSize(def.size, p.r);
    const extra = new Map();
    for (const o of others) for (const c of this.cellsOf(o)) extra.set(key(...c), o);
    for (const [k, f] of attachFaces(def, p.c, p.r, rs)) {
      const d = FACE_DIRS[f], x = (k & 127) - 64 + d[0], y = ((k >> 7) & 127) - 64 + d[1], z = ((k >> 14) & 127) - 64 + d[2];
      const nk = key(x, y, z), q = this.partAt([x, y, z]) || extra.get(nk);
      if (!q) continue;
      const qd = getPart(q.id);
      if (attachFaces(qd, q.c, q.r, rotSize(qd.size, q.r)).some(([kk, ff]) => kk === nk && ff === (f ^ 1))) return true;
    }
    return false;
  }
  doPlace(tg) {
    const p = this.placement(tg); if (!p) return;
    const list = this.withMirror(p);
    const ok = [];
    let why = '';
    for (const q of list) { const w = this.placeProblem(q, ok); if (w) { why ||= w; continue; } ok.push(q); }
    if (!ok.length) { this.say(why, 'warn'); return; }
    this.commit(ok.map(q => ({ before: null, after: q })), 420);
  }
  doErase(cell) {
    const p = this.partAt(cell); if (!p) return;
    const list = [p];
    if (this.mirror) { const m = mirrorPart(p); const q = m && this.findPart(m); if (q && !sameP(q, p)) list.push(q); }
    if (this.parts.size - list.length < 1) { this.say('Keep at least the cockpit', 'warn'); return; }
    const cmd = list.find(q => getPart(q.id).category === 'cockpit' && getPart(q.id).command !== false);
    if (cmd && this.parts.size > list.length) this.say('Cockpit erased: add a new one before launching', 'warn');
    this.commit(list.map(q => ({ before: { ...q }, after: null })), 260);
  }
  findPart(p) { const q = this.parts.get(pk(p)); return q && q.r === p.r ? q : null; }
  doPaint(cell) {
    const p = this.partAt(cell); if (!p) return;
    const list = [p];
    if (this.mirror) { const m = mirrorPart(p); const q = m && this.findPart(m); if (q && !sameP(q, p)) list.push(q); }
    const changes = list.filter(q => getPart(q.id).paintable && q.p !== this.paint).map(q => ({ before: { ...q }, after: { ...q, p: this.paint } }));
    if (!changes.length && !getPart(p.id).paintable) { this.say(`${getPart(p.id).name} can't be painted`); return; }
    this.commit(changes, 600);
  }

  // ---------- selection, copy and paste ----------
  setSelection(set, quiet) {
    this.selection = set;
    this.overlay(this.selMesh, [...set].map(k => this.parts.get(k)).filter(Boolean));
    if (!quiet) this.refresh();
  }
  copySel() {
    const list = [...this.selection].map(k => this.parts.get(k)).filter(Boolean);
    if (!list.length) { this.say('Select parts first (Select tool, drag a box)'); return; }
    this.clip = list.map(p => ({ ...p, c: [...p.c] }));
    this.say(`Copied ${list.length} part${list.length > 1 ? 's' : ''}. Paste to place them.`);
    this.refresh();
  }
  deleteSel() {
    const list = [...this.selection].map(k => this.parts.get(k)).filter(Boolean);
    if (!list.length) return;
    if (this.parts.size - list.length < 1) { this.say('Keep at least the cockpit', 'warn'); return; }
    this.commit(list.map(p => ({ before: { ...p }, after: null })), 260);
    this.setSelection(new Set());
  }
  paintSel() {
    const changes = [...this.selection].map(k => this.parts.get(k)).filter(p => p && getPart(p.id).paintable && p.p !== this.paint)
      .map(p => ({ before: { ...p }, after: { ...p, p: this.paint } }));
    this.commit(changes, 600);
  }
  startPaste() {
    if (!this.clip) { this.say('Copy a selection first'); return; }
    this.pasting = true; this.ghostKey = ['', '']; this.refresh(); this.updateHover();
    this.say('Paste: click a face to place · R T G rotate · Esc cancels');
  }
  cancelPaste() { if (!this.pasting) return; this.pasting = false; this.hideGhosts(); this.refresh(); }
  // Clipboard placed against a hovered face: the group's box touches the face like a single part.
  pastePlacement(tg) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const p of this.clip) for (const c of this.cellsOf(p)) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], c[a]); hi[a] = Math.max(hi[a], c[a]); }
    const rs = [0, 1, 2].map(a => hi[a] - lo[a] + 1), n = tg.normal, pc = tg.cell.map((v, i) => v + n[i]);
    const anchor = [0, 1, 2].map(a => n[a] > 0 ? pc[a] : n[a] < 0 ? pc[a] - (rs[a] - 1) : pc[a] - Math.floor((rs[a] - 1) / 2));
    return this.clip.map(p => ({ ...p, c: p.c.map((v, a) => v - lo[a] + anchor[a]) }));
  }
  doPaste(tg) {
    const list = this.pastePlacement(tg);
    const placed = [];
    for (const p of list) { if (this.placeProblem(p, placed) && this.placeProblem(p, placed) !== 'No attachable face touches here') { this.say('Paste blocked: ' + this.placeProblem(p, placed), 'warn'); return; } placed.push(p); }
    if (!placed.some(p => this.attaches(p, []))) { this.say('The pasted parts must touch the ship', 'warn'); return; }
    if (this.commit(placed.map(p => ({ before: null, after: p })), 420)) this.say(`Pasted ${placed.length} parts`);
  }

  // ---------- picking ----------
  // Walks the grid along the ray (Amanatides & Woo) and returns the first filled cell and the face it entered by.
  pick(ray) {
    const o = ray.origin.clone().divideScalar(C), d = ray.direction;
    let t0 = 0, t1 = Infinity, axis0 = -1;
    for (let a = 0; a < 3; a++) {
      const lo = GRID.min[a] - 0.5, hi = GRID.max[a] + 0.5, oa = o.getComponent(a), da = d.getComponent(a);
      if (Math.abs(da) < 1e-9) { if (oa < lo || oa > hi) return null; continue; }
      let ta = (lo - oa) / da, tb = (hi - oa) / da;
      if (ta > tb) [ta, tb] = [tb, ta];
      if (ta > t0) { t0 = ta; axis0 = a; }
      t1 = Math.min(t1, tb);
    }
    if (t0 > t1) return null;
    const p = o.clone().addScaledVector(d, t0 + 1e-6);
    const cell = [0, 1, 2].map(a => THREE.MathUtils.clamp(Math.round(p.getComponent(a)), GRID.min[a], GRID.max[a]));
    const step = [0, 1, 2].map(a => Math.sign(d.getComponent(a)));
    const tMax = [0, 1, 2].map(a => step[a] ? (cell[a] + 0.5 * step[a] - o.getComponent(a)) / d.getComponent(a) : Infinity);
    const tDelta = [0, 1, 2].map(a => step[a] ? Math.abs(1 / d.getComponent(a)) : Infinity);
    let normal = [0, 0, 0];
    if (axis0 >= 0) normal[axis0] = -step[axis0];
    for (let i = 0; i < 600; i++) {
      if (!inGrid(...cell)) return null;
      if (this.occ.has(key(...cell))) return { cell: [...cell], normal, inside: axis0 < 0 && i === 0 };
      const a = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : (tMax[1] < tMax[2] ? 1 : 2);
      cell[a] += step[a]; tMax[a] += tDelta[a];
      normal = [0, 0, 0]; normal[a] = -step[a];
    }
    return null;
  }
  ray(cx, cy) {
    const r = this.el.getBoundingClientRect(), rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), this.camera);
    return rc.ray;
  }
  target(cx, cy) { const h = this.pick(this.ray(cx, cy)); return h && !h.inside ? h : null; }
  hideGhosts() { this.ghosts.forEach(g => { g.visible = false; }); this.hoverBox.visible = false; }
  setGhost(i, list, color) {
    const g = this.ghosts[i], k = list.map(p => p.id + p.r + ':' + p.c.join(',')).join('|');
    if (this.ghostKey[i] !== k) {
      g.geometry.dispose();
      const lo = list[0].c;
      g.geometry = ghostGeometry(list.map(p => ({ ...p, c: p.c.map((v, a) => v - lo[a]) })));
      g.position.set(lo[0] * C, lo[1] * C, lo[2] * C);
      this.ghostKey[i] = k;
    }
    g.material.color.set(color); g.material.emissive.set(color).multiplyScalar(0.35);
    g.visible = true;
  }
  showGhosts(tg) {
    this.hideGhosts();
    if (!tg || !this.$.modal.hidden) return;
    if (this.pasting) {
      const list = this.pastePlacement(tg);
      const placed = []; let bad = false;
      for (const p of list) { const w = this.placeProblem(p, placed); if (w && w !== 'No attachable face touches here') bad = true; placed.push(p); }
      this.setGhost(0, list, bad ? '#ff4a5a' : '#5fff9f');
      return;
    }
    if (this.tool === 'place' && !this.removeHover) {
      const p = this.placement(tg); if (!p) return;
      const list = this.withMirror(p), ok = [];
      list.forEach((q, i) => {
        const w = this.placeProblem(q, ok); if (!w) ok.push(q);
        const afford = this.canPlace(q.id, ok.length || 1);
        this.setGhost(i, [q], w || !afford ? '#ff4a5a' : getPart(q.id).paintable ? PAINTS[this.paint].body : '#5fd8ff');
      });
      return;
    }
    const p = this.partAt(tg.cell); if (!p) return;
    const rs = rotSize(getPart(p.id).size, p.r);
    this.hoverBox.position.set((p.c[0] + (rs[0] - 1) / 2) * C, (p.c[1] + (rs[1] - 1) / 2) * C, (p.c[2] + (rs[2] - 1) / 2) * C);
    this.hoverBox.scale.set(rs[0] * C + 0.1, rs[1] * C + 0.1, rs[2] * C + 0.1);
    this.hoverBox.material.color.set(this.tool === 'paint' && !this.removeHover ? PAINTS[this.paint].glow : this.tool === 'select' ? '#5fd8ff' : '#ff4a5a');
    this.hoverBox.visible = true;
  }
  updateHover() { this.showGhosts(this.hover ? this.target(this.hover.x, this.hover.y) : null); }
  act(cx, cy, erase, shift) {
    const tg = this.target(cx, cy);
    if (this.pasting) { if (tg) this.doPaste(tg); return; }
    if (this.tool === 'select') {
      const p = tg && this.partAt(tg.cell);
      const s = new Set(shift ? this.selection : []);
      if (p) { const k = pk(p); if (s.has(k) && shift) s.delete(k); else s.add(k); }
      this.setSelection(s); return;
    }
    if (!tg) return;
    if (erase || this.tool === 'erase') this.doErase(tg.cell);
    else if (this.tool === 'paint') this.doPaint(tg.cell);
    else this.doPlace(tg);
  }
  boxSelect(x0, y0, x1, y1, add) {
    const r = this.el.getBoundingClientRect(), v = new THREE.Vector3();
    const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)], [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
    const s = new Set(add ? this.selection : []);
    for (const [k, p] of this.parts) {
      const rs = rotSize(getPart(p.id).size, p.r);
      v.set((p.c[0] + (rs[0] - 1) / 2) * C, (p.c[1] + (rs[1] - 1) / 2) * C, (p.c[2] + (rs[2] - 1) / 2) * C).project(this.camera);
      if (v.z > 1) continue;
      const sx = r.left + (v.x * 0.5 + 0.5) * r.width, sy = r.top + (-v.y * 0.5 + 0.5) * r.height;
      if (sx >= ax && sx <= bx && sy >= ay && sy <= by) s.add(k);
    }
    this.setSelection(s);
    if (s.size) this.say(`${s.size} selected · Copy, Paint or Delete`);
  }

  // ---------- pointer input: drag orbits, tap acts, pinch or wheel zooms, select tool drags a box ----------
  bindPointer() {
    const v = this.$.view, pts = new Map();
    let tap = null, pinch = 0, mid = null;
    v.addEventListener('contextmenu', e => e.preventDefault());
    v.addEventListener('pointerdown', e => {
      if (!this.active) return;
      v.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) {
        const touch = e.pointerType !== 'mouse';
        tap = { x: e.clientX, y: e.clientY, button: e.button, moved: false, touch, shift: e.shiftKey,
          box: this.tool === 'select' && !this.pasting && e.button === 0 };
        this.removeHover = e.button === 2;
        if (touch) { this.hover = { x: e.clientX, y: e.clientY }; this.updateHover(); }
      } else {
        tap = null; this.hideGhosts(); this.$.rect.hidden = true;
        const [a, b] = [...pts.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      }
    });
    v.addEventListener('pointermove', e => {
      if (!this.active) return;
      const p = pts.get(e.pointerId);
      if (!p) { if (e.pointerType === 'mouse') { this.hover = { x: e.clientX, y: e.clientY }; this.removeHover = false; this.updateHover(); } return; }
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (pts.size >= 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y), m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (pinch > 0 && d > 0) this.zoom(pinch / d);
        if (mid) this.orbitBy(m.x - mid.x, m.y - mid.y);
        pinch = d; mid = m; return;
      }
      if (tap && !tap.moved && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > (tap.touch ? 10 : 5)) { tap.moved = true; this.hideGhosts(); }
      if (!tap?.moved) return;
      if (tap.box) {
        const r = this.$.rect;
        r.hidden = false;
        r.style.left = Math.min(tap.x, e.clientX) + 'px'; r.style.top = Math.min(tap.y, e.clientY) + 'px';
        r.style.width = Math.abs(e.clientX - tap.x) + 'px'; r.style.height = Math.abs(e.clientY - tap.y) + 'px';
      } else this.orbitBy(dx, dy);
    });
    const end = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size < 2) { pinch = 0; mid = null; }
      if (e.type === 'pointerup' && tap && pts.size === 0 && this.active && this.$.modal.hidden) {
        if (tap.box && tap.moved) { this.$.rect.hidden = true; this.boxSelect(tap.x, tap.y, e.clientX, e.clientY, tap.shift); }
        else if (!tap.moved) this.act(e.clientX, e.clientY, tap.button === 2, tap.shift);
      }
      if (pts.size === 0) {
        this.$.rect.hidden = true;
        if (tap?.touch) { this.hover = null; this.hideGhosts(); }
        tap = null; this.removeHover = false;
        if (e.pointerType === 'mouse') { this.hover = { x: e.clientX, y: e.clientY }; this.updateHover(); }
      }
    };
    v.addEventListener('pointerup', end);
    v.addEventListener('pointercancel', end);
    v.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !pts.size) { this.hover = null; this.hideGhosts(); } });
    v.addEventListener('wheel', e => { e.preventDefault(); this.zoom(Math.exp(Math.sign(e.deltaY) * 0.12)); }, { passive: false });
  }
  orbitBy(dx, dy) {
    const o = this.orbit;
    o.theta -= dx * 0.008;
    o.phi = THREE.MathUtils.clamp(o.phi - dy * 0.008, 0.12, Math.PI - 0.12);
  }
  zoom(k) { this.orbit.dist = THREE.MathUtils.clamp(this.orbit.dist * k, 5, this.maxDist()); this.updateHover(); }

  // ---------- blueprint book ----------
  openBook(tab = this.bookTab || 'saved') {
    this.bookTab = tab;
    const list = tab === 'saved' ? loadBook() : null;
    const tabs = ['saved', 'presets', 'share'].map(t => `<button data-book="tab" data-id="${t}" aria-selected="${t === tab}">${{ saved: 'My designs', presets: 'Presets', share: 'Share code' }[t]}</button>`).join('');
    let body = '';
    if (tab === 'saved') {
      body = `<div class="ysave"><input id="yName" maxlength="32" placeholder="Design name" aria-label="Design name" value="${esc(this.lastName || '')}"><button class="primary" data-book="save">Save current</button></div>
        <div class="ybook">${list.length ? list.map(e => `<div class="yentry"><img alt="" src="${e.thumb || ''}"><div><b>${esc(e.name)}</b><small>${e.parts} parts</small>
          <div class="row"><button data-book="load-saved" data-id="${e.id}">Load</button><button data-book="code" data-id="${e.id}">Code</button><button data-book="del" data-id="${e.id}" aria-label="Delete ${esc(e.name)}">Delete</button></div></div></div>`).join('')
        : '<p class="ydim">No saved designs yet. Name this ship and press Save current.</p>'}</div>`;
    } else if (tab === 'presets') {
      body = `<div class="ybook">${PRESETS.map(p => {
        const d = this.presetDesign(p.id);
        return `<div class="yentry"><img alt="" data-thumb="${p.id}" src="${this.thumbs?.[p.id] || ''}"><div><b>${esc(p.name)}</b><small>${esc(p.blurb)} ${d.length} parts.</small>
          <span class="ycost">${costHTML(designCost(d))}</span>
          <div class="row"><button data-book="load-preset" data-id="${p.id}">Load</button></div></div></div>`;
      }).join('')}</div>`;
    } else {
      body = `<p>Share your current design as a text code, or paste a friend's code to load it.</p>
        <div class="row"><button class="primary" data-book="copy-code">Copy code for this ship</button></div>
        <textarea id="yCode" rows="4" spellcheck="false" placeholder="Paste a code that starts with SF2:" aria-label="Share code"></textarea>
        <div class="row"><button data-book="import">Load pasted code</button></div>`;
    }
    this.modal(`<h2>Blueprints</h2><div class="ytabs" role="tablist">${tabs}</div>${body}
      <div class="row"><button data-a="modal-back">Close</button></div>`, 'wide');
    if (tab === 'presets') this.presetThumbs();
  }
  presetDesign(id) { this._pd ||= {}; return this._pd[id] ||= PRESETS.find(p => p.id === id).make(); }
  presetThumbs() {
    this.thumbs ||= {};
    const todo = PRESETS.filter(p => !this.thumbs[p.id]);
    const step = () => {
      const p = todo.shift(); if (!p || this.$.modal.hidden) return;
      this.thumbs[p.id] = designThumb(this.presetDesign(p.id));
      const img = this.$.modal.querySelector(`[data-thumb="${p.id}"]`); if (img) img.src = this.thumbs[p.id];
      setTimeout(step, 16);
    };
    setTimeout(step, 30);
  }
  bookAction(a, id) {
    if (a === 'tab') { this.openBook(id); return; }
    if (a === 'save') {
      const name = (this.$.modal.querySelector('#yName')?.value || '').trim() || 'My ship';
      this.lastName = name;
      const list = saveDesign(name, this.design(), designThumb(this.design()));
      this.say(list ? `Saved “${name}”` : 'Browser storage is full: delete a design first', list ? '' : 'warn');
      this.openBook('saved'); return;
    }
    if (a === 'del') { deleteDesign(id); this.openBook('saved'); return; }
    if (a === 'code' || a === 'copy-code') {
      const e = a === 'code' ? loadBook().find(x => x.id === id) : null;
      const d = e ? decodeBlueprint(e.bp) : { design: this.design(), name: this.lastName };
      if (!d) return;
      this.copyText(shareCode(d.design, d.name || e?.name || ''));
      return;
    }
    if (a === 'load-saved') { const e = loadBook().find(x => x.id === id); const d = e && decodeBlueprint(e.bp); if (d) { this.lastName = e.name; this.loadDesign(d.design, e.name); } return; }
    if (a === 'load-preset') { const p = PRESETS.find(x => x.id === id); this.loadDesign(this.presetDesign(id), p.name); return; }
    if (a === 'import') {
      const t = this.$.modal.querySelector('#yCode')?.value || '';
      const d = decodeBlueprint(t.trim());
      if (!d || !d.design.length) { this.say('That code is not a valid ship design', 'warn'); return; }
      if (d.unknown) this.say(`${d.unknown} unknown parts were skipped`, 'warn');
      this.loadDesign(d.design, d.name || 'Imported design');
    }
  }
  copyText(text) {
    const done = () => this.say('Code copied to the clipboard');
    const fallback = () => {
      this.openBook('share');
      const ta = this.$.modal.querySelector('#yCode');
      if (ta) { ta.value = text; ta.focus(); ta.select(); }
      this.say('Copy the selected code by hand');
    };
    try { navigator.clipboard.writeText(text).then(done, fallback); } catch { fallback(); }
  }
  // Replaces the design with another one, paying the difference. If the hold falls short, offers to build
  // what it can afford, growing out from the cockpit so the partial ship stays connected.
  loadDesign(raw, name, partial) {
    let design = sanitizeDesign(raw);
    if (!design) { this.say('That design has no cockpit', 'warn'); return; }
    const before = design.length;
    design = design.filter(p => !this.lockReason(getPart(p.id)));
    const skipped = before - design.length;
    const cur = this.design();
    const pool = { ...this.cargo };
    for (const [k, n] of Object.entries(this.delta(cur.map(p => ({ before: p, after: null })), true))) pool[k] = (pool[k] || 0) + n; // the current ship comes apart first
    const need = {};
    for (const p of design) {
      const sk = '#' + p.id;
      if ((pool[sk] || 0) - (need[sk] || 0) > 0) { need[sk] = (need[sk] || 0) + 1; continue; }
      for (const [k, n] of Object.entries(getPart(p.id)?.cost || {})) need[k] = (need[k] || 0) + n;
    }
    const short = Object.entries(need).filter(([k, n]) => (pool[k] || 0) < n).map(([k, n]) => `${n - (pool[k] || 0)} ${matName(k)}`);
    let chosen = design;
    if (short.length) {
      if (!partial) {
        this.modal(`<h2>${esc(name)}</h2><p>Building it in full needs <b>${esc(short.join(', '))}</b> more than you have (your current ship is refunded first).</p>
          <p>You can build the parts you can afford now, growing out from the cockpit, and finish the rest later.</p>
          <div class="row"><button data-a="modal-back">Back</button><button class="primary" id="yPartial">Build what I can afford</button></div>`);
        this.$.modal.querySelector('#yPartial').onclick = () => this.loadDesign(raw, name, true);
        return;
      }
      const L = layout(design), alive = L.items.map(() => false), budget = { ...pool };
      const pay = it => {
        const sk = '#' + it.def.id;
        if ((budget[sk] || 0) > 0) { budget[sk]--; return true; }
        const c = it.def.cost || {}; if (!Object.entries(c).every(([k, n]) => (budget[k] || 0) >= n)) return false; for (const [k, n] of Object.entries(c)) budget[k] -= n; return true;
      };
      const start = L.commands[0];
      if (!pay(L.items[start])) { this.say('You cannot afford even the cockpit of this design', 'warn'); return; }
      alive[start] = true;
      // skeleton first: the shortest chain from the cockpit to each engine, then weapons, shields and holds
      const parent = new Int32Array(L.items.length).fill(-1), dist = new Int32Array(L.items.length).fill(-1), order = [start];
      dist[start] = 0;
      for (let h = 0; h < order.length; h++) for (const j of L.links[order[h]]) if (dist[j] < 0) { dist[j] = dist[order[h]] + 1; parent[j] = order[h]; order.push(j); }
      const rank = { engine: 0, weapon: 1, shield: 2, cargo: 3, power: 1 };
      const goals = L.items.filter(it => it.def.category in rank && dist[it.i] > 0).sort((a, b) => rank[a.def.category] - rank[b.def.category] || dist[a.i] - dist[b.i]);
      for (const g of goals) {
        const chain = [];
        for (let i = g.i; i >= 0 && !alive[i]; i = parent[i]) chain.push(i);
        for (const i of chain.reverse()) { if (!pay(L.items[i])) break; alive[i] = true; }
      }
      const q = L.items.filter(it => alive[it.i]).map(it => it.i);
      while (q.length) { const i = q.shift(); for (const j of L.links[i]) if (!alive[j] && pay(L.items[j])) { alive[j] = true; q.push(j); } }
      const reach = reachable(L, start, alive);
      chosen = L.items.filter(it => reach.has(it.i)).map(it => design[it.src]);
    }
    const changes = [...cur.map(p => ({ before: { ...p }, after: null })), ...chosen.map(p => ({ before: null, after: { ...p, c: [...p.c] } }))];
    if (!this.commit(changes, 520)) return;
    this.closeModal(); this.frameShip();
    const missing = design.length - chosen.length;
    this.say(`Loaded ${name}${missing ? `: ${chosen.length} of ${design.length} parts, finish it as you earn more (Undo brings your old ship back)` : ''}${skipped ? ` (${skipped} parts this yard can't build were left out)` : ''}`, missing || skipped ? 'warn' : '');
  }

  // ---------- per frame ----------
  frame(dt) {
    if (!this.active) return;
    const o = this.orbit, cam = this.camera;
    o.target.lerp(o.goal, 1 - Math.exp(-6 * dt));
    cam.position.setFromSphericalCoords(o.dist, o.phi, o.theta).add(o.target);
    cam.near = Math.max(0.2, o.dist / 200); cam.far = Math.max(600, o.dist * 12);
    cam.lookAt(o.target);
    const aspect = innerWidth / innerHeight;
    if (cam.aspect !== aspect) cam.aspect = aspect;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const pulse = 0.22 + 0.13 * Math.sin(performance.now() / 160);
    this.badMesh.material.opacity = pulse; this.warnMesh.material.opacity = pulse * 0.8;
    this.selMesh.material.opacity = 0.22;
    this.o.render(this.scene, cam);
  }
}

// Rotates a clipboard group by quarter turns about the world axis through its centre.
function rotateGroup(list, axis, n) {
  let out = list;
  for (let i = 0; i < n; i++) {
    out = out.map(p => {
      const d = getPart(p.id), rs = rotSize(d.size, p.r);
      const ctr2 = p.c.map((v, a) => 2 * v + rs[a] - 1); // doubled centre
      const r2 = turn(p.r, axis);
      const m = turn(0, axis);
      const nc = rotVec(ctr2, m);
      const rs2 = rotSize(d.size, r2);
      return { ...p, r: r2, c: nc.map((v, a) => (v - (rs2[a] - 1)) / 2) };
    });
    // re-snap to integers (doubled centres keep parity, so this is exact)
    out = out.map(p => ({ ...p, c: p.c.map(v => Math.round(v)) }));
  }
  return out;
}
const rotVec = (v, r) => { const m = RM[r]; return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]]; };
