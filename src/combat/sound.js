// Weapon sounds. Uses sfx.weapon(type, pos, volume) when the audio module provides it, otherwise
// falls back to the synth blips that already exist. Volume falls off with distance from the listener.
const MIN_GAP = { cannon: 0.05, flak: 0.06, hit: 0.06, pulse: 0.05, shield: 0.08 };

export function createSound(sfx, listener) {
  const last = {};
  return function play(type, pos, vol = 1) {
    if (!sfx) return;
    let v = vol;
    if (pos && listener()) {
      const d = pos.distanceTo(listener());
      v *= Math.max(0, 1 - d / 1600) ** 1.5;
      if (v < 0.03) return;
    }
    const now = performance.now() / 1000, gap = MIN_GAP[type] ?? 0.03;
    if (now - (last[type] || 0) < gap) return;
    last[type] = now;
    if (typeof sfx.weapon === 'function') { sfx.weapon(type, pos, v); return; }
    switch (type) {
      case 'pulse': sfx.blip?.(1250, 0.07, 'triangle', 0.05 * v); break;
      case 'cannon': sfx.boom?.(0.1 * v, 0.07, 2600); break;
      case 'rail': sfx.boom?.(0.32 * v, 0.55, 5000); sfx.blip?.(160, 0.3, 'sawtooth', 0.07 * v); break;
      case 'charge': sfx.blip?.(260, 0.25, 'sawtooth', 0.03 * v); break;
      case 'missile': sfx.boom?.(0.16 * v, 0.45, 900); break;
      case 'torpedo': sfx.boom?.(0.26 * v, 0.9, 500); break;
      case 'flak': sfx.boom?.(0.07 * v, 0.06, 1800); break;
      case 'plasma': sfx.blip?.(200, 0.22, 'sawtooth', 0.07 * v); break;
      case 'nova': sfx.boom?.(0.9 * v, 2.6, 3200); sfx.blip?.(55, 1.2, 'sine', 0.3 * v); break;
      case 'enemy': sfx.zap?.(v); break;
      case 'explosion': sfx.boom?.(0.45 * v); break;
      case 'bigExplosion': sfx.boom?.(0.8 * v, 2, 1800); break;
      case 'hit': sfx.blip?.(2400, 0.03, 'square', 0.018 * v); break;
      case 'shield': sfx.blip?.(520, 0.06, 'sine', 0.035 * v); break;
      case 'lock': sfx.blip?.(1760, 0.05, 'sine', 0.05 * v); break;
      case 'locked': sfx.blip?.(2350, 0.14, 'sine', 0.08 * v); break;
      case 'empty': sfx.blip?.(140, 0.14, 'square', 0.06 * v); break;
      case 'warn': sfx.blip?.(330, 0.3, 'square', 0.08 * v); break;
    }
  };
}
