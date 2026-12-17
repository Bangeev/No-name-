// Ship rendering: part geometry cache, merged geometry per material slot grouped in spatial chunks
// (so damage rebuilds only dirty chunks), fully enclosed part culling, a one-draw far LOD, and
// thruster flames. Used by the runtime (flight) and by the shipyard (live editing).
import * as THREE from 'three';
import { CELL, SLOTS, PAINT_GLOW, getPart } from '../parts/api.js';
import { getSlotMaterials, boxUV } from '../parts/materials.js';
import { RM, key, FACE_DIRS, rotSize, centerOf, localCell, rot, faceIndex } from './grid.js';
import { addJob, timeLeft } from './jobs.js';

export const PAINTS = [
  { name: 'Arctic', body: '#e6eaef', glow: '#5ff4ff' },
  { name: 'Graphite', body: '#5a6270', glow: '#f4f6ff' },
  { name: 'Crimson', body: '#d23f4d', glow: '#ff3344' },
  { name: 'Cobalt', body: '#3f6fd8', glow: '#4f8bff' },
  { name: 'Amber', body: '#e3a63a', glow: '#ffae3a' },
  { name: 'Jade', body: '#3caa7a', glow: '#33ff88' },
  { name: 'Sand', body: '#cdb78f', glow: '#ffd27a' },
  { name: 'Violet', body: '#7a55c8', glow: '#c08bff' },
  { name: 'Gunmetal', body: '#2f343c', glow: '#ff7a3a' },
  { name: 'Teal', body: '#2f9aa8', glow: '#5ff4ff' },
  { name: 'Bone', body: '#f1ead8', glow: '#ff5fe0' },
  { name: 'Olive', body: '#6d7650', glow: '#c8ff5a' },
];
const paintCols = PAINTS.map(p => ({ body: new THREE.Color(p.body), glow: new THREE.Color(p.glow).multiplyScalar(2.6) }));
export const CHUNK = 16; // cells per chunk side
// Chunks are counted from the design's min corner, so a small ship is always a single chunk.
const chunkOf = (ctr, lo) => key(Math.floor((ctr[0] - lo[0]) / CHUNK), Math.floor((ctr[1] - lo[1]) / CHUNK), Math.floor((ctr[2] - lo[2]) / CHUNK));

