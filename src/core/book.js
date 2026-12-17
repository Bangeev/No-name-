// Blueprint book: named designs saved in this browser, with thumbnails.
import { decodeBlueprint, encodeDesign } from './blueprint.js';

const KEY = 'starforge-book-v1';
const MAX = 40;
const clean = s => String(s || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 32);

export function loadBook() {
  let raw;
  try { raw = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { raw = []; }
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const e of raw.slice(0, MAX)) {
    if (!e || typeof e !== 'object') continue;
    const d = decodeBlueprint(e.bp);
    if (!d || !d.design.length) continue;
    out.push({ id: String(e.id || '').slice(0, 24) || Math.random().toString(36).slice(2), name: clean(e.name) || 'Untitled', bp: e.bp,
      thumb: typeof e.thumb === 'string' && e.thumb.startsWith('data:image/') && e.thumb.length < 60000 ? e.thumb : '',
      parts: d.design.length, t: +e.t || 0 });
  }
  return out;
}
function store(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); return true; }
  catch { // quota: drop thumbnails of the oldest entries and retry once
    try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX).map((e, i) => i > 8 ? { ...e, thumb: '' } : e))); return true; } catch { return false; }
  }
}
/** Saves (or replaces by name) a design. Returns the updated list, or null if storage failed. */
export function saveDesign(name, design, thumb) {
  const list = loadBook();
  const nm = clean(name) || 'Untitled';
  const entry = { id: Math.random().toString(36).slice(2, 10), name: nm, bp: encodeDesign(design, nm), thumb: thumb || '', parts: design.length, t: Date.now() };
  const i = list.findIndex(e => e.name.toLowerCase() === nm.toLowerCase());
  if (i >= 0) list.splice(i, 1);
  list.unshift(entry);
  return store(list) ? list : null;
}
export function deleteDesign(id) {
  const list = loadBook().filter(e => e.id !== id);
  store(list);
  return list;
}
