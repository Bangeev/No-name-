import * as THREE from 'three';
import { mulberry32 } from './noise.js';

function make(w, h, draw, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
export function repeat(tex, x, y) {
  const t = tex.clone();
  t.repeat.set(x, y);
  t.needsUpdate = true;
  return t;
}
// Grey hull plating with seams and rivets.
export function panelTexture(seed = 1) {
  const r = mulberry32(seed);
  return make(512, 512, (g, w, h) => {
    g.fillStyle = '#b9c0c9'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      const x = Math.floor(r() * 16) * 32, y = Math.floor(r() * 16) * 32;
      const s = 160 + Math.floor(r() * 60);
      g.fillStyle = `rgb(${s},${s + 4},${s + 10})`;
      g.fillRect(x, y, 32 * (1 + Math.floor(r() * 4)), 32 * (1 + Math.floor(r() * 3)));
    }
    g.strokeStyle = 'rgba(35,40,50,.6)'; g.lineWidth = 2;
    for (let i = 0; i <= 8; i++) {
      g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64, h); g.stroke();
      g.beginPath(); g.moveTo(0, i * 64); g.lineTo(w, i * 64); g.stroke();
    }
    g.lineWidth = 1;
    for (let i = 0; i < 50; i++) {
      const x = Math.floor(r() * 16) * 32, y = Math.floor(r() * 16) * 32;
      g.strokeRect(x + 0.5, y + 0.5, 32 * (1 + Math.floor(r() * 3)), 32 * (1 + Math.floor(r() * 2)));
    }
    g.fillStyle = 'rgba(25,28,36,.7)';
    for (let i = 0; i < 400; i++) g.fillRect(Math.floor(r() * w), Math.floor(r() * h), 2, 2);
    for (let i = 0; i < 6; i++) { // hazard stripes
      const x = Math.floor(r() * 8) * 64, y = Math.floor(r() * 8) * 64;
      for (let k = 0; k < 6; k++) { g.fillStyle = k % 2 ? '#2a2f38' : '#e8b33a'; g.fillRect(x + k * 10, y + 54, 10, 8); }
    }
  });
}
// Black with lit windows: used as an emissive map.
export function windowTexture(seed = 2) {
  const r = mulberry32(seed);
  return make(512, 512, (g, w) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, w);
    for (let row = 0; row < 16; row++) {
      if (r() < 0.5) continue;
      const y = row * 32 + 12;
      for (let x = 4; x < w; x += 12) {
        if (r() < 0.3) continue;
        const warm = r() < 0.75;
        g.fillStyle = warm ? `rgba(255,${190 + r() * 50 | 0},${120 + r() * 60 | 0},${0.5 + r() * 0.5})`
                           : `rgba(140,220,255,${0.5 + r() * 0.5})`;
        g.fillRect(x, y, 7, 5);
      }
    }
  });
}
export function solarTexture() {
  return make(256, 256, (g, w) => {
    g.fillStyle = '#0a1638'; g.fillRect(0, 0, w, w);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const grd = g.createLinearGradient(x * 32, y * 32, x * 32 + 32, y * 32 + 32);
      grd.addColorStop(0, '#1d3a7a'); grd.addColorStop(1, '#0c1a44');
      g.fillStyle = grd; g.fillRect(x * 32 + 2, y * 32 + 2, 28, 28);
    }
    g.strokeStyle = '#9fb2d8'; g.lineWidth = 1;
    for (let i = 0; i <= 8; i++) { g.strokeRect(0, i * 32, w, 0.5); g.strokeRect(i * 32, 0, 0.5, w); }
  });
}