// ---------- part geometry cache ----------
// Per slot: merged part-local arrays, plus
//   tag[t]   triangle t hugs one footprint face (within SLAB): localCell * 6 + face, else -1 (face culling)
//   boxed[v] the vertex uv is a plain box projection, so it is recomputed in ship space when merged (panels
//            then line up across parts); hand-made uvs (decals, labels) are kept as they are
// and per part cover[localCell] = mask of footprint faces that opaque geometry covers (>= COVER).
const cache = new Map();
const WHITE = new THREE.Color(1, 1, 1), _v = new THREE.Vector3();
const OPAQUE = new Set(['paint', 'metal', 'dark', 'trim']);
// A face is covered when opaque geometry fills this share of it; detail within SLAB metres of a covered
// face is hidden with it.
const COVER = 0.6, SLAB = 0.1;
const UVS = 1 / 1.5;
// live: geometry for flying ships, where turret heads are separate objects the weapon system aims
// (built with skipHeads); editors and previews show the whole gun.
export function partGeo(def, live = false) {
  const ck = live && def.head ? def.id + '|live' : def.id;
  let c = cache.get(ck);
  if (c) return c;
  const lists = {};
  const builder = {
    skipHeads: live && !!def.head,
    add(slot, geo, color) {
      if (!SLOTS.includes(slot)) slot = 'metal';
      (lists[slot] ||= []).push({ geo, color });
    },
  };
  try { def.build(builder); } catch (e) { console.warn('part build failed', def.id, e); }
  const size = def.size, ncell = size[0] * size[1] * size[2];
  const area = new Float32Array(ncell * 6);
  const slots = {}, box = new THREE.Box3();
  let verts = 0;
  for (const slot of Object.keys(lists)) {
    let nv = 0, ni = 0;
    const prepared = lists[slot].map(({ geo, color }) => {
      if (!geo.attributes.normal) geo.computeVertexNormals();
      if (!geo.attributes.uv) boxUV(geo);
      const n = geo.attributes.position.count, idx = geo.index ? geo.index.array : null;
      const r = { geo, n, idx, ni: idx ? idx.length : n, color };
      nv += n; ni += r.ni;
      return r;
    });
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3), pg = new Uint8Array(nv);
    const boxed = new Uint8Array(nv), ind = new Uint32Array(ni);
    let vo = 0, io = 0, hasCol = slot === 'paint' || slot === 'glow';
    const tmp = new THREE.Color();
    for (const r of prepared) {
      const a = r.geo.attributes;
      for (let i = 0; i < r.n; i++) {
        const x = a.position.getX(i), y = a.position.getY(i), z = a.position.getZ(i), nx = a.normal.getX(i), ny = a.normal.getY(i), nz = a.normal.getZ(i);
        const o = vo + i;
        pos[o * 3] = x; pos[o * 3 + 1] = y; pos[o * 3 + 2] = z; nor[o * 3] = nx; nor[o * 3 + 1] = ny; nor[o * 3 + 2] = nz;
        const u = a.uv.getX(i), w = a.uv.getY(i);
        uv[o * 2] = u; uv[o * 2 + 1] = w;
        const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
        const [bu, bv] = ax >= ay && ax >= az ? [z, y] : ay >= az ? [x, z] : [x, y];
        boxed[o] = slot !== 'decal' && Math.abs(bu * UVS - u) < 1e-3 && Math.abs(bv * UVS - w) < 1e-3 ? 1 : 0;
      }
      const isPG = r.color === PAINT_GLOW;
      if (r.color !== undefined && r.color !== null && !isPG) hasCol = true;
      tmp.copy(WHITE); if (r.color !== undefined && r.color !== null && !isPG) tmp.set(r.color);
      for (let i = 0; i < r.n; i++) { col[(vo + i) * 3] = tmp.r; col[(vo + i) * 3 + 1] = tmp.g; col[(vo + i) * 3 + 2] = tmp.b; pg[vo + i] = isPG ? 1 : 0; }
      if (r.idx) for (let i = 0; i < r.ni; i++) ind[io + i] = r.idx[i] + vo; else for (let i = 0; i < r.ni; i++) ind[io + i] = vo + i;
      vo += r.n; io += r.ni;
      r.geo.dispose();
    }
    for (let i = 0; i < nv; i++) box.expandByPoint(_v.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]));
    // boundary tags and covered area
    const nt = ni / 3, tag = new Int16Array(nt).fill(-1), hx = size[0] * H, hy = size[1] * H, hz = size[2] * H, he = [hx, hy, hz];
    for (let t = 0; t < nt; t++) {
      const i0 = ind[t * 3] * 3, i1 = ind[t * 3 + 1] * 3, i2 = ind[t * 3 + 2] * 3;
      const ex = pos[i1] - pos[i0], ey = pos[i1 + 1] - pos[i0 + 1], ez = pos[i1 + 2] - pos[i0 + 2];
      const fx = pos[i2] - pos[i0], fy = pos[i2 + 1] - pos[i0 + 1], fz = pos[i2 + 2] - pos[i0 + 2];
      const cx = ey * fz - ez * fy, cy = ez * fx - ex * fz, cz = ex * fy - ey * fx, len = Math.hypot(cx, cy, cz);
      if (len < 1e-9) continue;
      const n = [cx / len, cy / len, cz / len], ctr = [(pos[i0] + pos[i1] + pos[i2]) / 3, (pos[i0 + 1] + pos[i1 + 1] + pos[i2 + 1]) / 3, (pos[i0 + 2] + pos[i1 + 2] + pos[i2 + 2]) / 3];
      // the triangle hugs a footprint face (all corners within SLAB of it): face detail. Near several faces
      // (edges, corners) it belongs to the one it faces, if it clearly faces one.
      let face = -1, nearN = 0, best = 0.9;
      for (let f = 0; f < 6; f++) {
        const ax = f >> 1, sgn = f & 1 ? -1 : 1;
        const d = Math.max(he[ax] - sgn * pos[i0 + ax], he[ax] - sgn * pos[i1 + ax], he[ax] - sgn * pos[i2 + ax]);
        if (d >= SLAB) continue;
        nearN++;
        if (n[ax] * sgn > best) { best = n[ax] * sgn; face = f; }
        if (nearN === 1 && face < 0) face = f + 8;
      }
      if (face >= 8) face = nearN === 1 ? face - 8 : -1;
      if (face < 0) continue;
      const ax = face >> 1, sgn = face & 1 ? -1 : 1;
      const cell = [0, 1, 2].map(b => b === ax ? (sgn > 0 ? size[b] - 1 : 0) : Math.max(0, Math.min(size[b] - 1, Math.floor((ctr[b] + he[b]) / CELL))));
      const ci = cell[0] + size[0] * (cell[1] + size[1] * cell[2]);
      tag[t] = ci * 6 + face;
      if (OPAQUE.has(slot) && n[ax] * sgn > 0.985 && Math.abs(ctr[ax] - sgn * he[ax]) < 0.03) area[ci * 6 + face] += len / 2;
    }
    slots[slot] = { pos, nor, uv, boxed, col: hasCol ? col : null, pg, ind, tag, nv, ni };
    verts += nv;
  }
  const cover = new Uint8Array(ncell);
  for (let i = 0; i < ncell * 6; i++) if (def.solid || area[i] >= COVER * CELL * CELL) cover[Math.floor(i / 6)] |= 1 << (i % 6);
  if (box.isEmpty()) box.set(new THREE.Vector3(-0.7, -0.7, -0.7), new THREE.Vector3(0.7, 0.7, 0.7));
  c = { slots, box, verts, cover };
  cache.set(ck, c);
  return c;
}
export const isCached = id => cache.has(id);
const H = CELL / 2;

