// Blueprint formats. v2 is compact and versioned:
//   { v: 2, n?: name, ids: [partId...], d: base64 records }
// Each 8-byte record: id index (2 bytes), x+64, y+64, z+64, rotation, paint, run. A run repeats the part
// along +X by its rotated width, so rows of blocks cost one record. v1 (voxel cubes) still loads.
// Every decoder here takes untrusted input (peers, pasted codes, old saves) and never throws.
import { getPart } from '../parts/api.js';
import { GRID, MAX_PARTS, inGrid, rotSize, key, turn, rot } from './grid.js';
import { PAINTS } from './mesh.js';

const ID_RE = /^[a-z0-9-]{1,24}$/;
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const MAX_TEXT = 400000;

function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(s) {
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const cleanName = n => typeof n === 'string' ? n.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 32) : '';

/** design: [{id, c:[x,y,z], r, p}] -> v2 blueprint object. */
export function encodeDesign(design, name) {
  const ids = [], idx = new Map();
  for (const p of design) if (!idx.has(p.id)) { idx.set(p.id, ids.length); ids.push(p.id); }
  const sorted = design.map(p => ({ ...p, k: idx.get(p.id) })).sort((a, b) =>
    a.k - b.k || a.r - b.r || (a.p | 0) - (b.p | 0) || a.c[1] - b.c[1] || a.c[2] - b.c[2] || a.c[0] - b.c[0]);
  const recs = [];
  for (const p of sorted) {
    const last = recs[recs.length - 1];
    if (last && last.k === p.k && last.r === p.r && last.p === (p.p | 0) && last.c[1] === p.c[1] && last.c[2] === p.c[2] && last.run < 255 &&
      p.c[0] === last.c[0] + last.w * last.run) { last.run++; continue; }
    const def = getPart(p.id), w = def ? rotSize(def.size, p.r)[0] : 1;
    recs.push({ k: p.k, c: p.c, r: p.r, p: p.p | 0, run: 1, w });
  }
  const bytes = new Uint8Array(recs.length * 8);
  recs.forEach((r, i) => bytes.set([r.k >> 8, r.k & 255, r.c[0] + 64, r.c[1] + 64, r.c[2] + 64, r.r, r.p, r.run], i * 8));
  const out = { v: 2, ids, d: toB64(bytes) };
  const nm = cleanName(name);
  if (nm) out.n = nm;
  return out;
}

/**
 * Untrusted blueprint (v2 or v1 object, JSON string, or share code) -> { design, name, unknown } or null.
 * Unknown part ids are skipped and counted; geometry is not validated here (see layout.validateDesign).
 */
export function decodeBlueprint(raw) {
  try {
    if (typeof raw === 'string') {
      if (raw.length > MAX_TEXT) return null;
      const t = raw.trim();
      if (/^SF2:/i.test(t)) return decodeShareCode(t);
      raw = JSON.parse(t);
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (raw.v === 1) return migrateV1(raw);
    if (raw.v !== 2) return null;
    const ids = raw.ids, d = raw.d;
    if (!Array.isArray(ids) || ids.length > 4096 || typeof d !== 'string' || d.length > MAX_TEXT || !B64_RE.test(d)) return null;
    if (!ids.every(s => typeof s === 'string' && ID_RE.test(s))) return null;
    const bytes = fromB64(d);
    if (bytes.length % 8) return null;
    const design = [];
    let unknown = 0;
    for (let i = 0; i < bytes.length; i += 8) {
      const k = (bytes[i] << 8) | bytes[i + 1], x = bytes[i + 2] - 64, y = bytes[i + 3] - 64, z = bytes[i + 4] - 64, r = bytes[i + 5], p = bytes[i + 6], run = bytes[i + 7];
      if (k >= ids.length || r > 23 || run < 1) return null;
      const def = getPart(ids[k]);
      if (!def) { unknown += run; continue; }
      const w = rotSize(def.size, r)[0];
      for (let n = 0; n < run; n++) {
        const c = [x + w * n, y, z];
        if (!inGrid(...c)) return null;
        design.push({ id: def.id, c, r, p: p < PAINTS.length ? p : 0 });
        if (design.length > MAX_PARTS) return null;
      }
    }
    return { design, name: cleanName(raw.n), unknown };
  } catch { return null; }
}

// ---------- share codes ----------
const b64url = s => s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = s => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return s; };
export function shareCode(design, name) {
  const bp = encodeDesign(design, name);
  const nameBytes = new TextEncoder().encode(bp.n || '');
  const head = JSON.stringify(bp.ids);
  const headBytes = new TextEncoder().encode(head);
  const data = fromB64(bp.d);
  // [1 byte name len][name][2 bytes ids len][ids json][records]
  const out = new Uint8Array(1 + nameBytes.length + 2 + headBytes.length + data.length);
  let o = 0;
  out[o++] = nameBytes.length; out.set(nameBytes, o); o += nameBytes.length;
  out[o++] = headBytes.length >> 8; out[o++] = headBytes.length & 255; out.set(headBytes, o); o += headBytes.length;
  out.set(data, o);
  return 'SF2:' + b64url(toB64(out));
}
export function decodeShareCode(text) {
  try {
    const t = String(text).replace(/\s+/g, '');
    if (t.length > MAX_TEXT || !/^SF2:[A-Za-z0-9_-]+$/i.test(t)) return null;
    const bytes = fromB64(unb64url(t.slice(4)));
    let o = 0;
    const nl = bytes[o++]; if (nl > 128 || o + nl > bytes.length) return null;
    const name = new TextDecoder().decode(bytes.subarray(o, o + nl)); o += nl;
    const hl = (bytes[o] << 8) | bytes[o + 1]; o += 2;
    if (o + hl > bytes.length) return null;
    const ids = JSON.parse(new TextDecoder().decode(bytes.subarray(o, o + hl))); o += hl;
    return decodeBlueprint({ v: 2, n: name, ids, d: toB64(bytes.subarray(o)) });
  } catch { return null; }
}

