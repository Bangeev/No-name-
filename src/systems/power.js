// Ship power: generation, storage, channel allocation ("pips") and brownout.
//
// Model (energy units, EU):
//   gen    = sum of stats.power over live parts with power > 0 (EU/s). A ship with no generator part
//            runs on its built-in fuel cell, BASE_GEN (or runtime.stats.powerGen when provided).
//   idle   = sum of -stats.power over live parts with power < 0 (EU/s), always drawn first.
//   net    = max(0, gen - idle). If idle > gen the ship is overloaded: every channel level is scaled by gen/idle.
//   pips   = 6 pips over engines / weapons / shields, 0..4 per channel. Channel flow = net * pips / 6 (EU/s).
//   Each channel has its own capacitor, size 10 + net * (0.6 + 0.35 * pips). Flow fills it; overflow goes to
//   the battery (BASE_CAP + sum of stats.capacity, falling back to stats.storage). draw(ch, n) takes from the
//   channel capacitor first, then from the battery.
//   level(ch) = (0.5 + 0.25 * pips) * satisfaction(ch) * overload, so 0.5..1.5. Satisfaction is a smoothed
//   granted / requested ratio; it falls when a channel asks for more than its capacitor and the battery hold.
//   A channel is in brownout while its satisfaction stays under 0.75.
import { hud } from '../ui/hud.js';

export const CHANNELS = ['engines', 'weapons', 'shields'];
export const PIP_TOTAL = 6, PIP_MAX = 4;
export const PRESETS = {
  balanced: { engines: 2, weapons: 2, shields: 2, facing: 'omni' },
  attack: { engines: 1, weapons: 4, shields: 1, facing: 'front' },
  defence: { engines: 1, weapons: 1, shields: 4, facing: 'omni' },
  speed: { engines: 4, weapons: 1, shields: 1, facing: 'rear' },
};
export const PRESET_IDS = Object.keys(PRESETS);
const BASE_GEN = 26, BASE_CAP = 60;
const ENGINE_DRAW = 0.42; // share of net generation the engines burn at full throttle (x2 on boost)
const SAT_TAU = 0.35;

const st = {
  ship: null, dirty: true, off: null,
  gen: 0, idle: 0, net: 0, overload: 1,
  battery: 0, capacity: BASE_CAP,
  pips: { engines: 2, weapons: 2, shields: 2 },
  preset: 'balanced',
  ch: Object.fromEntries(CHANNELS.map(c => [c, { stored: 0, cap: 10, req: 0, got: 0, sat: 1, low: 0, brown: false, use: 0 }])),
  use: 0, ready: false,
};
const listeners = new Set();
const emit = (type, data) => listeners.forEach(fn => { try { fn(type, data); } catch (e) { console.error(e); } });

function scan(rt) {
  let gen = 0, idle = 0, cap = 0, any = false;
  for (const p of rt?.parts || []) {
    if (!p.alive) continue;
    const s = p.def?.stats || {};
    if (s.power > 0) { gen += s.power; any = true; } else if (s.power < 0) idle -= s.power;
    cap += s.capacity || s.storage || 0;
  }
  if (!any) gen = rt?.stats?.powerGen > 0 ? rt.stats.powerGen : BASE_GEN;
  st.gen = gen; st.idle = idle; st.capacity = BASE_CAP + cap;
  st.battery = Math.min(st.battery, st.capacity);
  st.dirty = false;
}

function setPips(p, preset = null) {
  for (const c of CHANNELS) st.pips[c] = p[c];
  st.preset = preset;
  emit('pips', { pips: { ...st.pips }, preset });
}