// ---------- shared materials ----------
let proxyMat = null;
const proxyMaterial = () => proxyMat ||= new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.55, roughness: 0.55 });
const SLOT_TINT = { metal: '#8a929c', dark: '#30353f', trim: '#b8923f', glass: '#1a3a55', glow: '#cfe8ff', decal: '#8a929c' };

const _c = new THREE.Color();
/**
 * Merged, chunked mesh of a laid-out ship. items: layout items; alive: boolean array (null = all);
 * offset: metres subtracted from every part centre (the centre of mass).
 * Faces pressed flush against a neighbour's covering face are dropped, and parts enclosed on every side
 * are skipped; both come back when the neighbour is destroyed.
 * opts: { lod: bool (far proxy, default true), sliced: bool (build chunks over frames), cull: bool (default true) }
 */
export class ShipMesh {
  constructor(L, alive, offset, opts = {}) {
    this.L = L; this.alive = alive; this.offset = offset.clone();
    this.opts = opts;
    this.cull = opts.cull !== false;
    this.live = !!opts.live;
    this.group = new THREE.Group();
    this.detail = new THREE.Group();
    this.chunks = new Map(); // chunk key -> { items: [], meshes: {slot: Mesh}, ranges: Map(item -> [{slot,start,count}]) }
    this.itemChunk = new Int32Array(L.items.length);
    const lo = [Infinity, Infinity, Infinity];
    for (const it of L.items) for (let a = 0; a < 3; a++) lo[a] = Math.min(lo[a], it.anchor[a]);
    for (const it of L.items) {
      const ck = chunkOf(it.ctr, lo);
      this.itemChunk[it.i] = ck;
      let ch = this.chunks.get(ck);
      if (!ch) { ch = { key: ck, items: [], meshes: {}, ranges: new Map(), dirty: true, building: null }; this.chunks.set(ck, ch); }
      ch.items.push(it.i);
    }
    // ship cell -> mask of ship-space faces covered by the part in that cell
    this.cover = new Map();
    if (this.cull) for (const it of L.items) {
      const g = partGeo(it.def, this.live), s = it.def.size;
      for (let k = 0; k < s[2]; k++) for (let j = 0; j < s[1]; j++) for (let i = 0; i < s[0]; i++) {
        const m = g.cover[i + s[0] * (j + s[1] * k)];
        if (!m) continue;
        const c = localCell(i, j, k, s, it.r, it.anchor, it.rs), ck = key(...c);
        let w = this.cover.get(ck) || 0;
        for (let f = 0; f < 6; f++) if (m & (1 << f)) w |= 1 << faceIndex(rot(FACE_DIRS[f], it.r));
        this.cover.set(ck, w);
      }
    }
    this.pendingChunks = 0;
    this.disposed = false;
    if (opts.lod !== false) {
      this.proxy = new THREE.Mesh(new THREE.BufferGeometry(), proxyMaterial());
      this.proxyRanges = new Int32Array(L.items.length * 2).fill(-1);
      this.lod = new THREE.LOD();
      this.lod.addLevel(this.detail, 0);
      this.lod.addLevel(this.proxy, opts.lodDistance || 320);
      this.group.add(this.lod);
    } else this.group.add(this.detail);
    const total = L.items.reduce((a, it) => a + partGeo(it.def, this.live).verts, 0);
    if (opts.sliced && total > 40000) {
      // first the proxy, which stands in for the detail level until every chunk exists
      this.pendingChunks = this.chunks.size;
      const order = [...this.chunks.values()];
      let proxied = !this.proxy;
      this.cancel = addJob(() => {
        if (this.disposed) return true;
        if (!proxied) {
          proxied = true;
          this.buildProxy();
          this.standIn = new THREE.Mesh(this.proxy.geometry, proxyMaterial());
          this.detail.add(this.standIn);
          if (timeLeft() <= 0) return false;
        }
        while (order.length && timeLeft() > 0) {
          if (this.stepChunk(order[0])) { order.shift(); this.pendingChunks--; }
        }
        if (!order.length) { this.finishSliced(); return true; }
        return false;
      });
    } else {
      if (this.proxy) this.buildProxy();
      for (const ch of this.chunks.values()) this.buildChunk(ch);
    }
  }
  get ready() { return this.pendingChunks === 0; }
  finishSliced() {
    if (this.standIn) { this.detail.remove(this.standIn); this.standIn = null; }
    this.opts.onReady?.();
  }
  isAlive(i) { return !this.alive || this.alive[i]; }
  // Per local cell: mask of local faces pressed against a live neighbour's covering face.
  culled(it) {
    if (!this.cull) return null;
    const L = this.L, s = it.def.size, out = new Uint8Array(s[0] * s[1] * s[2]);
    let any = false;
    for (let k = 0; k < s[2]; k++) for (let j = 0; j < s[1]; j++) for (let i = 0; i < s[0]; i++) {
      const c = localCell(i, j, k, s, it.r, it.anchor, it.rs);
      let m = 0;
      for (let f = 0; f < 6; f++) {
        const d = rot(FACE_DIRS[f], it.r), nk = key(c[0] + d[0], c[1] + d[1], c[2] + d[2]);
        const n = L.occ.get(nk);
        if (n === undefined || n === it.i || !this.isAlive(n)) continue;
        if ((this.cover.get(nk) || 0) & (1 << (faceIndex(d) ^ 1))) m |= 1 << f;
      }
      if (m) { out[i + s[0] * (j + s[1] * k)] = m; any = true; }
    }
    return any ? out : null;
  }
  // Every exterior face covered: nothing of this part can be seen.
  hidden(it, cm) {
    if (!cm) return false;
    const s = it.def.size;
    for (let k = 0; k < s[2]; k++) for (let j = 0; j < s[1]; j++) for (let i = 0; i < s[0]; i++) {
      const m = cm[i + s[0] * (j + s[1] * k)];
      for (let f = 0; f < 6; f++) {
        const a = f >> 1, p = f & 1 ? 0 : 1, idx = [i, j, k];
        if ((p && idx[a] !== s[a] - 1) || (!p && idx[a] !== 0)) continue; // interior face of a multi-cell part
        if (!(m & (1 << f))) return false;
      }
    }
    return true;
  }
  buildChunk(ch) { ch.building = null; while (!this.stepChunk(ch)); }
  // Incremental chunk build: plan, then write parts while the job budget lasts, then swap meshes in.
  stepChunk(ch) {
    const L = this.L;
    if (!ch.building) ch.building = { plan: [], per: {}, k: 0, bufs: null, n: 0, ranges: new Map() };
    const b = ch.building;
    // plan: which parts and triangles survive culling, a slice at a time
    while (!b.bufs) {
      if (b.k >= ch.items.length) {
        b.bufs = {};
        for (const [s, p] of Object.entries(b.per)) {
          b.bufs[s] = { pos: new Float32Array(p.nv * 3), nor: new Float32Array(p.nv * 3), uv: new Float32Array(p.nv * 2), col: p.col ? new Float32Array(p.nv * 3) : null,
            ind: p.nv > 65535 ? new Uint32Array(p.ni) : new Uint16Array(p.ni), vo: 0, io: 0 };
        }
        break;
      }
      const i = ch.items[b.k++];
      if ((b.k & 31) === 0 && timeLeft() <= 0) { b.k--; return false; }
      if (!this.isAlive(i)) continue;
      const it = L.items[i], cm = this.culled(it);
      if (this.hidden(it, cm)) continue;
      const g = partGeo(it.def, this.live);
      const slots = [];
      for (const s of Object.keys(g.slots)) {
        const src = g.slots[s];
        let ni = src.ni;
        if (cm) { ni = 0; for (let t = 0; t < src.tag.length; t++) { const tg = src.tag[t]; if (tg < 0 || !(cm[(tg / 6) | 0] & (1 << (tg % 6)))) ni += 3; } }
        if (!ni) continue;
        const p = b.per[s] ||= { nv: 0, ni: 0, col: false };
        p.nv += src.nv; p.ni += ni; p.col ||= !!src.col;
        slots.push({ s, ni });
      }
      b.plan.push({ i, cm, slots });
    }
    while (b.n < b.plan.length) {
      this.writePart(b.plan[b.n++], b);
      if ((b.n & 15) === 0 && timeLeft() <= 0) return false;
    }
    for (const m of Object.values(ch.meshes)) { this.detail.remove(m); m.geometry.dispose(); }
    ch.meshes = {}; ch.ranges = b.ranges; ch.dirty = false; ch.building = null;
    const mats = getSlotMaterials();
    for (const [s, bf] of Object.entries(b.bufs)) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(bf.pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(bf.nor, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(bf.uv, 2));
      if (bf.col) g.setAttribute('color', new THREE.BufferAttribute(bf.col, 3));
      g.setIndex(new THREE.BufferAttribute(bf.ind, 1));
      g.computeBoundingSphere(); g.computeBoundingBox();
      const mesh = new THREE.Mesh(g, mats[s] || mats.metal);
      mesh.matrixAutoUpdate = false;
      ch.meshes[s] = mesh;
      this.detail.add(mesh);
    }
    return true;
  }
  writePart({ i, cm, slots }, b) {
    const it = this.L.items[i], g = partGeo(it.def, this.live);
    const m = RM[it.r], dx = it.ctr[0] * CELL, dy = it.ctr[1] * CELL, dz = it.ctr[2] * CELL;
    const tx = dx - this.offset.x, ty = dy - this.offset.y, tz = dz - this.offset.z;
    const pc = paintCols[it.paint] || paintCols[0];
    const rr = [];
    for (const { s } of slots) {
      const src = g.slots[s], bf = b.bufs[s], vo = bf.vo;
      const sp = src.pos, sn = src.nor, su = src.uv, pos = bf.pos, nor = bf.nor, uv = bf.uv;
      for (let v = 0; v < src.nv; v++) {
        const x = sp[v * 3], y = sp[v * 3 + 1], z = sp[v * 3 + 2], o = (vo + v) * 3;
        const px = m[0] * x + m[1] * y + m[2] * z, py = m[3] * x + m[4] * y + m[5] * z, pz = m[6] * x + m[7] * y + m[8] * z;
        pos[o] = px + tx; pos[o + 1] = py + ty; pos[o + 2] = pz + tz;
        const a = sn[v * 3], bb = sn[v * 3 + 1], c = sn[v * 3 + 2];
        const nx = m[0] * a + m[1] * bb + m[2] * c, ny = m[3] * a + m[4] * bb + m[5] * c, nz = m[6] * a + m[7] * bb + m[8] * c;
        nor[o] = nx; nor[o + 1] = ny; nor[o + 2] = nz;
        if (src.boxed[v]) { // ship-space box projection, offset half a cell so tiles meet on cell edges
          const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz), X = px + dx + H, Y = py + dy + H, Z = pz + dz + H;
          if (ax >= ay && ax >= az) { uv[(vo + v) * 2] = Z * UVS; uv[(vo + v) * 2 + 1] = Y * UVS; }
          else if (ay >= az) { uv[(vo + v) * 2] = X * UVS; uv[(vo + v) * 2 + 1] = Z * UVS; }
          else { uv[(vo + v) * 2] = X * UVS; uv[(vo + v) * 2 + 1] = Y * UVS; }
        } else { uv[(vo + v) * 2] = su[v * 2]; uv[(vo + v) * 2 + 1] = su[v * 2 + 1]; }
      }
      if (bf.col) {
        const col = bf.col;
        for (let v = 0; v < src.nv; v++) {
          const o = (vo + v) * 3;
          if (!src.col) { col[o] = col[o + 1] = col[o + 2] = 1; continue; }
          let r = src.col[v * 3], gg = src.col[v * 3 + 1], bl = src.col[v * 3 + 2];
          if (s === 'paint') { r *= pc.body.r; gg *= pc.body.g; bl *= pc.body.b; }
          else if (src.pg[v]) { r = pc.glow.r; gg = pc.glow.g; bl = pc.glow.b; }
          col[o] = r; col[o + 1] = gg; col[o + 2] = bl;
        }
      }
      const ind = bf.ind;
      if (!cm) { for (let k = 0; k < src.ni; k++) ind[bf.io + k] = src.ind[k] + vo; bf.io += src.ni; }
      else for (let t = 0; t < src.tag.length; t++) {
        const tg = src.tag[t];
        if (tg >= 0 && (cm[(tg / 6) | 0] & (1 << (tg % 6)))) continue;
        ind[bf.io++] = src.ind[t * 3] + vo; ind[bf.io++] = src.ind[t * 3 + 1] + vo; ind[bf.io++] = src.ind[t * 3 + 2] + vo;
      }
      rr.push({ slot: s, start: vo, count: src.nv, cx: tx, cy: ty, cz: tz });
      bf.vo += src.nv;
    }
    b.ranges.set(i, rr);
  }
  // Far LOD: one box per visible part, one draw call for the whole ship.
  buildProxy() {
    const L = this.L, vis = L.items.filter(it => this.isAlive(it.i) && !this.hidden(it, this.culled(it)));
    const pos = new Float32Array(vis.length * 72), nor = new Float32Array(vis.length * 72), col = new Float32Array(vis.length * 72);
    const ind = vis.length * 24 > 65535 ? new Uint32Array(vis.length * 36) : new Uint16Array(vis.length * 36);
    const base = new THREE.BoxGeometry(1, 1, 1), bp = base.attributes.position.array, bn = base.attributes.normal.array, bi = base.index.array;
    const bb = new THREE.Box3(), m4 = new THREE.Matrix4(), ctr = new THREE.Vector3(), size = new THREE.Vector3();
    this.proxyRanges.fill(-1);
    vis.forEach((it, n) => {
      const g = partGeo(it.def, this.live);
      const rm = RM[it.r];
      m4.set(rm[0], rm[1], rm[2], 0, rm[3], rm[4], rm[5], 0, rm[6], rm[7], rm[8], 0, 0, 0, 0, 1);
      bb.copy(g.box).applyMatrix4(m4);
      bb.getCenter(ctr); bb.getSize(size);
      ctr.x += it.ctr[0] * CELL - this.offset.x; ctr.y += it.ctr[1] * CELL - this.offset.y; ctr.z += it.ctr[2] * CELL - this.offset.z;
      _c.set(it.def.paintable ? PAINTS[it.paint]?.body || PAINTS[0].body : dominantTint(g));
      for (let v = 0; v < 24; v++) {
        const o = (n * 24 + v) * 3;
        pos[o] = bp[v * 3] * size.x + ctr.x; pos[o + 1] = bp[v * 3 + 1] * size.y + ctr.y; pos[o + 2] = bp[v * 3 + 2] * size.z + ctr.z;
        nor[o] = bn[v * 3]; nor[o + 1] = bn[v * 3 + 1]; nor[o + 2] = bn[v * 3 + 2];
        col[o] = _c.r; col[o + 1] = _c.g; col[o + 2] = _c.b;
      }
      for (let k = 0; k < 36; k++) ind[n * 36 + k] = bi[k] + n * 24;
      this.proxyRanges[it.i * 2] = n * 24; this.proxyRanges[it.i * 2 + 1] = 24;
    });
    base.dispose();
    const g = this.proxy.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(new THREE.BufferAttribute(ind, 1));
    g.computeBoundingSphere();
  }
  // Part i died or detached: hide it at once, then rebuild (over frames) the chunks of neighbours whose
  // faces it was covering.
  kill(i) {
    const ck = this.itemChunk[i], ch = this.chunks.get(ck);
    if (ch) for (const r of ch.ranges.get(i) || []) collapse(ch.meshes[r.slot], r.start, r.count, r.cx, r.cy, r.cz);
    if (this.proxy && this.proxyRanges[i * 2] >= 0) {
      const p = this.proxy.geometry.attributes.position, s = this.proxyRanges[i * 2];
      collapse(this.proxy, s, 24, p.array[s * 3], p.array[s * 3 + 1], p.array[s * 3 + 2]);
    }
    if (!this.cull) return;
    const L = this.L, it = L.items[i], dirty = new Set();
    for (const k of it.cells) {
      const mask = this.cover.get(k) || 0;
      if (!mask) continue;
      const x = (k & 127) - 64, y = ((k >> 7) & 127) - 64, z = ((k >> 14) & 127) - 64;
      for (let f = 0; f < 6; f++) {
        if (!(mask & (1 << f))) continue;
        const d = FACE_DIRS[f], j = L.occ.get(key(x + d[0], y + d[1], z + d[2]));
        if (j === undefined || j === i || !this.isAlive(j)) continue;
        dirty.add(this.chunks.get(this.itemChunk[j]));
      }
    }
    if (!dirty.size) return;
    for (const c of dirty) { c.dirty = true; c.building = null; }
    this.proxyDirty = true;
    if (this.rebuildJob) return;
    this.rebuildJob = true;
    addJob(() => {
      if (this.disposed) return true;
      while (timeLeft() > 0) {
        const c = [...this.chunks.values()].find(x => x.dirty);
        if (c) { this.stepChunk(c); continue; }
        if (this.proxyDirty && this.proxy) { this.proxyDirty = false; this.buildProxy(); }
        this.rebuildJob = false;
        return true;
      }
      return false;
    });
  }
  rebuildAll() {
    for (const ch of this.chunks.values()) this.buildChunk(ch);
    if (this.proxy) this.buildProxy();
  }
  drawCalls() { let n = 0; for (const ch of this.chunks.values()) n += Object.keys(ch.meshes).length; return n; }
  dispose() {
    this.disposed = true; this.cancel?.();
    for (const ch of this.chunks.values()) for (const m of Object.values(ch.meshes)) m.geometry.dispose();
    this.proxy?.geometry.dispose();
    this.group.removeFromParent();
  }
}
function dominantTint(g) {
  if (!g) return '#7a828c';
  let best = 'metal', n = -1;
  for (const [s, v] of Object.entries(g.slots)) if (s !== 'glow' && s !== 'decal' && v.nv > n) { n = v.nv; best = s; }
  return SLOT_TINT[best] || '#7a828c';
}
function collapse(mesh, start, count, x, y, z) {
  if (!mesh) return;
  const p = mesh.geometry.attributes.position;
  for (let v = start; v < start + count; v++) { p.array[v * 3] = x; p.array[v * 3 + 1] = y; p.array[v * 3 + 2] = z; }
  p.addUpdateRange(start * 3, count * 3);
  p.needsUpdate = true;
}