// ---------- v1 voxel migration ----------
const V1 = { c: 'core-cockpit', h: 'core-cube', a: 'core-armor', t: 'core-thruster', g: 'core-cargo', l: 'core-mining-laser', s: 'core-shield', f: 'core-fin', n: 'core-light' };
const DIRS = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, -1], [0, 0, 1]];
const rotFor = (from, to) => { for (let r = 0; r < 24; r++) { const v = rot(from, r); if (v[0] === to[0] && v[1] === to[1] && v[2] === to[2]) return r; } return 0; };
export function migrateV1(raw) {
  const s = raw && raw.b;
  if (typeof s !== 'string' || !s.length || s.length % 5 || s.length > 320 * 5) return null;
  const m = new Map();
  const d36 = c => /^[0-9a-z]$/.test(c) ? parseInt(c, 36) : -99;
  for (let i = 0; i < s.length; i += 5) {
    const x = d36(s[i]) - 7, y = d36(s[i + 1]) - 4, z = d36(s[i + 2]) - 10, t = s[i + 3], p = d36(s[i + 4]);
    if (x < -7 || x > 7 || y < -4 || y > 4 || z < -10 || z > 10 || !V1[t] || !(p >= 0 && p < 6)) return null;
    const k = key(x, y, z);
    if (!m.has(k)) m.set(k, { x, y, z, t, p });
  }
  const has = (x, y, z) => m.has(key(x, y, z));
  const design = [];
  for (const b of m.values()) {
    let r = 0;
    if (b.t === 'f') {
      const vertical = !has(b.x + 1, b.y, b.z) && !has(b.x - 1, b.y, b.z) && (has(b.x, b.y - 1, b.z) || has(b.x, b.y + 1, b.z));
      if (vertical) r = rotFor([1, 0, 0], has(b.x, b.y - 1, b.z) ? [0, 1, 0] : [0, -1, 0]);
      else if (b.x < 0 || (!has(b.x - 1, b.y, b.z) && has(b.x + 1, b.y, b.z))) r = turn(turn(0, 'roll'), 'roll');
    } else if (b.t === 'n') {
      const d = DIRS.find(([dx, dy, dz]) => has(b.x + dx, b.y + dy, b.z + dz)) || [0, -1, 0];
      r = rotFor([0, -1, 0], d);
    } else if (b.t === 's') {
      const d = DIRS.find(([dx, dy, dz]) => !has(b.x + dx, b.y + dy, b.z + dz)) || [0, 1, 0];
      r = rotFor([0, 1, 0], d);
    }
    design.push({ id: V1[b.t], c: [b.x, b.y, b.z], r, p: b.p });
  }
  return { design, name: '', unknown: 0, migrated: true };
}
export { GRID };
