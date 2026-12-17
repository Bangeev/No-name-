// All sound is synthesized with WebAudio: no audio files.
export class Sfx {
  init() {
    if (this.ctx) { this.ctx.resume?.(); return; }
    try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; }
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = 0.55; this.master.connect(c.destination);
    // engine: two detuned saws through a lowpass
    this.engGain = c.createGain(); this.engGain.gain.value = 0;
    this.engFilter = c.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 300;
    for (const f of [48, 48.7, 96.3]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(this.engFilter); o.start(); }
    this.engFilter.connect(this.engGain); this.engGain.connect(this.master);
    // laser: buzzing square with a wobble
    this.lasGain = c.createGain(); this.lasGain.gain.value = 0;
    const lf = c.createBiquadFilter(); lf.type = 'bandpass'; lf.frequency.value = 900; lf.Q.value = 3;
    const lo = c.createOscillator(); lo.type = 'square'; lo.frequency.value = 180;
    const wob = c.createOscillator(); wob.frequency.value = 23; const wg = c.createGain(); wg.gain.value = 40;
    wob.connect(wg); wg.connect(lo.frequency); lo.connect(lf); lf.connect(this.lasGain); this.lasGain.connect(this.master);
    lo.start(); wob.start();
    // ambient pad
    const pad = c.createGain(); pad.gain.value = 0.05; pad.connect(this.master);
    for (const f of [55, 82.4, 110.2]) {
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const g = c.createGain(); g.gain.value = 0.3;
      const l = c.createOscillator(); l.frequency.value = 0.05 + Math.random() * 0.08;
      const lg = c.createGain(); lg.gain.value = 0.25; l.connect(lg); lg.connect(g.gain);
      o.connect(g); g.connect(pad); o.start(); l.start();
    }
  }
  set muted(v) { this._m = v; if (this.master) this.master.gain.value = v ? 0 : 0.55; }
  get muted() { return !!this._m; }
  engine(throttle, boost) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.engGain.gain.setTargetAtTime(0.03 + 0.07 * throttle + (boost ? 0.04 : 0), t, 0.1);
    this.engFilter.frequency.setTargetAtTime(220 + 700 * throttle + (boost ? 600 : 0), t, 0.15);
  }
  laser(on) { if (this.ctx) this.lasGain.gain.setTargetAtTime(on ? 0.05 : 0, this.ctx.currentTime, 0.03); }
  blip(freq = 880, dur = 0.12, type = 'sine', vol = 0.12) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * 1.5, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }
  thud() { this.blip(90, 0.25, 'triangle', 0.25); }
  noiseBuf() {
    if (this._noise) return this._noise;
    const c = this.ctx, b = c.createBuffer(1, c.sampleRate * 1.2, c.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return (this._noise = b);
  }
  // Pirate blaster: a falling sawtooth chirp.
  zap(vol = 1) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(1500, t); o.frequency.exponentialRampToValueAtTime(220, t + 0.16);
    g.gain.setValueAtTime(0.05 * vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.2);
  }
  // Filtered noise burst for explosions and hull hits.
  boom(vol = 0.45, dur = 1.1, from = 1400) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noiseBuf();
    f.type = 'lowpass'; f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(50, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t); s.stop(t + dur + 0.05);
  }
  hit(shield) { if (shield) this.blip(240, 0.12, 'sine', 0.14); else { this.boom(0.35, 0.3, 900); this.blip(70, 0.2, 'triangle', 0.25); } }
}