/** Merged geometry (one mesh per slot) for a list of layout items, centred at `offset` (metres). */
export function itemsGroup(L, indices, offset, paintOverride) {
  const fake = { items: indices.map((i, n) => ({ ...L.items[i], i: n, paint: paintOverride ?? L.items[i].paint })), occ: new Map() };
  return new ShipMesh(fake, null, offset, { lod: false, cull: false });
}
// Layout-like items for raw design entries [{id, c, r, p}] (no attachment analysis).
export function looseItems(list) {
  const items = [];
  for (const p of list) {
    const def = getPart(p.id);
    if (!def) continue;
    const rs = rotSize(def.size, p.r);
    items.push({ i: items.length, def, id: p.id, anchor: p.c, r: p.r, rs, ctr: centerOf(p.c, rs), cells: [], paint: p.p | 0 });
  }
  return { items, occ: new Map() };
}
/** Editor mesh for raw design entries, no culling, no LOD. */
export function partsMesh(list, offset = new THREE.Vector3()) {
  return new ShipMesh(looseItems(list), null, offset, { lod: false, cull: false });
}
/** One geometry (position + normal) for every slot of the listed parts: ghosts and highlights. */
export function ghostGeometry(list, offset = [0, 0, 0]) {
  const L = looseItems(list);
  let nv = 0, ni = 0;
  for (const it of L.items) for (const sl of Object.values(partGeo(it.def).slots)) { nv += sl.nv; ni += sl.ni; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), ind = new Uint32Array(ni);
  let vo = 0, io = 0;
  for (const it of L.items) {
    const m = RM[it.r], tx = it.ctr[0] * CELL - offset[0], ty = it.ctr[1] * CELL - offset[1], tz = it.ctr[2] * CELL - offset[2];
    for (const sl of Object.values(partGeo(it.def).slots)) {
      for (let v = 0; v < sl.nv; v++) {
        const x = sl.pos[v * 3], y = sl.pos[v * 3 + 1], z = sl.pos[v * 3 + 2], o = (vo + v) * 3;
        pos[o] = m[0] * x + m[1] * y + m[2] * z + tx; pos[o + 1] = m[3] * x + m[4] * y + m[5] * z + ty; pos[o + 2] = m[6] * x + m[7] * y + m[8] * z + tz;
        const a = sl.nor[v * 3], b = sl.nor[v * 3 + 1], c = sl.nor[v * 3 + 2];
        nor[o] = m[0] * a + m[1] * b + m[2] * c; nor[o + 1] = m[3] * a + m[4] * b + m[5] * c; nor[o + 2] = m[6] * a + m[7] * b + m[8] * c;
      }
      for (let k = 0; k < sl.ni; k++) ind[io + k] = sl.ind[k] + vo;
      vo += sl.nv; io += sl.ni;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(new THREE.BufferAttribute(ind, 1));
  g.computeBoundingSphere();
  return g;
}

// ---------- thruster flames ----------
const FLAME_VS = ['#include <begin_vertex>', '#include <begin_vertex>\nvec3 fRel = transformed - flameO;\ntransformed = flameO + fRel + flameD * (dot(fRel, flameD) * (uFlame - 1.0));'];
let flameBase = null;
/** One mesh holding a flame per mount ({pos: Vector3, dir: Vector3, size}); returns { mesh, proxy, dispose }. */
export function makeFlames(list, proxy = new THREE.Object3D()) {
  if (!list.length) return null;
  flameBase ||= new THREE.MeshBasicMaterial({ color: new THREE.Color('#6fd0ff').multiplyScalar(0.9), transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const geos = [], up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion();
  for (const f of list) {
    const s = f.size || 1;
    // wide end at the nozzle (origin), tip along +Y, then aimed along the exhaust
    const g = new THREE.ConeGeometry(0.38 * CELL * s, 2.7 * CELL * s, 14, 1, true).translate(0, 1.35 * CELL * s, 0);
    q.setFromUnitVectors(up, f.dir);
    g.applyQuaternion(q).translate(f.pos.x, f.pos.y, f.pos.z);
    const n = g.attributes.position.count;
    g.setAttribute('flameO', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => [f.pos.x, f.pos.y, f.pos.z][i % 3]), 3));
    g.setAttribute('flameD', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => [f.dir.x, f.dir.y, f.dir.z][i % 3]), 3));
    g.deleteAttribute('uv');
    geos.push(g.index ? g.toNonIndexed() : g);
    g.dispose();
  }
  const geo = mergeSimple(geos);
  const mat = flameBase.clone();
  const u = { value: 1 };
  mat.onBeforeCompile = sh => { sh.uniforms.uFlame = u; sh.vertexShader = 'attribute vec3 flameO;\nattribute vec3 flameD;\nuniform float uFlame;\n' + sh.vertexShader.replace(...FLAME_VS); };
  mat.customProgramCacheKey = () => 'shipFlame2';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.onBeforeRender = () => { u.value = proxy.scale.z; };
  mesh.frustumCulled = false;
  return { mesh, proxy, dispose() { geo.dispose(); mat.dispose(); } };
}
function mergeSimple(geos) {
  const names = Object.keys(geos[0].attributes);
  const out = new THREE.BufferGeometry();
  for (const n of names) {
    const item = geos[0].attributes[n].itemSize;
    const total = geos.reduce((a, g) => a + g.attributes[n].array.length, 0);
    const arr = new Float32Array(total); let o = 0;
    for (const g of geos) { arr.set(g.attributes[n].array, o); o += g.attributes[n].array.length; g.dispose(); }
    out.setAttribute(n, new THREE.BufferAttribute(arr, item));
  }
  return out;
}
