// Shared graphics-quality contract. Every system reads from here so effects can scale
// from phones to desktop GPUs. Tiers: 0 low, 1 medium, 2 high, 3 ultra.
export const TIERS = ['low', 'medium', 'high', 'ultra'];
const KEY = 'starforge-quality';

export const isTouch = typeof window !== 'undefined' &&
  (matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0) && !matchMedia('(pointer: fine)').matches;

function autoTier() {
  if (isTouch) return 1;
  const cores = navigator.hardwareConcurrency || 4;
  return cores >= 8 ? 3 : 2;
}

function load() {
  try { const v = localStorage.getItem(KEY); if (v !== null && TIERS[+v]) return +v; } catch {}
  return null;
}

const listeners = new Set();
export const quality = {
  level: load() ?? autoTier(),
  auto: load() === null,      // true while the tier was chosen automatically
  get tier() { return TIERS[this.level]; },
  isTouch,
  // Renderer pixel ratio cap for the current tier (dynamic resolution may scale below it).
  get maxPixelRatio() { return [1, 1.25, 1.75, 2][this.level]; },
  set(level, { persist = true } = {}) {
    level = Math.max(0, Math.min(3, level | 0));
    if (persist) { this.auto = false; try { localStorage.setItem(KEY, String(level)); } catch {} }
    if (level === this.level) return;
    this.level = level;
    listeners.forEach(fn => fn(this));
  },
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
