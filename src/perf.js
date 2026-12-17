// Frame timing, dynamic resolution, automatic tier downgrade, the performance overlay
// (backquote key) and the graphics setting in the controls card.
import { quality, TIERS } from './quality.js';

const MIN_SCALE = 0.6;          // lowest dynamic-resolution factor of the tier's pixel ratio
const STEP = 0.1;               // resolution changes in visible-but-rare steps, never continuously
const HOLD_MS = 2000;           // minimum time between resolution changes
const UP_AFTER_MS = 4000;       // calm time at full speed before trying a step up
const DOWN_AFTER_MS = 6000;     // time pinned at minimum resolution before dropping a tier
const TARGET = 1000 / 60 * 1.2; // aim for 60 fps (120 Hz screens are not chased); below ~40 fps is "slow"

export class Perf {
  constructor(renderer, applyPixelRatio) {
    this.renderer = renderer; this.apply = applyPixelRatio;
    this.log = null;            // benchmarks set this to [] to record [updateMs, renderMs, intervalMs, drawCalls]
    this.last = { u: 0, r: 0, it: 0 };
    this.scale = 1; this.ema = 0;
    this.changedAt = 0; this.calmSince = 0; this.badSince = 0; this.ceiling = 1; this.ceilingUntil = 0; this.upAt = -1e9; this.backoff = 20000;
    this.dyn = !/[?&]fixedres\b/.test(location.search); // dynamic resolution (off with ?fixedres, for tests)
    this.prev = 0; this.hidden = false;
    addEventListener('visibilitychange', () => { this.prev = 0; });
    this.overlay = null; this.ovT = 0; this.frames = 0; this.acc = { u: 0, r: 0 };
    addEventListener('keydown', e => { if (e.code === 'Backquote' && !e.repeat) this.toggleOverlay(); });
  }
  pixelRatio() { return Math.min(devicePixelRatio || 1, quality.maxPixelRatio) * this.scale; }
  setScale(s, now) {
    s = Math.round(Math.max(MIN_SCALE, Math.min(1, s)) * 10) / 10;
    if (s === this.scale) return false;
    this.scale = s; this.changedAt = now; this.calmSince = now;
    this.apply(this.pixelRatio());
    return true;
  }
  // Call once per frame. u: JS ms before render, r: render-submit ms, now: frame start time.
  frame(u, r, now) {
    const it = this.prev ? now - this.prev : 0;
    this.prev = now;
    this.last = { u, r, it };
    if (this.log) this.log.push([u, r, it, this.renderer.info.render.calls]);
    if (this.overlay) this.drawOverlay(u, r, it, now);
    if (!it || it > 250) return; // first frame, tab switch or a debugger pause
    this.ema = this.ema ? this.ema + (it - this.ema) * 0.08 : it;
    if (!this.dyn) return;
    const target = TARGET;
    if (this.ema > target * 1.25) {
      // too slow: step down; with hysteresis so one hitch does not trigger it
      this.calmSince = now;
      if (!this.badSince) this.badSince = now;
      if (now - this.changedAt > HOLD_MS && now - this.badSince > 500) {
        if (this.setScale(this.scale - STEP, now)) {
          // a step up that failed soon after waits twice as long before the next try
          this.backoff = now - this.upAt < 8000 ? Math.min(this.backoff * 2, 160000) : 20000;
          this.ceiling = this.scale + STEP; this.ceilingUntil = now + this.backoff; this.badSince = now;
        }
        else if (quality.auto && quality.level > 0 && now - this.badSince > DOWN_AFTER_MS) {
          quality.set(quality.level - 1, { persist: false });
          this.badSince = 0; this.changedAt = now;
        }
      }
    } else {
      this.badSince = 0;
      if (this.ema > target) this.calmSince = now;
      // fast enough for a while: try one step up, but not straight back into a level that just failed
      const cap = now < this.ceilingUntil ? this.ceiling - STEP : 1;
      if (this.scale < cap - 1e-6 && now - this.calmSince > UP_AFTER_MS && now - this.changedAt > HOLD_MS && this.setScale(this.scale + STEP, now)) this.upAt = now;
    }
  }
  // Tier changed: a choice from the menu starts again at full resolution; an automatic drop keeps the scale.
  tierChanged() {
    if (!quality.auto) { this.scale = 1; this.ceilingUntil = 0; }
    this.changedAt = this.calmSince = performance.now();
    this.apply(this.pixelRatio());
  }
  toggleOverlay() {
    if (this.overlay) { this.overlay.remove(); this.overlay = null; return; }
    const el = this.overlay = document.createElement('div');
    el.id = 'perfOverlay';
    el.style.cssText = 'position:fixed;left:50%;top:64px;transform:translateX(-50%);pointer-events:none;font:600 12px/1.35 ui-monospace,Menlo,Consolas,monospace;color:#cfe8ff;background:rgba(5,8,18,.72);border:1px solid rgba(160,190,255,.25);border-radius:8px;padding:6px 10px;white-space:pre';
    const cv = document.querySelector('canvas'); // right after the canvas: under the menus and dialogs
    if (cv) cv.after(el); else document.body.appendChild(el);
    this.ovT = 0; this.frames = 0; this.acc = { u: 0, r: 0, it: 0, max: 0 };
  }
  drawOverlay(u, r, it, now) {
    const a = this.acc;
    this.frames++; a.u += u; a.r += r; a.it += it; a.max = Math.max(a.max, it);
    if (now - this.ovT < 500) return;
    const n = this.frames || 1, info = this.renderer.info;
    this.overlay.textContent =
      `${(1000 * n / Math.max(1, a.it)).toFixed(0)} fps  ${(a.it / n).toFixed(1)} ms (worst ${a.max.toFixed(0)})\n` +
      `js ${(a.u / n).toFixed(2)} ms  render ${(a.r / n).toFixed(2)} ms\n` +
      `${info.render.calls} draws  ${(info.render.triangles / 1000).toFixed(0)}k tris\n` +
      `${TIERS[quality.level]}${quality.auto ? ' (auto)' : ''}  res ${this.renderer.getPixelRatio().toFixed(2)}x`;
    this.ovT = now; this.frames = 0; this.acc = { u: 0, r: 0, it: 0, max: 0 };
  }
}

// "Graphics: Auto / Low / Medium / High / Ultra" row, added to the controls card.
export function graphicsSetting(card) {
  if (!card) return;
  const row = document.createElement('div');
  row.className = 'row gfx';
  row.style.cssText = 'align-items:center;margin:0 0 14px';
  row.innerHTML = '<span style="color:var(--dim);font-size:14px;margin-right:4px">Graphics</span>' +
    ['Auto', 'Low', 'Medium', 'High', 'Ultra'].map((t, i) => `<button class="ghost" data-q="${i - 1}" style="min-height:34px;padding:4px 10px;font-size:14px">${t}</button>`).join('') +
    '<span style="color:var(--dim);font-size:12px;width:100%">Backquote (`) shows frame rate and draw calls.</span>';
  const sync = () => row.querySelectorAll('button').forEach(b => {
    const q = +b.dataset.q, on = q < 0 ? quality.auto : !quality.auto && q === quality.level;
    b.style.borderColor = on ? 'var(--accent)' : ''; b.style.color = on ? 'var(--accent)' : '';
    if (q === -1) b.textContent = quality.auto ? `Auto (${TIERS[quality.level]})` : 'Auto';
  });
  row.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const q = +b.dataset.q;
    if (q < 0) quality.setAuto(); else quality.set(q);
    sync();
  });
  quality.onChange(sync);
  const before = card.querySelector('.row');
  card.insertBefore(row, before);
  sync();
}
