// All sound is synthesized with WebAudio: no audio files.
//
// Signal flow: voices -> bus (sfx | ui | music) -> compressor -> limiter -> master -> speakers.
// Positional voices go through a PannerNode placed in world space; call sfx.listener(camera) once a
// frame so panning and distance follow the camera. A voice limiter caps how many copies of one sound
// (and how many voices overall) play at once, so a wall of autocannon fire stays clean.
//
// API (every method is a safe no-op before init(), which needs a user gesture):
//   init()                          create the audio graph (call from a click / key handler)
//   muted (get/set)                 master mute, not persisted
//   volumes, setVolume(bus, 0..1)   bus: 'master' | 'music' | 'sfx' | 'ui'; persisted in localStorage
//   onVolume(fn)                    called with the volumes object after any change
//   listener(camera)                per frame: places the WebAudio listener at the camera
//   engine(throttle 0..1, boost, size?)  continuous engine; size = ship radius in metres (optional)
//   setShipSize(radiusMetres)       engine timbre: big ships rumble lower and wider
//   laser(on)                       continuous mining beam hum
//   weapon(type, worldPos?)         one-shot: 'pulse' 'autocannon' 'rail-charge' 'rail' 'missile'
//                                   'torpedo' 'flak' 'plasma' 'nova-charge' 'nova' 'mining';
//                                   charge sounds return { stop() } so a cancelled charge can be cut
//   impact(kind, worldPos?)         'hull' | 'shield' | 'rock'
//   shield(event)                   own ship: 'hit' | 'collapse' | 'reboot'
//   ui(kind)                        'click' | 'hover' | 'confirm' | 'error'
//   dock(), salvage(progress 0..1), scan()
//   music(intensity 0..1)           adaptive score: 0 calm exploration .. 1 full combat
//   blip(), thud(), zap(), boom(), hit(shield)   original one-shots, kept for existing callers
const KEY = 'starforge-audio-v1';
const DEFAULTS = { master: 0.8, music: 0.45, sfx: 0.85, ui: 0.6 };
const MAX_VOICES = 40;
const AUDIBLE = 2600; // metres; positional sounds beyond this are culled

function loadVolumes() {
  try { const v = JSON.parse(localStorage.getItem(KEY)); if (v && typeof v === 'object') return { ...DEFAULTS, ...pick(v) }; } catch {}
  return { ...DEFAULTS };
}
function pick(v) {
  const o = {};
  for (const k of Object.keys(DEFAULTS)) if (Number.isFinite(+v[k])) o[k] = Math.min(1, Math.max(0, +v[k]));
  return o;
}
// Per-sound voice caps: [max concurrent, min seconds between starts]
const CAPS = {
  autocannon: [7, 0.03], pulse: [6, 0.035], plasma: [5, 0.05], flak: [5, 0.05], rail: [3, 0.08], railcharge: [2, 0.1],
  missile: [4, 0.06], torpedo: [2, 0.15], nova: [1, 0.3], novacharge: [1, 0.3], mining: [2, 0.1],
  'impact-hull': [5, 0.03], 'impact-shield': [5, 0.03], 'impact-rock': [4, 0.04],
  zap: [6, 0.03], boom: [5, 0.05], blip: [8, 0.015], ui: [3, 0.03], hover: [1, 0.06],
};
const ALIAS = { laser: 'pulse', pulselaser: 'pulse', cannon: 'autocannon', railgun: 'rail', railfire: 'rail', missiles: 'missile', beam: 'mining', mine: 'mining', miner: 'mining', novablast: 'nova', plasmacannon: 'plasma' };
const norm = s => { const k = String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); return ALIAS[k] || k; };

// D dorian: chord voicings (Hz) for the calm layer, roots for the combat bass
const CHORDS = [
  { notes: [73.42, 110, 174.61, 261.63, 329.63], root: 36.71 },  // Dm9
  { notes: [58.27, 87.31, 146.83, 220, 293.66], root: 29.14 },   // Bbmaj7
  { notes: [87.31, 130.81, 164.81, 196, 261.63], root: 43.65 },  // Fmaj7 add9
  { notes: [65.41, 98, 146.83, 164.81, 220], root: 32.70 },      // C6/9
];
const PLUCKS = [293.66, 329.63, 392, 440, 523.25, 587.33, 659.25, 783.99, 880];

export class Sfx {
  constructor() {
    this.vol = loadVolumes();
    this._m = false;
    this._voices = new Map();
    this._all = [];
    this._listeners = new Set();
    this._size = 1;
    this._lp = { x: 0, y: 0, z: 0 };
    this._hasListener = false;
    this._mTarget = 0; this._mInt = 0;
    this._eng = { g: -1, f: -1 };
  }

