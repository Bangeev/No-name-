// Shared graphics-quality contract. Every system reads from here so effects can scale
// from phones to desktop GPUs. Tiers: 0 low, 1 medium, 2 high, 3 ultra.
export const TIERS = ['low', 'medium', 'high', 'ultra'];
const KEY = 'starforge-quality';

export const isTouch = typeof window !== 'undefined' &&
  (matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0) && !matchMedia('(pointer: fine)').matches;

// First guess from cheap signals; refined by detect() once a WebGL context exists.
function autoTier() {
  const cores = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 8;
  const px = screen.width * screen.height * (devicePixelRatio || 1) ** 2;
  if (isTouch) return cores <= 4 || mem <= 3 ? 0 : 1;
  if (cores <= 2 || mem <= 2) return 0;
  if (cores <= 4 || mem <= 4) return 1;
  return cores >= 8 && px <= 3840 * 2160 ? 3 : 2;
}
// GPU name heuristics: software rasterizers and old mobile/integrated parts get a lower tier.
function gpuCap(name) {
  const n = name.toLowerCase();
  if (/swiftshader|llvmpipe|softpipe|software|microsoft basic/.test(n)) return 0;
  if (/mali-[2-4]\d{2}\b|mali-t[67]|adreno \(tm\) [2-5]\d{2}\b|powervr|sgx|videocore|intel.*gma/.test(n)) return 0;
  if (/mali|adreno|intel/.test(n)) return 1;
  if (/apple/.test(n)) return isTouch ? 1 : 3; // Safari reports "Apple GPU" on phones and Macs alike
  return 3;
}

function load() {
  try { const v = localStorage.getItem(KEY); if (v !== null && TIERS[+v]) return +v; } catch {}
  return null;
}

const listeners = new Set();
export const quality = {
  level: load() ?? autoTier(),
  auto: load() === null,      // true while the tier was chosen automatically
  gpu: '',
  get tier() { return TIERS[this.level]; },
  isTouch,
  // Renderer pixel ratio cap for the current tier (dynamic resolution may scale below it).
  get maxPixelRatio() { return [1, 1.25, 1.75, 2][this.level]; },
  // Bloom render-target scale: half resolution on low and medium.
  get bloomScale() { return this.level <= 1 ? 0.5 : 1; },
  set(level, { persist = true } = {}) {
    level = Math.max(0, Math.min(3, level | 0));
    if (persist) { this.auto = false; try { localStorage.setItem(KEY, String(level)); } catch {} }
    if (level === this.level) return;
    this.level = level;
    listeners.forEach(fn => fn(this));
  },
  // Back to automatic selection (forgets the stored choice).
  setAuto() {
    try { localStorage.removeItem(KEY); } catch {}
    this.auto = true;
    this.set(this.detected ?? autoTier(), { persist: false });
  },
  // Refine the automatic tier with the GPU name from a live WebGL context.
  detect(renderer) {
    try {
      const gl = renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      this.gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    } catch { this.gpu = ''; }
    this.detected = Math.min(autoTier(), gpuCap(this.gpu));
    if (this.auto) this.set(this.detected, { persist: false });
    return this.level;
  },
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
