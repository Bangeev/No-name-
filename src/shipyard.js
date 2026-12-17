import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ORES, ORE_IDS } from './asteroids.js';
import { quality } from './quality.js';
import {
  BLOCK, BLOCK_TYPES, PAINTS, GRID, CELL_SIZE as C, MAX_BLOCKS, inBounds, keyOf,
  buildShipMesh, computeStats, finalStats, validateDesign, encodeBlueprint, cloneBlocks,
} from './shipdesign.js';
import './shipyard.css';

// Full-screen voxel editor for the player's ship. Ore is paid from a working copy of the cargo
// and only committed on Save & launch, so Cancel (or closing the tab) loses nothing.
const STAT_ROWS = [
  ['mass', 'Mass', v => v.toFixed(1) + ' t', 160, 0],
  ['accel', 'Thrust', v => Math.round(v) + ' m/s²', 260, 1],
  ['maxSpeed', 'Top speed', v => Math.round(v) + ' m/s', 400, 1],
  ['turn', 'Turn rate', v => Math.round(v * 100) + '%', 1.8, 1],
  ['cargo', 'Cargo', v => Math.round(v) + '', 400, 1],
  ['hull', 'Hull', v => Math.round(v) + '', 700, 1],
  ['shieldMax', 'Shield', v => Math.round(v) + '', 500, 1],
  ['laserDps', 'Laser power', v => v.toFixed(1) + '/s', 140, 1],
  ['laserRange', 'Laser range', v => Math.round(v) + ' m', 700, 1],
];
const fmtDelta = (k, d) => {
  const v = Math.abs(d), s = d > 0 ? '+' : '−';
  if (k === 'turn') return s + Math.round(v * 100) + '%';
  return s + (k === 'mass' || k === 'laserDps' ? v.toFixed(1) : Math.round(v));
};
const costText = cost => Object.entries(cost).map(([k, n]) => `${n} ${ORES[k].name}`).join(' + ');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class Shipyard {
  // opts: { renderer, render(scene, camera), sfx, onLaunch({ blocks, blueprint, cargo }), onCancel() }
  constructor(opts) {
    this.o = opts;
    this.active = false;
    this.sel = 'h'; this.paint = 0; this.tool = 'place'; this.mirror = true;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#060913');
    this.camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.5, 600);
    this.orbit = { theta: 2.35, phi: 1.08, dist: 40, target: new THREE.Vector3(), goal: new THREE.Vector3() };
    this.buildScene();
    this.buildUI();
  }

  // ---------- scene ----------
  buildScene() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0x8fa6d8, 0x1c1622, 0.7));
    const key = new THREE.DirectionalLight(0xfff2e0, 1.5); key.position.set(30, 50, -20); s.add(key);
    const rim = new THREE.DirectionalLight(0x6fa8ff, 1.0); rim.position.set(-40, 10, 40); s.add(rim);
    const [x0, y0, z0] = GRID.min.map(v => (v - 0.5) * C), [x1, y1, z1] = GRID.max.map(v => (v + 0.5) * C);
    const box = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
    const vol = new THREE.Box3Helper(box, new THREE.Color('#3f6a9a'));
    vol.material.transparent = true; vol.material.opacity = 0.35; s.add(vol);
    // floor grid, one line per cell
    const pts = [];
    for (let x = GRID.min[0]; x <= GRID.max[0] + 1; x++) pts.push((x - 0.5) * C, y0, z0, (x - 0.5) * C, y0, z1);
    for (let z = GRID.min[2]; z <= GRID.max[2] + 1; z++) pts.push(x0, y0, (z - 0.5) * C, x1, y0, (z - 0.5) * C);
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    s.add(new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: '#27405f', transparent: true, opacity: 0.45 })));
    // forward arrow on the floor
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(1.2, 3, 3).rotateX(-Math.PI / 2).rotateZ(Math.PI / 6), new THREE.MeshBasicMaterial({ color: '#3f8fd0', transparent: true, opacity: 0.5 }));
    arrow.position.set(0, y0 + 0.02, z0 - 2.5); arrow.scale.y = 0.15; s.add(arrow);
    this.mirrorPlane = new THREE.Mesh(new THREE.PlaneGeometry(z1 - z0, y1 - y0).rotateY(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#5fd8ff', transparent: true, opacity: 0.025, side: THREE.DoubleSide, depthWrite: false }));
    s.add(this.mirrorPlane);
    // hover ghosts (primary and mirrored)
    this.ghosts = [0, 1].map(() => {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.BoxGeometry(C * 1.04, C * 1.04, C * 1.04), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.28, depthWrite: false })));
      g.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(C * 1.06, C * 1.06, C * 1.06)), new THREE.LineBasicMaterial()));
      g.visible = false; s.add(g);
      return g;
    });
    // problem overlay: disconnected or blocked cells
    this.bad = new THREE.InstancedMesh(new THREE.BoxGeometry(C * 1.08, C * 1.08, C * 1.08), new THREE.MeshBasicMaterial({ color: '#ff3048', transparent: true, opacity: 0.35, depthWrite: false }), MAX_BLOCKS);
    this.bad.count = 0; this.bad.frustumCulled = false; s.add(this.bad);
    this.ship = null;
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
      <header class="ybar">
        <button class="ycancel" data-a="cancel">Cancel</button>
        <div class="ytitle"><b>Shipyard</b><span id="yStation"></span></div>
        <div class="ytools">
          <div class="yseg" role="group" aria-label="Tool">
            <button data-tool="place" aria-pressed="true">Place</button><button data-tool="remove" aria-pressed="false">Remove</button><button data-tool="paint" aria-pressed="false">Paint</button>
          </div>
          <button data-a="mirror" class="ytog" aria-pressed="true" title="Mirror across the centre line (M)">Mirror X</button>
          <button data-a="undo" aria-label="Undo" title="Undo (Ctrl+Z)">↶ Undo</button>
          <button data-a="redo" aria-label="Redo" title="Redo (Ctrl+Y)">↷ Redo</button>
        </div>
        <button class="ystatsbtn" data-a="stats" aria-pressed="false">Stats</button>
        <button class="primary ylaunch" data-a="launch">Save &amp; launch</button>
      </header>
      <aside class="ypal">
        <h3>Blocks <small id="yCount"></small></h3>
        <div id="yBlocks" class="yblocks"></div>
        <p id="yDesc" class="ydesc"></p>
        <h3>Paint</h3>
        <div id="yPaints" class="ypaints"></div>
      </aside>
      <aside class="yside">
        <h3>Ship stats</h3>
        <div id="yStats"></div>
        <h3>Checks</h3>
        <ul id="yIssues" class="yissues"></ul>
        <h3>Hold</h3>
        <ul id="yCargo" class="ycargo"></ul>
      </aside>
      <div id="yStatus" class="ystatus"></div>
      <div id="yMsg" class="ymsg" hidden></div>
      <div id="yHint" class="yhint"></div>
      <div id="yModal" class="ymodal" hidden><div class="ycard"></div></div>`;
    document.body.appendChild(el);
    this.el = el;
    const q = s => el.querySelector(s);
    this.$ = { view: q('#yView'), blocks: q('#yBlocks'), paints: q('#yPaints'), stats: q('#yStats'), issues: q('#yIssues'), cargo: q('#yCargo'),
      msg: q('#yMsg'), modal: q('#yModal'), status: q('#yStatus'), count: q('#yCount'), desc: q('#yDesc'), station: q('#yStation'), hint: q('#yHint') };
    this.$.blocks.innerHTML = BLOCK_TYPES.map((b, i) => `<button class="yblk" data-t="${b.id}"><i class="yic yic-${b.id}" style="--c:${b.color}"></i><span class="yn"><b>${b.name}</b><kbd>${i + 1}</kbd></span><span class="ycost">${
      Object.entries(b.cost).map(([k, n]) => `<span><i style="background:${ORES[k].color}"></i>${n}</span>`).join('')}</span><small class="yown"></small></button>`).join('');
    this.$.paints.innerHTML = PAINTS.map((p, i) => `<button class="ypaint" data-p="${i}" aria-label="${p.name} paint" title="${p.name}" style="--c:${p.body};--g:${p.glow}"></button>`).join('');
    this.$.stats.innerHTML = STAT_ROWS.map(([k, label]) => `<div class="yrow" data-k="${k}"><span>${label}</span><b></b><em></em><div class="ybar2"><i></i><u></u></div></div>`).join('');
    this.$.hint.textContent = quality.isTouch
      ? 'Drag to orbit · Pinch to zoom · Tap a face to build'
      : 'Drag to orbit · Wheel to zoom · Click a face to place · Right click removes · Ctrl+Z / Ctrl+Y';
    el.addEventListener('click', e => this.onClick(e));
    this.bindPointer();
    addEventListener('keydown', e => this.onKey(e));
  }
  onClick(e) {
    const b = e.target.closest('button'); if (!b || !this.active) return;
    if (b.dataset.t) { this.sel = b.dataset.t; if (this.tool !== 'place') this.setTool('place'); this.refresh(); return; }
    if (b.dataset.p) { this.paint = +b.dataset.p; if (this.tool === 'remove') this.setTool('place'); this.refresh(); return; }
    if (b.dataset.tool) { this.setTool(b.dataset.tool); return; }
    switch (b.dataset.a) {
      case 'mirror': this.mirror = !this.mirror; this.refresh(); break;
      case 'undo': this.undo(); break;
      case 'redo': this.redo(); break;
      case 'stats': this.el.classList.toggle('showstats'); b.setAttribute('aria-pressed', this.el.classList.contains('showstats')); break;
      case 'launch': this.askLaunch(); break;
      case 'cancel': this.askCancel(); break;
      case 'modal-back': this.closeModal(); break;
      case 'modal-launch': this.launch(); break;
      case 'modal-discard': this.cancel(); break;
    }
  }
  setTool(t) { this.tool = t; this.refresh(); this.updateHover(); }
  onKey(e) {
    if (!this.active) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.code === 'Escape') { e.preventDefault(); if (!this.$.modal.hidden) this.closeModal(); else this.askCancel(); return; }
    if (!this.$.modal.hidden) return;
    if (mod && e.code === 'KeyZ') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if (mod && e.code === 'KeyY') { e.preventDefault(); this.redo(); return; }
    if (mod) return;
    if (/^Digit[1-9]$/.test(e.code)) { const b = BLOCK_TYPES[+e.code.slice(5) - 1]; if (b) { this.sel = b.id; this.setTool('place'); } }
    else if (e.code === 'KeyM') { this.mirror = !this.mirror; this.refresh(); }
    else if (e.code === 'KeyR' || e.code === 'KeyX') this.setTool(this.tool === 'remove' ? 'place' : 'remove');
    else if (e.code === 'KeyP') this.setTool(this.tool === 'paint' ? 'place' : 'paint');
  }

  // ---------- open / close ----------
  open({ blocks, cargo, up, stationName }) {
    this.ensureEnv();
    this.blocks = cloneBlocks(blocks);
    this.blocks0 = cloneBlocks(blocks);
    this.enc0 = encodeBlueprint(blocks).b;
    this.cargo = { ...cargo }; this.cargo0 = { ...cargo };
    this.up = { ...up };
    this.base = finalStats(computeStats(this.blocks0), this.up);
    this.hist = []; this.redoStack = [];
    this.hover = null; this.removeHover = false; this.hideGhosts();
    this.$.station.textContent = stationName ? ` · ${stationName}` : '';
    this.active = true; this.el.hidden = false;
    document.body.classList.add('yard-open');
    this.el.classList.remove('showstats');
    this.rebuild(true);
    this.orbit.target.copy(this.orbit.goal);
    this.orbit.dist = THREE.MathUtils.clamp(this.size * 2.4 + 12, 18, 80);
  }
  close() {
    this.active = false; this.el.hidden = true; this.closeModal();
    document.body.classList.remove('yard-open');
    if (this.ship) { this.scene.remove(this.ship.group); this.ship.dispose(); this.ship = null; }
  }
  get dirty() { return encodeBlueprint(this.blocks).b !== this.enc0; }
  askCancel() {
    if (!this.dirty) { this.cancel(); return; }
    this.modal(`<h2>Discard changes?</h2><p>Your design goes back to how it was and every ore you spent returns to the hold.</p>
      <div class="row"><button data-a="modal-back">Keep building</button><button class="primary danger" data-a="modal-discard">Discard</button></div>`);
  }
  cancel() { this.close(); this.o.onCancel?.(); }
  askLaunch() {
    const v = validateDesign(this.blocks);
    if (!v.ok) { this.say(v.errors[0], 'warn'); this.el.classList.add('showstats'); return; }
    const spent = [], back = [];
    for (const k of ORE_IDS) { const d = this.cargo[k] - this.cargo0[k]; if (d < 0) spent.push(`${-d} ${ORES[k].name}`); if (d > 0) back.push(`${d} ${ORES[k].name}`); }
    const s = this.stats;
    const changes = STAT_ROWS.filter(([k]) => Math.abs(s[k] - this.base[k]) > 1e-6)
      .map(([k, l]) => `<li><span>${l}</span><b class="${(s[k] > this.base[k]) === !!STAT_ROWS.find(r => r[0] === k)[4] ? 'good' : 'bad'}">${fmtDelta(k, s[k] - this.base[k])}</b></li>`).join('');
    this.modal(`<h2>Launch this ship?</h2>
      <p>${spent.length ? `Spends <b>${spent.join(', ')}</b>.` : 'Costs nothing.'}${back.length ? ` Refunds <b>${back.join(', ')}</b>.` : ''}</p>
      ${changes ? `<ul class="ychg">${changes}</ul>` : '<p class="small">Stats are unchanged.</p>'}
      ${v.warnings.map(w => `<p class="ywarn">${esc(w)}</p>`).join('')}
      <div class="row"><button data-a="modal-back">Keep building</button><button class="primary" data-a="modal-launch">Launch</button></div>`);
  }
  launch() {
    if (!validateDesign(this.blocks).ok) return;
    const out = { blocks: cloneBlocks(this.blocks), blueprint: encodeBlueprint(this.blocks), cargo: { ...this.cargo } };
    this.close();
    this.o.onLaunch?.(out);
  }
  modal(html) { this.$.modal.firstElementChild.innerHTML = html; this.$.modal.hidden = false; this.hideGhosts(); this.$.modal.querySelector('.primary')?.focus(); }
  closeModal() { this.$.modal.hidden = true; }
  say(text, kind = '') {
    const m = this.$.msg;
    m.textContent = text; m.className = 'ymsg ' + kind; m.hidden = false;
    clearTimeout(this._mt); this._mt = setTimeout(() => { m.hidden = true; }, 2600);
    if (kind === 'warn') this.o.sfx?.blip?.(160, 0.15, 'square', 0.06);
  }

  // ---------- editing ----------
  canPay(delta) { return ORE_IDS.every(k => this.cargo[k] + (delta[k] || 0) >= 0); }
  // Ore change when turning `from` into `to` across a set of cells (refund old blocks, pay for new ones).
  delta(changes, fwd) {
    const d = {};
    for (const c of changes) {
      const from = fwd ? c.before : c.after, to = fwd ? c.after : c.before;
      if (from && to && from.t === to.t) continue; // repaint: free
      if (from) for (const [k, n] of Object.entries(BLOCK[from.t].cost)) d[k] = (d[k] || 0) + n;
      if (to) for (const [k, n] of Object.entries(BLOCK[to.t].cost)) d[k] = (d[k] || 0) - n;
    }
    return d;
  }
  shortfall(d) {
    return ORE_IDS.filter(k => this.cargo[k] + (d[k] || 0) < 0).map(k => `${-(this.cargo[k] + d[k])} ${ORES[k].name}`).join(', ');
  }
  apply(changes, fwd) {
    const d = this.delta(changes, fwd);
    if (!this.canPay(d)) return d;
    const size = this.blocks.size + changes.reduce((a, c) => a + ((fwd ? c.after : c.before) ? 1 : 0) - ((fwd ? c.before : c.after) ? 1 : 0), 0);
    if (size > MAX_BLOCKS) return 'size';
    for (const k of ORE_IDS) this.cargo[k] += d[k] || 0;
    for (const c of changes) { const b = fwd ? c.after : c.before; if (b) this.blocks.set(c.k, { ...b }); else this.blocks.delete(c.k); }
    return null;
  }
  commit(changes, sound) {
    if (!changes.length) return false;
    const err = this.apply(changes, true);
    if (err === 'size') { this.say(`Block limit reached (${MAX_BLOCKS})`, 'warn'); return false; }
    if (err) { this.say(`Need ${this.shortfall(err)} more`, 'warn'); return false; }
    this.hist.push(changes); if (this.hist.length > 200) this.hist.shift();
    this.redoStack.length = 0;
    this.o.sfx?.blip?.(sound, 0.07, 'square', 0.06);
    this.rebuild();
    return true;
  }
  undo() {
    const h = this.hist.at(-1); if (!h) return;
    const err = this.apply(h, false);
    if (err) { this.say(err === 'size' ? 'Block limit reached' : `Can't undo: need ${this.shortfall(err)} more`, 'warn'); return; }
    this.redoStack.push(this.hist.pop()); this.rebuild(); this.o.sfx?.blip?.(330, 0.06, 'triangle', 0.05);
  }
  redo() {
    const h = this.redoStack.at(-1); if (!h) return;
    const err = this.apply(h, true);
    if (err) { this.say(err === 'size' ? 'Block limit reached' : `Can't redo: need ${this.shortfall(err)} more`, 'warn'); return; }
    this.hist.push(this.redoStack.pop()); this.rebuild(); this.o.sfx?.blip?.(440, 0.06, 'triangle', 0.05);
  }
  mirrored(cell) { return this.mirror && cell[0] !== 0 ? [cell, [-cell[0], cell[1], cell[2]]] : [cell]; }
  doPlace(cell) {
    const t = this.sel, d = BLOCK[t];
    if (t === 'c' && [...this.blocks.values()].some(b => b.t === 'c')) { this.say('Only one cockpit: remove the old one first', 'warn'); return; }
    const cells = (t === 'c' ? [cell] : this.mirrored(cell)).filter(c => inBounds(...c) && !this.blocks.has(keyOf(...c)));
    if (!cells.length) return;
    const p = d.paint ? this.paint : 0;
    this.commit(cells.map(([x, y, z]) => ({ k: keyOf(x, y, z), before: null, after: { x, y, z, t, p } })), 420);
  }
  doRemove(cell) {
    const cells = this.mirrored(cell).filter(c => this.blocks.has(keyOf(...c)));
    if (!cells.length) return;
    if (this.blocks.size - cells.length < 1) { this.say('Keep at least one block', 'warn'); return; }
    this.commit(cells.map(c => { const k = keyOf(...c); return { k, before: { ...this.blocks.get(k) }, after: null }; }), 260);
  }
  doPaint(cell) {
    const changes = [];
    for (const c of this.mirrored(cell)) {
      const k = keyOf(...c), b = this.blocks.get(k);
      if (b && BLOCK[b.t].paint && b.p !== this.paint) changes.push({ k, before: { ...b }, after: { ...b, p: this.paint } });
    }
    const b = this.blocks.get(keyOf(...cell));
    if (!changes.length && b && !BLOCK[b.t].paint) { this.say(`${BLOCK[b.t].name} blocks can't be painted`); return; }
    this.commit(changes, 600);
  }

  // ---------- derived view ----------
  rebuild(first) {
    if (this.ship) { this.scene.remove(this.ship.group); this.ship.dispose(); }
    this.ship = buildShipMesh(this.blocks, { center: false });
    this.ship.flames[0].scale.set(1, 1, 0.75);
    this.scene.add(this.ship.group);
    this.stats = finalStats(this.ship.stats, this.up);
    this.check = validateDesign(this.blocks);
    // problem overlay
    const m = new THREE.Matrix4();
    let i = 0;
    for (const k of this.check.bad) { const b = this.blocks.get(k); if (!b) continue; this.bad.setMatrixAt(i++, m.makeTranslation(b.x * C, b.y * C, b.z * C)); }
    this.bad.count = i; this.bad.instanceMatrix.needsUpdate = true;
    // orbit centre follows the ship's bounds
    const bb = new THREE.Box3();
    for (const b of this.blocks.values()) bb.expandByPoint(new THREE.Vector3(b.x * C, b.y * C, b.z * C));
    bb.getCenter(this.orbit.goal);
    this.size = bb.getSize(new THREE.Vector3()).length() / 2 + C;
    this.refresh();
    if (!first) this.updateHover();
  }
  refresh() {
    if (!this.blocks) return;
    const $ = this.$, s = this.stats, cnt = s.counts;
    $.blocks.querySelectorAll('.yblk').forEach(b => {
      const d = BLOCK[b.dataset.t];
      b.classList.toggle('sel', d.id === this.sel && this.tool === 'place');
      b.classList.toggle('no', !ORE_IDS.every(k => this.cargo[k] >= (d.cost[k] || 0)));
      b.querySelector('.yown').textContent = cnt[d.id] ? '×' + cnt[d.id] : '';
    });
    const d = BLOCK[this.sel];
    $.desc.innerHTML = `<b>${d.name}</b>: ${esc(d.desc)}. Costs ${costText(d.cost)}.`;
    $.paints.querySelectorAll('.ypaint').forEach(b => b.classList.toggle('sel', +b.dataset.p === this.paint));
    this.el.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === this.tool));
    this.el.querySelector('[data-a=mirror]').setAttribute('aria-pressed', this.mirror);
    this.el.querySelector('[data-a=undo]').disabled = !this.hist.length;
    this.el.querySelector('[data-a=redo]').disabled = !this.redoStack.length;
    this.el.querySelector('[data-a=launch]').setAttribute('aria-disabled', !this.check.ok); // still clickable: explains what is wrong
    this.el.dataset.tool = this.tool;
    this.mirrorPlane.visible = this.mirror;
    $.count.textContent = `${this.blocks.size} / ${MAX_BLOCKS}`;
    for (const [k, , fmt, max, goodUp] of STAT_ROWS) {
      const row = $.stats.querySelector(`[data-k="${k}"]`), v = s[k], dv = v - this.base[k];
      row.querySelector('b').textContent = fmt(v);
      const em = row.querySelector('em');
      em.textContent = Math.abs(dv) > 1e-6 ? fmtDelta(k, dv) : '';
      em.className = Math.abs(dv) < 1e-6 ? '' : !goodUp ? 'neutral' : dv > 0 ? 'good' : 'bad';
      row.querySelector('i').style.width = Math.min(100, v / max * 100) + '%';
      row.querySelector('u').style.left = Math.min(100, this.base[k] / max * 100) + '%';
    }
    const used = ORE_IDS.reduce((a, k) => a + this.cargo[k], 0);
    const warns = [...this.check.warnings];
    if (used > s.cargo) warns.push(`You carry ${used} ore but this hold fits ${s.cargo}: mining pauses until you sell.`);
    $.issues.innerHTML = this.check.errors.map(e => `<li class="err">${esc(e)}</li>`).join('') + warns.map(w => `<li class="warn">${esc(w)}</li>`).join('')
      + (this.check.ok ? '<li class="ok">Ready to launch.</li>' : '');
    $.status.className = 'ystatus ' + (!this.check.ok ? 'err' : warns.length ? 'warn' : 'ok');
    $.status.textContent = this.check.ok ? (warns[0] || 'Ready to launch') : this.check.errors[0];
    $.cargo.innerHTML = ORE_IDS.map(k => {
      const dv = this.cargo[k] - this.cargo0[k];
      return `<li><i style="background:${ORES[k].color}"></i>${ORES[k].name}<b>${this.cargo[k]}</b><em class="${dv < 0 ? 'bad' : dv > 0 ? 'good' : ''}">${dv ? (dv > 0 ? '+' : '−') + Math.abs(dv) : ''}</em></li>`;
    }).join('');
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
    for (let i = 0; i < 64; i++) {
      if (!inBounds(...cell)) return null;
      if (this.blocks.has(keyOf(...cell))) return { cell, normal, inside: axis0 < 0 && i === 0 };
      const a = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : (tMax[1] < tMax[2] ? 1 : 2);
      cell[a] += step[a]; tMax[a] += tDelta[a];
      normal = [0, 0, 0]; normal[a] = -step[a];
    }
    return null;
  }
  target(cx, cy) {
    const r = this.el.getBoundingClientRect();
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((cx - r.left) / r.width * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), this.camera);
    const hit = this.pick(rc.ray);
    if (!hit) return null;
    const place = hit.cell.map((v, i) => v + hit.normal[i]);
    return { hit: hit.cell, place: hit.inside || !inBounds(...place) ? null : place };
  }
  hideGhosts() { this.ghosts.forEach(g => { g.visible = false; }); }
  showGhosts(tg) {
    this.hideGhosts();
    if (!tg) return;
    let cells, color;
    if (this.tool === 'place' && !this.removeHover) {
      if (!tg.place) return;
      const d = BLOCK[this.sel];
      cells = (this.sel === 'c' ? [tg.place] : this.mirrored(tg.place)).filter(c => !this.blocks.has(keyOf(...c)));
      const n = cells.length;
      const ok = ORE_IDS.every(k => this.cargo[k] >= (d.cost[k] || 0) * n) && !(this.sel === 'c' && this.stats.counts.c);
      color = ok ? (d.paint ? PAINTS[this.paint].body : d.color) : '#ff4a5a';
    } else {
      cells = this.mirrored(tg.hit).filter(c => this.blocks.has(keyOf(...c)));
      color = this.tool === 'paint' && !this.removeHover ? PAINTS[this.paint].body : '#ff4a5a';
    }
    cells.slice(0, 2).forEach((c, i) => {
      const g = this.ghosts[i];
      g.visible = true; g.position.set(c[0] * C, c[1] * C, c[2] * C);
      g.children[0].material.color.set(color); g.children[1].material.color.set(color);
    });
  }
  updateHover() { this.showGhosts(this.hover ? this.target(this.hover.x, this.hover.y) : null); }
  act(cx, cy, remove) {
    const tg = this.target(cx, cy);
    if (!tg) return;
    if (remove || this.tool === 'remove') this.doRemove(tg.hit);
    else if (this.tool === 'paint') this.doPaint(tg.hit);
    else if (tg.place) this.doPlace(tg.place);
  }

  // ---------- pointer input: drag orbits, tap acts, pinch or wheel zooms ----------
  bindPointer() {
    const v = this.$.view, pts = new Map();
    let tap = null, pinch = 0;
    v.addEventListener('contextmenu', e => e.preventDefault());
    v.addEventListener('pointerdown', e => {
      if (!this.active) return;
      v.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) {
        tap = { x: e.clientX, y: e.clientY, button: e.button, moved: false, touch: e.pointerType !== 'mouse' };
        this.removeHover = e.button === 2;
        if (tap.touch) { this.hover = { x: e.clientX, y: e.clientY }; this.updateHover(); }
      } else { tap = null; this.hideGhosts(); const [a, b] = [...pts.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
    });
    v.addEventListener('pointermove', e => {
      if (!this.active) return;
      const p = pts.get(e.pointerId);
      if (!p) { if (e.pointerType === 'mouse') { this.hover = { x: e.clientX, y: e.clientY }; this.removeHover = false; this.updateHover(); } return; }
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (pts.size >= 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0 && d > 0) this.zoom(pinch / d);
        pinch = d; return;
      }
      if (tap && !tap.moved && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > (tap.touch ? 10 : 5)) { tap.moved = true; this.hideGhosts(); }
      if (tap?.moved) {
        const o = this.orbit;
        o.theta -= dx * 0.008;
        o.phi = THREE.MathUtils.clamp(o.phi - dy * 0.008, 0.15, Math.PI - 0.15);
      }
    });
    const end = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = 0;
      if (e.type === 'pointerup' && tap && !tap.moved && pts.size === 0 && this.active && this.$.modal.hidden) this.act(e.clientX, e.clientY, tap.button === 2);
      if (pts.size === 0) {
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
  zoom(k) { this.orbit.dist = THREE.MathUtils.clamp(this.orbit.dist * k, 8, 90); this.updateHover(); }

  // ---------- per frame ----------
  frame(dt) {
    if (!this.active) return;
    const o = this.orbit, cam = this.camera;
    o.target.lerp(o.goal, 1 - Math.exp(-6 * dt));
    cam.position.setFromSphericalCoords(o.dist, o.phi, o.theta).add(o.target);
    cam.lookAt(o.target);
    const aspect = innerWidth / innerHeight;
    if (cam.aspect !== aspect) { cam.aspect = aspect; cam.updateProjectionMatrix(); }
    cam.updateMatrixWorld();
    const pulse = 0.25 + 0.12 * Math.sin(performance.now() / 160);
    this.bad.material.opacity = pulse;
    this.o.render(this.scene, cam);
  }
}