  init() {
    if (this.ctx) { if (this.ctx.state !== 'running' && !document.hidden) this.ctx.resume?.(); return; }
    try { this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }); } catch { return; }
    const c = this.ctx;
    // master chain
    this.master = c.createGain();
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -20; comp.knee.value = 14; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.25;
    const lim = c.createDynamicsCompressor();
    lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.12;
    this.mix = c.createGain();
    this.mix.connect(comp); comp.connect(lim); lim.connect(this.master); this.master.connect(c.destination);
    this.sfxBus = c.createGain(); this.sfxBus.connect(this.mix);
    this.uiBus = c.createGain(); this.uiBus.connect(this.mix);
    this.musicBus = c.createGain(); this.musicBus.connect(this.mix);
    this._applyVolumes();

    // engine: detuned saws through a lowpass, plus a size-dependent noise rumble
    this.engGain = c.createGain(); this.engGain.gain.value = 0;
    this.engFilter = c.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 300; this.engFilter.Q.value = 0.7;
    this.engOsc = [48, 48.7, 96.3, 24.1].map((f, i) => {
      const o = c.createOscillator(); o.type = i === 3 ? 'triangle' : 'sawtooth'; o.frequency.value = f; o._f = f;
      const g = c.createGain(); g.gain.value = i === 3 ? 0 : 1; o._g = g;
      o.connect(g); g.connect(this.engFilter); o.start(); return o;
    });
    const rumble = c.createBufferSource(); rumble.buffer = this.noiseBuf(); rumble.loop = true;
    const rf = c.createBiquadFilter(); rf.type = 'lowpass'; rf.frequency.value = 140;
    this.engRumble = c.createGain(); this.engRumble.gain.value = 0.05;
    rumble.connect(rf); rf.connect(this.engRumble); this.engRumble.connect(this.engFilter); rumble.start();
    this.engFilter.connect(this.engGain); this.engGain.connect(this.sfxBus);
    this.setShipSize(this._radius || 8);

    // mining beam: buzzing square with a wobble
    this.lasGain = c.createGain(); this.lasGain.gain.value = 0;
    const lf = c.createBiquadFilter(); lf.type = 'bandpass'; lf.frequency.value = 900; lf.Q.value = 3;
    const lo = c.createOscillator(); lo.type = 'square'; lo.frequency.value = 180;
    const wob = c.createOscillator(); wob.frequency.value = 23; const wg = c.createGain(); wg.gain.value = 40;
    wob.connect(wg); wg.connect(lo.frequency); lo.connect(lf); lf.connect(this.lasGain); this.lasGain.connect(this.sfxBus);
    lo.start(); wob.start();

    this._initMusic();
    // Stop the audio thread while the tab is hidden (saves battery on phones).
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend?.(); else this.ctx.resume?.();
    });
  }

  // ---------- volume & mute ----------
  set muted(v) { this._m = !!v; this._applyVolumes(); }
  get muted() { return this._m; }
  get volumes() { return { ...this.vol }; }
  setVolume(bus, v) {
    if (!(bus in DEFAULTS)) return;
    this.vol[bus] = Math.min(1, Math.max(0, +v || 0));
    try { localStorage.setItem(KEY, JSON.stringify(this.vol)); } catch {}
    this._applyVolumes();
    this._listeners.forEach(fn => fn(this.volumes));
  }
  onVolume(fn) { this._listeners.add(fn); return () => this._listeners.delete(fn); }
  _applyVolumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, v = this.vol;
    this.master.gain.setTargetAtTime(this._m ? 0 : v.master * v.master * 0.95, t, 0.03);
    this.sfxBus.gain.setTargetAtTime(v.sfx * v.sfx, t, 0.03);
    this.uiBus.gain.setTargetAtTime(v.ui * v.ui, t, 0.03);
    this.musicBus.gain.setTargetAtTime(v.music * v.music * 0.8, t, 0.3);
  }

  // ---------- listener & positional output ----------
  listener(camera) {
    if (!this.ctx || !camera) return;
    const L = this.ctx.listener, e = camera.matrixWorld.elements;
    const x = e[12], y = e[13], z = e[14];
    this._lp.x = x; this._lp.y = y; this._lp.z = z; this._hasListener = true;
    const fx = -e[8], fy = -e[9], fz = -e[10], ux = e[4], uy = e[5], uz = e[6];
    if (L.positionX) {
      L.positionX.value = x; L.positionY.value = y; L.positionZ.value = z;
      L.forwardX.value = fx; L.forwardY.value = fy; L.forwardZ.value = fz;
      L.upX.value = ux; L.upY.value = uy; L.upZ.value = uz;
    } else { L.setPosition?.(x, y, z); L.setOrientation?.(fx, fy, fz, ux, uy, uz); }
  }
  // Returns the node a voice should connect to, or null when the sound is too far to hear.
  _out(bus, pos, ref = 60) {
    if (!pos || !this._hasListener) return bus;
    const px = pos.x ?? pos[0], py = pos.y ?? pos[1], pz = pos.z ?? pos[2];
    const dx = px - this._lp.x, dy = py - this._lp.y, dz = pz - this._lp.z;
    if (dx * dx + dy * dy + dz * dz > AUDIBLE * AUDIBLE) return null;
    const p = this.ctx.createPanner();
    p.panningModel = 'equalpower'; p.distanceModel = 'inverse';
    p.refDistance = ref; p.maxDistance = AUDIBLE; p.rolloffFactor = 1.1;
    if (p.positionX) { p.positionX.value = px; p.positionY.value = py; p.positionZ.value = pz; } else p.setPosition(px, py, pz);
    p.connect(bus);
    return p;
  }
  // Voice limiter: false when this sound is already playing too often or the mix is full.
  _claim(type, dur) {
    const now = this.ctx.currentTime;
    const [max, gap] = CAPS[type] || [6, 0.02];
    let v = this._voices.get(type);
    if (!v) this._voices.set(type, v = { ends: [], last: -1 });
    prune(v.ends, now); prune(this._all, now);
    if (now - v.last < gap || v.ends.length >= max || this._all.length >= MAX_VOICES) return false;
    v.last = now; v.ends.push(now + dur); this._all.push(now + dur);
    return true;
  }

  // ---------- synthesis helpers ----------
  noiseBuf() {
    if (this._noiseB) return this._noiseB;
    const c = this.ctx, b = c.createBuffer(1, c.sampleRate * 1.2, c.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return (this._noiseB = b);
  }
  _env(param, t, a, peak, d, from = 0.0001) {
    param.setValueAtTime(from, t);
    param.linearRampToValueAtTime(peak, t + a);
    param.exponentialRampToValueAtTime(0.0001, t + a + d);
  }
  _tone(dest, t, { type = 'sine', f0, f1 = f0, dur, gain, a = 0.004, curve = 'exp' }) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) curve === 'exp' ? o.frequency.exponentialRampToValueAtTime(f1, t + dur) : o.frequency.linearRampToValueAtTime(f1, t + dur);
    this._env(g.gain, t, a, gain, dur);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + a + dur + 0.05);
    return o;
  }
  _noise(dest, t, { dur, gain, type = 'lowpass', f0 = 2000, f1 = f0, q = 0.8, a = 0.002 }) {
    const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noiseBuf();
    f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    this._env(g.gain, t, a, gain, dur);
    s.connect(f); f.connect(g); g.connect(dest);
    s.start(t, Math.random() * 0.4); s.stop(t + a + dur + 0.05);
    return s;
  }

  // ---------- continuous ----------
  setShipSize(radius) {
    this._radius = radius;
    if (!this.ctx) return;
    // reference: a 8 m starter ship. Bigger hulls drop in pitch and gain a sub layer and rumble.
    const r = Math.max(2, +radius || 8);
    const k = Math.min(1.5, Math.max(0.42, Math.pow(8 / r, 0.45)));
    this._size = k;
    const t = this.ctx.currentTime;
    for (const o of this.engOsc) o.frequency.setTargetAtTime(o._f * k, t, 0.4);
    this.engOsc[3]._g.gain.setTargetAtTime(Math.min(1, Math.max(0, (1 - k) * 1.6)), t, 0.4);
    this.engRumble.gain.setTargetAtTime(0.04 + Math.max(0, 1 - k) * 0.35, t, 0.4);
  }
  engine(throttle, boost, size) {
    if (!this.ctx) return;
    if (size && size !== this._radius) this.setShipSize(size);
    const g = 0.03 + 0.07 * throttle + (boost ? 0.04 : 0);
    const f = (220 + 700 * throttle + (boost ? 600 : 0)) * (0.65 + 0.35 * this._size);
    // only touch the automation timeline when the value really moves
    if (Math.abs(g - this._eng.g) < 0.002 && Math.abs(f - this._eng.f) < 6) return;
    this._eng.g = g; this._eng.f = f;
    const t = this.ctx.currentTime;
    this.engGain.gain.setTargetAtTime(g, t, 0.1);
    this.engFilter.frequency.setTargetAtTime(f, t, 0.15);
  }
  laser(on) {
    if (!this.ctx || this._las === !!on) return;
    this._las = !!on;
    this.lasGain.gain.setTargetAtTime(on ? 0.05 : 0, this.ctx.currentTime, 0.03);
  }

  // ---------- weapons ----------
  weapon(type, pos) {
    if (!this.ctx) return null;
    const k = norm(type), c = this.ctx, t = c.currentTime + 0.005;
    const dur = { autocannon: 0.15, pulse: 0.2, plasma: 0.4, flak: 0.5, rail: 0.9, railcharge: 0.8, missile: 0.9, torpedo: 1.5, nova: 3, novacharge: 1.8, mining: 0.25 }[k] ?? 0.25;
    if (!this._claim(k in CAPS ? k : 'pulse', dur)) return null;
    const out = this._out(this.sfxBus, pos, k === 'nova' || k === 'torpedo' ? 160 : 70);
    if (!out) return null;
    const j = 1 + (Math.random() - 0.5) * 0.08; // small pitch variation so repeats do not sound robotic
    switch (k) {
      case 'autocannon':
        this._noise(out, t, { dur: 0.07, gain: 0.32, type: 'highpass', f0: 1800 * j, q: 0.5 });
        this._noise(out, t, { dur: 0.12, gain: 0.35, type: 'lowpass', f0: 900 * j, f1: 200 });
        this._tone(out, t, { f0: 150 * j, f1: 48, dur: 0.11, gain: 0.4 });
        break;
      case 'pulse':
        this._tone(out, t, { type: 'square', f0: 1350 * j, f1: 380, dur: 0.13, gain: 0.07 });
        this._tone(out, t, { type: 'sawtooth', f0: 2100 * j, f1: 700, dur: 0.09, gain: 0.04 });
        this._noise(out, t, { dur: 0.03, gain: 0.12, type: 'highpass', f0: 3500 });
        break;
      case 'plasma': {
        const o = c.createOscillator(), m = c.createOscillator(), mg = c.createGain(), g = c.createGain(), f = c.createBiquadFilter();
        o.type = 'sine'; m.type = 'sine';
        o.frequency.setValueAtTime(420 * j, t); o.frequency.exponentialRampToValueAtTime(110, t + 0.32);
        m.frequency.setValueAtTime(210 * j, t); m.frequency.exponentialRampToValueAtTime(55, t + 0.32);
        mg.gain.setValueAtTime(900, t); mg.gain.exponentialRampToValueAtTime(30, t + 0.32);
        f.type = 'lowpass'; f.frequency.value = 2600;
        this._env(g.gain, t, 0.01, 0.22, 0.32);
        m.connect(mg); mg.connect(o.frequency); o.connect(f); f.connect(g); g.connect(out);
        o.start(t); m.start(t); o.stop(t + 0.4); m.stop(t + 0.4);
        this._noise(out, t, { dur: 0.25, gain: 0.08, type: 'bandpass', f0: 1200, f1: 400, q: 2 });
        break;
      }
      case 'flak':
        this._noise(out, t, { dur: 0.4, gain: 0.45, type: 'lowpass', f0: 2400 * j, f1: 160 });
        this._tone(out, t, { type: 'triangle', f0: 95 * j, f1: 40, dur: 0.3, gain: 0.35 });
        for (let i = 1; i < 4; i++) this._noise(out, t + 0.03 + i * 0.045 * Math.random() + i * 0.02, { dur: 0.03, gain: 0.1, type: 'highpass', f0: 2500 });
        break;
      case 'railcharge': {
        const o = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain(), trem = c.createOscillator(), tg = c.createGain();
        o.type = 'sine'; o2.type = 'sawtooth';
        o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(2200, t + 0.75);
        o2.frequency.setValueAtTime(90, t); o2.frequency.exponentialRampToValueAtTime(1100, t + 0.75);
        trem.frequency.setValueAtTime(8, t); trem.frequency.linearRampToValueAtTime(40, t + 0.75); tg.gain.value = 0.03;
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.07, t + 0.7); g.gain.linearRampToValueAtTime(0.0001, t + 0.8);
        trem.connect(tg); tg.connect(g.gain);
        const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 3000;
        o.connect(g); o2.connect(f); f.connect(g); g.connect(out);
        [o, o2, trem].forEach(n => { n.start(t); n.stop(t + 0.82); });
        return { stop: () => { try { const n = c.currentTime; g.gain.cancelScheduledValues(n); g.gain.setTargetAtTime(0.0001, n, 0.02); } catch {} } };
      }
      case 'rail':
        this._noise(out, t, { dur: 0.05, gain: 0.5, type: 'highpass', f0: 3000, q: 0.4 });
        this._tone(out, t, { type: 'sawtooth', f0: 3800 * j, f1: 70, dur: 0.35, gain: 0.12 });
        this._tone(out, t, { f0: 70, f1: 30, dur: 0.45, gain: 0.45 });
        this._tone(out, t + 0.01, { f0: 1760 * j, dur: 0.8, gain: 0.03, a: 0.002 }); // ring-out
        this._noise(out, t, { dur: 0.6, gain: 0.12, type: 'bandpass', f0: 4000, f1: 600, q: 1.5 });
        break;
      case 'missile':
        this._tone(out, t, { f0: 110, f1: 45, dur: 0.2, gain: 0.3 });
        this._noise(out, t, { dur: 0.8, gain: 0.25, type: 'bandpass', f0: 400, f1: 2600, q: 1.2, a: 0.05 });
        this._noise(out, t + 0.05, { dur: 0.6, gain: 0.1, type: 'highpass', f0: 5000 });
        break;
      case 'torpedo':
        this._tone(out, t, { f0: 70, f1: 28, dur: 0.6, gain: 0.5 });
        this._noise(out, t, { dur: 1.3, gain: 0.3, type: 'bandpass', f0: 220, f1: 1100, q: 1, a: 0.12 });
        this._tone(out, t + 0.05, { type: 'triangle', f0: 180, f1: 520, dur: 1.1, gain: 0.05, a: 0.2 });
        break;
      case 'novacharge': {
        const g = c.createGain(), f = c.createBiquadFilter();
        f.type = 'lowpass'; f.Q.value = 6; f.frequency.setValueAtTime(200, t); f.frequency.exponentialRampToValueAtTime(5000, t + 1.6);
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.12, t + 1.5); g.gain.linearRampToValueAtTime(0.0001, t + 1.75);
        const oscs = [146.83, 220.4, 293.1, 440.9].map(fr => {
          const o = c.createOscillator(); o.type = 'sawtooth';
          o.frequency.setValueAtTime(fr * 0.5, t); o.frequency.exponentialRampToValueAtTime(fr, t + 1.5);
          o.connect(f); o.start(t); o.stop(t + 1.8); return o;
        });
        f.connect(g); g.connect(out);
        this._noise(out, t + 0.6, { dur: 1.1, gain: 0.06, type: 'highpass', f0: 2000, f1: 9000, a: 0.9 });
        return { stop: () => { try { const n = c.currentTime; g.gain.cancelScheduledValues(n); g.gain.setTargetAtTime(0.0001, n, 0.04); oscs.length = 0; } catch {} } };
      }
      case 'nova':
        this._noise(out, t, { dur: 2.6, gain: 0.7, type: 'lowpass', f0: 6000, f1: 60, a: 0.01 });
        this._tone(out, t, { f0: 90, f1: 22, dur: 2.2, gain: 0.7 });
        this._tone(out, t, { type: 'sawtooth', f0: 600, f1: 40, dur: 1.2, gain: 0.08 });
        this._noise(out, t + 0.15, { dur: 2, gain: 0.15, type: 'bandpass', f0: 900, f1: 150, q: 0.7, a: 0.3 });
        break;
      case 'mining':
        this._tone(out, t, { type: 'square', f0: 260, f1: 520, dur: 0.12, gain: 0.04 });
        this._noise(out, t, { dur: 0.15, gain: 0.06, type: 'bandpass', f0: 900, f1: 1800, q: 3 });
        break;
      default:
        this._tone(out, t, { type: 'square', f0: 1200 * j, f1: 400, dur: 0.12, gain: 0.06 });
    }
    return null;
  }

  impact(kind, pos) {
    if (!this.ctx) return;
    const k = kind === 'shield' || kind === 'rock' ? kind : 'hull';
    if (!this._claim('impact-' + k, 0.5)) return;
    const out = this._out(this.sfxBus, pos, 50);
    if (!out) return;
    const t = this.ctx.currentTime + 0.003, j = 1 + (Math.random() - 0.5) * 0.12;
    if (k === 'hull') {
      this._noise(out, t, { dur: 0.18, gain: 0.35, type: 'bandpass', f0: 1600 * j, f1: 500, q: 1.4 });
      for (const f of [312, 467, 731, 1187]) this._tone(out, t, { type: 'triangle', f0: f * j, f1: f * j * 0.97, dur: 0.35, gain: 0.05, a: 0.001 });
      this._tone(out, t, { f0: 95, f1: 45, dur: 0.2, gain: 0.3 });
    } else if (k === 'shield') {
      this._tone(out, t, { f0: 540 * j, f1: 360 * j, dur: 0.28, gain: 0.12 });
      this._tone(out, t, { f0: 547 * j, f1: 371 * j, dur: 0.3, gain: 0.08 });
      this._noise(out, t, { dur: 0.22, gain: 0.08, type: 'highpass', f0: 4000, f1: 2000 });
    } else {
      this._noise(out, t, { dur: 0.22, gain: 0.35, type: 'lowpass', f0: 700 * j, f1: 120 });
      this._tone(out, t, { f0: 80 * j, f1: 38, dur: 0.18, gain: 0.3 });
      this._noise(out, t + 0.02, { dur: 0.08, gain: 0.08, type: 'bandpass', f0: 2600, q: 2 });
    }
  }

  shield(event) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + 0.003, out = this.sfxBus;
    if (event === 'collapse') {
      if (!this._claim('boom', 1)) return;
      this._tone(out, t, { type: 'sawtooth', f0: 900, f1: 60, dur: 0.7, gain: 0.08 });
      this._tone(out, t, { f0: 620, f1: 90, dur: 0.6, gain: 0.12 });
      for (let i = 0; i < 6; i++) this._noise(out, t + i * 0.06 + Math.random() * 0.04, { dur: 0.05, gain: 0.12 * (1 - i / 7), type: 'highpass', f0: 3000 });
    } else if (event === 'reboot') {
      if (!this._claim('ui', 0.6)) return;
      [392, 523.25, 783.99].forEach((f, i) => this._tone(out, t + i * 0.09, { f0: f, dur: 0.28, gain: 0.09, a: 0.01 }));
      this._noise(out, t, { dur: 0.45, gain: 0.04, type: 'bandpass', f0: 800, f1: 5000, q: 2, a: 0.2 });
    } else this.impact('shield');
  }

  // ---------- interface ----------
  ui(kind = 'click') {
    if (!this.ctx) return;
    if (!this._claim(kind === 'hover' ? 'hover' : 'ui', 0.2)) return;
    const t = this.ctx.currentTime + 0.002, out = this.uiBus;
    switch (kind) {
      case 'hover': this._tone(out, t, { f0: 2600, dur: 0.025, gain: 0.025, a: 0.001 }); break;
      case 'confirm':
        this._tone(out, t, { type: 'triangle', f0: 660, dur: 0.12, gain: 0.12 });
        this._tone(out, t + 0.075, { type: 'triangle', f0: 990, dur: 0.2, gain: 0.12 });
        break;
      case 'error':
        this._tone(out, t, { type: 'square', f0: 220, f1: 200, dur: 0.09, gain: 0.05 });
        this._tone(out, t + 0.1, { type: 'square', f0: 165, f1: 150, dur: 0.14, gain: 0.05 });
        break;
      default:
        this._tone(out, t, { type: 'triangle', f0: 1800, f1: 1200, dur: 0.035, gain: 0.08, a: 0.001 });
    }
  }
  dock() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + 0.003, out = this.sfxBus;
    this._tone(out, t, { type: 'triangle', f0: 90, f1: 50, dur: 0.35, gain: 0.35 });
    this._noise(out, t, { dur: 0.12, gain: 0.2, type: 'bandpass', f0: 1400, q: 2 });
    this._noise(out, t + 0.18, { dur: 0.9, gain: 0.12, type: 'highpass', f0: 3000, f1: 1200, a: 0.05 }); // pressure hiss
    this._tone(out, t + 0.45, { type: 'square', f0: 1500, dur: 0.03, gain: 0.04 }); // latch
    this._tone(out, t + 0.52, { type: 'square', f0: 1900, dur: 0.03, gain: 0.04 });
    [523.25, 659.25].forEach((f, i) => this._tone(this.uiBus, t + 0.7 + i * 0.1, { f0: f, dur: 0.3, gain: 0.06, a: 0.01 }));
  }
  salvage(progress = 0) {
    if (!this.ctx) return;
    const p = Math.min(1, Math.max(0, +progress || 0));
    if (!this._claim('blip', 0.1)) return;
    const t = this.ctx.currentTime + 0.002;
    if (p >= 1) {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this._tone(this.uiBus, t + i * 0.07, { type: 'triangle', f0: f, dur: 0.25, gain: 0.08 }));
    } else {
      this._tone(this.sfxBus, t, { type: 'square', f0: 300 + p * 900, dur: 0.04, gain: 0.03 });
      this._noise(this.sfxBus, t, { dur: 0.05, gain: 0.05, type: 'bandpass', f0: 2000 + p * 3000, q: 4 });
    }
  }
  scan() {
    if (!this.ctx || !this._claim('ui', 1.5)) return;
    const c = this.ctx, t = c.currentTime + 0.003;
    const d = c.createDelay(1); d.delayTime.value = 0.32;
    const fb = c.createGain(); fb.gain.value = 0.38;
    const wet = c.createGain(); wet.gain.value = 0.6;
    d.connect(fb); fb.connect(d); d.connect(wet); wet.connect(this.sfxBus);
    this._tone(this.sfxBus, t, { f0: 1250, f1: 1180, dur: 0.9, gain: 0.1, a: 0.003 });
    this._tone(d, t, { f0: 1250, f1: 1180, dur: 0.9, gain: 0.06, a: 0.003 });
    this._noise(this.sfxBus, t, { dur: 0.7, gain: 0.04, type: 'bandpass', f0: 600, f1: 3000, q: 3, a: 0.05 });
    setTimeout(() => { try { fb.gain.value = 0; d.disconnect(); wet.disconnect(); } catch {} }, 3500);
  }

  // ---------- original one-shots ----------
  blip(freq = 880, dur = 0.12, type = 'sine', vol = 0.12) {
    if (!this.ctx || !this._claim('blip', dur)) return;
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * 1.5, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.sfxBus); o.start(t); o.stop(t + dur + 0.02);
  }
  thud() { this.blip(90, 0.25, 'triangle', 0.25); }
  // Pirate blaster: a falling sawtooth chirp.
  zap(vol = 1, pos) {
    if (!this.ctx || !this._claim('zap', 0.2)) return;
    const out = this._out(this.sfxBus, pos); if (!out) return;
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(1500, t); o.frequency.exponentialRampToValueAtTime(220, t + 0.16);
    g.gain.setValueAtTime(0.05 * vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.2);
  }
  // Filtered noise burst for explosions and hull hits.
  boom(vol = 0.45, dur = 1.1, from = 1400, pos) {
    if (!this.ctx || !this._claim('boom', dur)) return;
    const out = this._out(this.sfxBus, pos, 120); if (!out) return;
    const c = this.ctx, t = c.currentTime;
    this._noise(out, t, { dur, gain: vol, type: 'lowpass', f0: from, f1: 50, a: 0.001 });
    if (vol > 0.3) this._tone(out, t, { f0: 70, f1: 28, dur: dur * 0.7, gain: vol * 0.6 });
  }
  hit(shield) { if (shield) this.impact('shield'); else { this.impact('hull'); this.boom(0.3, 0.3, 900); } }

  // ---------- adaptive music ----------
  music(intensity) {
    const v = Math.min(1, Math.max(0, +intensity || 0));
    if (Math.abs(v - this._mTarget) < 0.03 && !(v === 0 && this._mTarget !== 0)) return;
    this._mTarget = v;
    if (!this.ctx || !this.mCalm) return;
    const t = this.ctx.currentTime;
    // combat swells in over ~2 s and leaves over ~6 s, so short lulls in a fight do not drop the score
    this.mCombat.gain.setTargetAtTime(v * 0.9, t, v > this._mInt ? 0.9 : 2.5);
    this.mCalm.gain.setTargetAtTime(1 - 0.6 * v, t, 2);
    if (v < this._mInt) this._combatTail = t + 12; // keep playing while the layer fades out
    this._mInt = v;
  }
  _initMusic() {
    const c = this.ctx;
    this.mCalm = c.createGain(); this.mCalm.gain.value = 0;
    this.mCalm.gain.setTargetAtTime(1, c.currentTime, 3); // fade in
    this.mCombat = c.createGain(); this.mCombat.gain.value = 0;
    // procedural reverb: decaying stereo noise impulse
    const len = Math.floor(c.sampleRate * 3.2), ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
    const verb = c.createConvolver(); verb.buffer = ir;
    const verbOut = c.createGain(); verbOut.gain.value = 0.55;
    verb.connect(verbOut); verbOut.connect(this.musicBus);
    this.mVerb = verb;
    const dry = c.createGain(); dry.gain.value = 0.7; dry.connect(this.musicBus);
    this.mCalm.connect(dry); this.mCalm.connect(verb);
    this.mCombat.connect(this.musicBus); this.mCombat.connect(verb);
    // pad filter breathes slowly
    this.padFilter = c.createBiquadFilter(); this.padFilter.type = 'lowpass'; this.padFilter.frequency.value = 900; this.padFilter.Q.value = 0.5;
    const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 0.035; lg.gain.value = 380;
    lfo.connect(lg); lg.connect(this.padFilter.frequency); lfo.start();
    this.padFilter.connect(this.mCalm);
    // plucks echo through a feedback delay
    this.pluckDelay = c.createDelay(2); this.pluckDelay.delayTime.value = 0.45;
    const fb = c.createGain(); fb.gain.value = 0.38; const df = c.createBiquadFilter(); df.type = 'lowpass'; df.frequency.value = 2400;
    this.pluckDelay.connect(df); df.connect(fb); fb.connect(this.pluckDelay); df.connect(this.mCalm);
    // combat bus pieces
    this.bassFilter = c.createBiquadFilter(); this.bassFilter.type = 'lowpass'; this.bassFilter.frequency.value = 400; this.bassFilter.Q.value = 4;
    this.bassFilter.connect(this.mCombat);
    const t0 = c.currentTime + 0.3;
    this._ms = { chord: t0, ci: 0, pluck: t0 + 3, beat: t0, step: 0 };
    this._musicTimer = setInterval(() => this._musicTick(), 110);
    const v = this._mTarget; this._mTarget = -1; this.music(v); // apply an intensity requested before init
  }
  _musicTick() {
    const c = this.ctx;
    if (!c || c.state !== 'running' || this._m || this.vol.music < 0.01 || this.vol.master < 0.01) {
      if (c) { const n = c.currentTime; this._ms.chord = Math.max(this._ms.chord, n); this._ms.pluck = Math.max(this._ms.pluck, n); this._ms.beat = Math.max(this._ms.beat, n); }
      return;
    }
    const now = c.currentTime, ahead = now + 0.35, ms = this._ms;
    if (ms.chord < now - 1) ms.chord = now; if (ms.pluck < now - 1) ms.pluck = now; if (ms.beat < now - 1) ms.beat = now;
    // calm layer: slow overlapping chords and sparse echoing plucks
    while (ms.chord < ahead) {
      const ch = CHORDS[ms.ci % CHORDS.length], t = ms.chord, len = 13;
      for (const f of ch.notes) {
        for (const [type, det, lvl] of [['sine', 0, 0.05], ['triangle', 4, 0.022]]) {
          const o = c.createOscillator(), g = c.createGain();
          o.type = type; o.frequency.value = f; o.detune.value = det + (Math.random() - 0.5) * 6;
          g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(lvl, t + 3.5);
          g.gain.setValueAtTime(lvl, t + len - 5); g.gain.linearRampToValueAtTime(0.0001, t + len);
          o.connect(g); g.connect(this.padFilter); o.start(t); o.stop(t + len + 0.1);
        }
      }
      this._chord = ch; ms.chord += 9; ms.ci++;
    }
    while (ms.pluck < ahead) {
      const t = ms.pluck, f = PLUCKS[Math.floor(Math.random() * PLUCKS.length)];
      const o = c.createOscillator(), g = c.createGain();
      o.type = 'sine'; o.frequency.value = f;
      this._env(g.gain, t, 0.005, 0.035, 2.2);
      o.connect(g); g.connect(this.mCalm); g.connect(this.pluckDelay); o.start(t); o.stop(t + 2.3);
      ms.pluck += 1.6 + Math.random() * 4.5;
    }
    // combat layer: only scheduled while it can be heard
    const live = this._mInt > 0.02 || now < (this._combatTail || 0);
    if (!live) { ms.beat = Math.max(ms.beat, now); ms.step = 0; return; }
    const step = 60 / 104 / 2; // eighth notes at 104 bpm
    const root = (this._chord || CHORDS[0]).root;
    while (ms.beat < ahead) {
      const t = ms.beat, s = ms.step % 16, int = this._mInt;
      // bass ostinato
      const pat = [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 2, 1];
      if (pat[s]) {
        const o = c.createOscillator(), g = c.createGain();
        o.type = 'sawtooth'; o.frequency.value = root * (pat[s] === 2 ? 3 : 2) * (s % 8 === 6 ? 1.5 : 1);
        this._env(g.gain, t, 0.006, s % 4 === 0 ? 0.16 : 0.1, step * 0.9);
        o.connect(g); g.connect(this.bassFilter); o.start(t); o.stop(t + step + 0.05);
        this.bassFilter.frequency.setValueAtTime(300 + 900 * int, t);
        this.bassFilter.frequency.exponentialRampToValueAtTime(220, t + step);
      }
      // low drum on 1 and the "and" of 2, plus 4
      if (s % 8 === 0 || s % 8 === 3 || (s === 14 && int > 0.4)) {
        this._tone(this.mCombat, t, { f0: 120, f1: 42, dur: 0.38, gain: s % 8 === 0 ? 0.42 : 0.28, a: 0.002 });
        this._noise(this.mCombat, t, { dur: 0.05, gain: 0.08, type: 'lowpass', f0: 1800 });
      }
      // snare-like hit on beats 2 and 4
      if ((s === 4 || s === 12) && int > 0.25) this._noise(this.mCombat, t, { dur: 0.18, gain: 0.12, type: 'bandpass', f0: 1500, q: 0.8 });
      // hats at higher intensity
      if (int > 0.55) this._noise(this.mCombat, t, { dur: 0.03, gain: s % 2 ? 0.025 : 0.04, type: 'highpass', f0: 7000 });
      // tension stab every bar
      if (s === 0) {
        const ch = (this._chord || CHORDS[0]).notes;
        for (const f of [ch[2] * 2, ch[3] * 2]) {
          const o = c.createOscillator(), g = c.createGain(), bf = c.createBiquadFilter();
          o.type = 'sawtooth'; o.frequency.value = f; bf.type = 'bandpass'; bf.frequency.value = f * 2; bf.Q.value = 1.5;
          g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.03 * int, t + 0.8); g.gain.linearRampToValueAtTime(0.0001, t + step * 16);
          o.connect(bf); bf.connect(g); g.connect(this.mCombat); o.start(t); o.stop(t + step * 16 + 0.1);
        }
      }
      ms.beat += step; ms.step++;
    }
  }
}

function prune(arr, now) {
  let w = 0;
  for (let i = 0; i < arr.length; i++) if (arr[i] > now) arr[w++] = arr[i];
  arr.length = w;
}