export const power = {
  // Request `amount` energy for a channel this frame; returns the amount granted (0..amount).
  draw(channel, amount) {
    if (!(amount > 0)) return 0;
    const c = st.ch[channel];
    if (!st.ready || !c) return amount; // no ship attached yet: free energy, like the default contract
    c.req += amount;
    let got = Math.min(c.stored, amount);
    c.stored -= got;
    if (got < amount) { const b = Math.min(st.battery, amount - got); st.battery -= b; got += b; }
    c.got += got;
    return got;
  },
  // Effectiveness multiplier for a channel, 0..1.5.
  level(channel) {
    const c = st.ch[channel];
    if (!st.ready || !c) return 1;
    return (0.5 + 0.25 * st.pips[channel]) * c.sat * st.overload;
  },
  // Pip multiplier alone (0.5..1.5), for systems that scale what they ask for and then pay through draw().
  boost(channel) { return st.ch[channel] ? 0.5 + 0.25 * st.pips[channel] : 1; },
  // Called once per frame by the game loop. ship: a ShipRuntime (parts, stats, on). opts.throttle 0..1.6 drives
  // the engines' draw (boost counts above 1).
  update(dt, ship, opts = {}) {
    if (ship !== st.ship) {
      st.off?.(); st.off = null; st.ship = ship; st.dirty = true;
      if (ship?.on) {
        const offs = ['rebuilt', 'partDestroyed', 'detached'].map(ev => ship.on(ev, () => { st.dirty = true; }));
        st.off = () => offs.forEach(f => f?.());
      }
      st.ready = !!ship;
      if (ship) { scan(ship); st.battery = st.capacity; for (const c of CHANNELS) st.ch[c].stored = st.ch[c].cap; }
    }
    if (!ship || dt <= 0) return;
    if (st.dirty) scan(ship);
    // engines burn energy with throttle
    const thr = Math.max(0, opts.throttle || 0);
    if (thr > 0.02) power.draw('engines', st.gen * ENGINE_DRAW * thr * dt);
    st.overload = st.idle > st.gen ? st.gen / st.idle : 1;
    st.net = Math.max(0, st.gen - st.idle);
    let spill = 0, use = st.idle;
    for (const name of CHANNELS) {
      const c = st.ch[name], p = st.pips[name];
      // satisfaction from this frame's requests (made since the last update)
      const k = 1 - Math.exp(-dt / SAT_TAU);
      const r = c.req > 1e-6 ? c.got / c.req : 1;
      c.sat += (r - c.sat) * k;
      c.use += (c.got / dt - c.use) * k;
      use += c.use;
      c.req = 0; c.got = 0;
      const wasBrown = c.brown;
      c.low = c.sat < 0.75 ? c.low + dt : 0;
      c.brown = c.low > 0.3 || (st.overload < 0.999);
      if (c.brown && !wasBrown && st.overload >= 0.999) { hud.notice?.(`Brownout: ${name} drained. Shift pips or ease off`, 'warn'); emit('brownout', name); }
      // refill
      c.cap = 10 + st.net * (0.6 + 0.35 * p);
      c.stored += st.net * (p / PIP_TOTAL) * dt;
      if (c.stored > c.cap) { spill += c.stored - c.cap; c.stored = c.cap; }
    }
    st.battery = Math.min(st.capacity, st.battery + spill);
    if (st.overload < 0.999 && !st.overWarned) { st.overWarned = true; hud.notice?.('Reactor overloaded: systems need more power than you generate', 'warn'); emit('brownout', 'all'); }
    if (st.overload >= 0.999) st.overWarned = false;
    st.use += (use - st.use) * (1 - Math.exp(-dt / SAT_TAU));
  },
  // Snapshot for the HUD. alloc holds each channel's current level (1 = balanced); pips holds the pip counts.
  state() {
    const alloc = {}, pips = {}, brownout = {}, channels = {};
    for (const c of CHANNELS) {
      alloc[c] = power.level(c); pips[c] = st.pips[c]; brownout[c] = st.ch[c].brown;
      channels[c] = { stored: st.ch[c].stored, cap: st.ch[c].cap, sat: st.ch[c].sat };
    }
    let stored = st.battery, capacity = st.capacity;
    for (const c of CHANNELS) { stored += st.ch[c].stored; capacity += st.ch[c].cap; }
    return { gen: st.gen, use: st.use, stored, capacity, alloc, pips, pipMax: PIP_MAX, pipTotal: PIP_TOTAL, preset: st.preset,
      brownout, overload: st.overload < 0.999, battery: st.battery, batteryCap: st.capacity, channels };
  },

  // ---------- controls ----------
  // Add one pip to a channel, taking it from the fullest other channel.
  pip(channel) {
    if (!CHANNELS.includes(channel) || st.pips[channel] >= PIP_MAX) return false;
    const p = { ...st.pips };
    const donor = CHANNELS.filter(c => c !== channel && p[c] > 0).sort((a, b) => p[b] - p[a])[0];
    if (!donor) return false;
    p[donor]--; p[channel]++;
    setPips(p, null);
    return true;
  },
  preset(id) {
    const pr = PRESETS[id]; if (!pr) return;
    setPips(pr, id);
    emit('preset', { id, facing: pr.facing });
  },
  cyclePreset() {
    const i = PRESET_IDS.indexOf(st.preset);
    power.preset(PRESET_IDS[(i + 1) % PRESET_IDS.length]);
    return st.preset;
  },
  get pips() { return { ...st.pips }; },
  get presetId() { return st.preset; },
  // Refill every capacitor (docking, respawn).
  refill() { st.battery = st.capacity; for (const c of CHANNELS) { st.ch[c].stored = st.ch[c].cap; st.ch[c].sat = 1; } },
  // Listen to 'pips', 'preset' and 'brownout'. Returns an unsubscribe function.
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
