// Tiny cooperative scheduler: heavy ship work (chunk meshes, thumbnails, part caches) runs in small
// steps inside a per-frame time budget, so building a capital ship never stalls a frame.
const jobs = [];
const tickers = new Set();
let running = false, last = 0;
export const budget = { ms: 4 };

// fn() is called repeatedly until it returns true. Returns a cancel function.
export function addJob(fn, front = false) {
  const j = { fn, dead: false };
  if (front) jobs.unshift(j); else jobs.push(j);
  wake();
  return () => { j.dead = true; };
}
// fn(dt) runs every frame until it returns false.
export function addTicker(fn) { tickers.add(fn); wake(); }
export const pending = () => jobs.length;

// Runs jobs for up to `ms` milliseconds. Safe to call from anywhere (tests call it to flush).
let until = Infinity;
// Time a running job may still use (ms); jobs that can split their work check this.
export const timeLeft = () => until - performance.now();
export function pump(ms = budget.ms) {
  const t0 = performance.now();
  until = t0 + ms;
  while (jobs.length && performance.now() - t0 < ms) {
    const j = jobs[0];
    if (j.dead) { jobs.shift(); continue; }
    let done = true;
    try { done = j.fn(); } catch (e) { console.warn('ship job failed', e); }
    if (done) jobs.shift();
  }
  until = Infinity;
}
export function flush() { while (jobs.length) pump(1000); }

function wake() {
  if (running || typeof requestAnimationFrame === 'undefined') return;
  running = true; last = performance.now();
  requestAnimationFrame(loop);
}
function loop() {
  const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
  for (const fn of tickers) if (fn(dt) === false) tickers.delete(fn);
  pump();
  if (jobs.length || tickers.size) requestAnimationFrame(loop); else running = false;
}
