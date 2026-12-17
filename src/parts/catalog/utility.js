// Utility: landing gear, docking clamp, sensors and antennas, tractor emitter, hangar door, scanner.
import * as THREE from 'three';
import { part, faces, shell, lamp, piston, bolts, plate4, dome, rib, C, GLOW, cbox, cyl, lathe, torus, hull } from './util.js';
import { pipe, quad } from '../kit.js';

const H = C / 2;

part({
  id: 'ut-gear', name: 'Landing Gear', category: 'utility', size: [1, 1, 1], tier: 1,
  mass: 0.9, hp: 50, cost: { iron: 8, plates: 1, circuits: 1 }, stats: { lift: 40 },
  attach: [{ at: [0, 0, 0], face: '+y' }], paintable: true, tags: ['surface'],
  mounts: [{ kind: 'dock', pos: [0, -H, 0.05], dir: [0, -1, 0], data: { type: 'gear' } }],
  desc: 'Oleo strut with a pivoting foot. Mount under the hull to land.',
  build(k) {
    k.dark(cbox(1.2, 0.12, 1.2, 0.04, [0, H - 0.06, 0]));
    k.paint(cbox(0.7, 0.2, 0.8, 0.06, [0, H - 0.22, -0.05]));
    // hinge bracket
    for (const s of [-1, 1]) k.dark(cbox(0.08, 0.3, 0.3, 0.02, [s * 0.18, H - 0.42, -0.2]));
    k.metal(cyl(0.07, 0.07, 0.48, 8, 'x', [0, H - 0.48, -0.2]));
    // strut: sleeve, polished rod, torque links
    k.paint(cyl(0.13, 0.15, 0.55, 8, 'y', [0, H - 0.75, -0.12]));
    k.trim(cyl(0.155, 0.155, 0.05, 8, 'y', [0, H - 1.03, -0.12]));
    k.metal(cyl(0.085, 0.085, 0.45, 8, 'y', [0, -0.3, -0.06]));
    k.dark(hull([[-0.03, -0.0, -0.22], [0.03, -0.0, -0.22], [-0.03, -0.18, -0.34], [0.03, -0.18, -0.34], [-0.03, -0.3, -0.12], [0.03, -0.3, -0.12]]));
    piston(k, [0, H - 0.45, 0.25], [0, -0.1, 0.02], 0.04);
    // foot
    k.metal(cyl(0.05, 0.05, 0.3, 8, 'x', [0, -0.56, -0.05]));
    k.dark(lathe([[0.42, -0.04], [0.42, 0.03], [0.34, 0.08], [0.12, 0.1]], 10, { at: [0, -H + 0.04, -0.05] }));
    k.paint(lathe([[0.12, 0.1], [0.12, 0.16], [0, 0.18]], 8, { at: [0, -H + 0.04, -0.05] }));
    k.decal('hazard', 0.6, 0.1, [0, H - 0.12, -0.452], [0, 0, -1], [0, 1, 0], [0, 0.21]);
    lamp(k, [0.25, H - 0.32, -0.45], [0, 0, -1], GLOW.white, 0.035);
  },
});

part({
  id: 'ut-clamp', name: 'Docking Clamp', category: 'utility', size: [2, 1, 2], tier: 2,
  mass: 3.5, hp: 160, cost: { iron: 18, titanium: 6, plates: 3, circuits: 3 }, stats: { dock: 1 },
  attach: faces([2, 1, 2], ['-y']), paintable: true,
  mounts: [{ kind: 'dock', pos: [0, H, 0], dir: [0, 1, 0], data: { type: 'clamp', size: 2 } }],
  desc: 'Hard-dock collar with four clamp jaws. Ships and stations lock on here.',
  build(k) {
    const W = 2 * C, w = W / 2;
    const oct = (r, y) => Array.from({ length: 8 }, (_, i) => { const a = (i + 0.5) / 8 * Math.PI * 2; return [Math.cos(a) * r, y, Math.sin(a) * r]; });
    k.dark(cbox(W, 0.14, W, 0.04, [0, -H + 0.07, 0]));
    k.paint(hull([...oct(w / Math.cos(Math.PI / 8) - 0.02, -H + 0.14), ...oct(1.3, -H + 0.5)]));
    k.metal(lathe([[1.15, 0], [1.2, 0.05], [1.2, 0.32], [1.08, 0.38], [0.95, 0.38], [0.95, 0.3]], 24, { at: [0, -H + 0.5, 0] }));
    k.dark(lathe([[0.95, 0.3], [0.9, 0.05], [0, 0.05]], 24, { at: [0, -H + 0.5, 0] }));
    k.glow(torus(1.02, 0.025, 24, 4, 'y', [0, -H + 0.9, 0]), GLOW.amber);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + Math.PI / 4;
      const g = hull([[1.1, 0, -0.18], [1.1, 0, 0.18], [1.36, 0, -0.2], [1.36, 0, 0.2], [1.12, 0.55, -0.14], [1.12, 0.55, 0.14], [1.0, 0.62, -0.12], [1.0, 0.62, 0.12], [1.3, 0.35, -0.2], [1.3, 0.35, 0.2]]);
      k.paint(g.rotateY(a).translate(0, -H + 0.5, 0));
      piston(k, [Math.cos(a) * 1.35, -H + 0.2, -Math.sin(a) * 1.35], [Math.cos(a) * 1.25, -H + 0.8, -Math.sin(a) * 1.25], 0.04);
    }
    for (let i = 0; i < 4; i++) {
      const a = i / 4 * Math.PI * 2;
      lamp(k, [Math.cos(a) * 1.36, -H + 0.38, Math.sin(a) * 1.36], [Math.cos(a), 0.8, Math.sin(a)], GLOW.amber, 0.035);
    }
    k.decal('dots', 0.5, 0.5, [0, -H + 0.554, 0], [0, 1, 0], [0, 0, -1]);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2;
      k.decal('hazard', 0.9, 0.14, [Math.sin(a) * 1.38, -H + 0.141, Math.cos(a) * 1.38], [0, 1, 0], [Math.sin(a), 0, Math.cos(a)], [0, 0.31]);
    }
  },
});

part({
  id: 'ut-dish', name: 'Sensor Dish', category: 'utility', size: [2, 2, 2], tier: 2,
  mass: 2.5, hp: 70, cost: { iron: 10, copper: 8, circuits: 4, optics: 3 }, stats: { sensor: 2200, power: -2 },
  attach: faces([2, 2, 2], ['-y'], c => c[1] === 0), paintable: true,
  mounts: [{ kind: 'sensor', pos: [0, 0.6, -0.6], dir: [0, 0.57, -0.82], data: { range: 2200 } }],
  desc: 'Steerable long-range dish on a gimbal. Spots ore and ships far out.',
  build(k) {
    const W = 2 * C, h = W / 2;
    k.paint(lathe([[1.0, 0], [1.05, 0.06], [0.95, 0.24], [0.5, 0.3]], 16, { at: [0, -h, 0] }));
    k.dark(cbox(1.6, 0.06, 1.6, 0.02, [0, -h + 0.03, 0]));
    k.metal(cyl(0.22, 0.26, 0.6, 12, 'y', [0, -h + 0.55, 0]));
    k.trim(cyl(0.28, 0.28, 0.08, 12, 'y', [0, -h + 0.3, 0]));
    // yoke
    k.dark(cbox(1.3, 0.14, 0.3, 0.04, [0, -h + 0.9, 0]));
    for (const s of [-1, 1]) k.dark(cbox(0.12, 0.62, 0.3, 0.03, [s * 0.6, -h + 1.22, 0]));
    // dish, tilted up-forward
    const tilt = new THREE.Euler(-0.96, 0, 0);
    const R = 1.25, depth = 0.36;
    const prof = []; for (let i = 0; i <= 6; i++) { const r = R * i / 6; prof.push([r, depth * (r / R) ** 2]); }
    const front = lathe(prof.slice().reverse(), 24, { smooth: true });
    const back = lathe(prof.map(([r, y]) => [r, y - 0.05]), 24, { smooth: true });
    const place = g => g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(tilt)).translate(0, 0.05, 0.15);
    k.paint(place(front));
    k.metal(place(back));
    k.trim(place(lathe([[R + 0.03, depth - 0.06], [R + 0.03, depth + 0.01], [R, depth + 0.01]], 24, {})));
    k.dark(place(cyl(0.5, 0.36, 0.18, 12, 'y', [0, -0.12, 0])));
    k.metal(cyl(0.07, 0.07, 1.25, 8, 'x', [0, -h + 1.45, 0]));
    // feed horn on three struts
    const focus = new THREE.Vector3(0, 0.95, 0).applyEuler(tilt).add(new THREE.Vector3(0, 0.05, 0.15));
    for (let i = 0; i < 3; i++) {
      const a = i / 3 * Math.PI * 2;
      const base = new THREE.Vector3(Math.cos(a) * R * 0.85, depth * 0.72, Math.sin(a) * R * 0.85).applyEuler(tilt).add(new THREE.Vector3(0, 0.05, 0.15));
      k.metal(pipe([base.toArray(), focus.toArray()], 0.025, 0.01, 5));
    }
    k.dark(place(cyl(0.12, 0.08, 0.22, 10, 'y', [0, 0.95, 0])));
    k.glow(place(cyl(0.06, 0.06, 0.02, 8, 'y', [0, 0.84, 0])), GLOW.cyan);
  },
});

part({
  id: 'ut-antenna', name: 'Antenna Array', category: 'utility', size: [1, 2, 1], tier: 1,
  mass: 0.6, hp: 30, cost: { iron: 4, copper: 6, circuits: 2 }, stats: { sensor: 700 },
  attach: [{ at: [0, 0, 0], face: '-y' }], paintable: true, tags: ['surface'],
  mounts: [{ kind: 'sensor', pos: [0, 1.3, 0], dir: [0, 1, 0], data: { range: 700 } }, { kind: 'light', pos: [0, 1.42, 0], dir: [0, 1, 0], data: { color: GLOW.red, blink: 1.5 } }],
  desc: 'Comms mast with dipole arrays and a beacon.',
  build(k) {
    const yb = -C;
    k.paint(cbox(1.0, 0.16, 1.0, 0.05, [0, yb + 0.08, 0]));
    k.dark(cyl(0.18, 0.24, 0.3, 8, 'y', [0, yb + 0.31, 0]));
    k.metal(cyl(0.05, 0.09, 2.3, 8, 'y', [0, yb + 1.6, 0]));
    for (const [y, L] of [[-0.3, 1.2], [0.25, 0.95], [0.75, 0.7]]) {
      k.metal(cbox(L, 0.035, 0.035, 0.01, [0, y, 0]));
      k.metal(cbox(0.035, 0.035, L * 0.8, 0.01, [0, y + 0.12, 0]));
      for (const s of [-1, 1]) { k.dark(cbox(0.05, 0.18, 0.05, 0.01, [s * L / 2, y, 0])); k.dark(cbox(0.05, 0.18, 0.05, 0.01, [0, y + 0.12, s * L * 0.4])); }
    }
    k.dark(cbox(0.3, 0.2, 0.06, 0.02, [0, yb + 0.75, 0.12]));
    k.glow(quad(0.18, 0.05, [0, yb + 0.75, 0.152], [0, 0, 1]), GLOW.green);
    lamp(k, [0, 1.36, 0], [0, 1, 0], GLOW.red, 0.05);
    k.decal('hazard', 0.8, 0.1, [0, yb + 0.08, -0.5], [0, 0, -1], [0, 1, 0], [0, 0.28]);
  },
});

part({
  id: 'ut-tractor', name: 'Tractor Emitter', category: 'utility', size: [1, 1, 2], tier: 2,
  mass: 2.2, hp: 80, cost: { copper: 14, titanium: 4, circuits: 5, optics: 3, crystal: 2 }, stats: { tractor: 320, power: -6 },
  attach: faces([1, 1, 2], ['+z', '-y', '+x', '-x', '+y'], (c, f) => f === '+z' || c[2] === 1), paintable: true,
  mounts: [{ kind: 'tractor', pos: [0, 0, -1.5], dir: [0, 0, -1], data: { range: 320 } }],
  desc: 'Graviton projector. Pulls loot, ore and pods into the hold.',
  build(k) {
    // rear housing (attach cell)
    k.dark(cbox(C, C, 0.14, 0.04, [0, 0, 1.43]));
    k.paint(cbox(C - 0.08, C - 0.08, 1.25, 0.12, [0, 0, 0.72]));
    // emitter body
    k.paint(lathe([[0.62, 0.1], [0.66, 0.3], [0.6, 0.95], [0.52, 1.1]], 16, { axis: '-z', at: [0, 0, 0.1] }));
    k.dark(lathe([[0.52, 1.1], [0.42, 1.12], [0.42, 1.0]], 16, { axis: '-z', at: [0, 0, 0.1] }));
    for (const [z, r] of [[-0.25, 0.69], [-0.6, 0.66]]) {
      k.metal(torus(r, 0.05, 16, 6, 'z', [0, 0, z]));
      k.glow(torus(r - 0.06, 0.018, 16, 4, 'z', [0, 0, z]), GLOW.tractor);
    }
    // concentric projector rings at the mouth
    k.metal(lathe([[0.4, 0], [0.4, 0.12], [0.3, 0.16], [0.3, 0.06]], 16, { axis: '-z', at: [0, 0, -1.02] }));
    k.metal(lathe([[0.22, 0], [0.22, 0.22], [0.16, 0.24], [0.16, 0.08]], 14, { axis: '-z', at: [0, 0, -1.02] }));
    k.glow(lathe([[0.29, 0.02], [0.23, 0.02]], 16, { axis: '-z', at: [0, 0, -1.04] }), GLOW.tractor);
    k.glass(lathe([[0.15, 0.0], [0.12, 0.3], [0.0, 0.42]], 12, { axis: '-z', smooth: true, at: [0, 0, -1.04] }));
    k.decal('warn', 0.36, 0.36, [C / 2 - 0.04, 0.2, 0.8], [1, 0, 0], [0, 1, 0]);
    k.decal('stencil', 0.6, 0.3, [-(C / 2 - 0.04), 0.1, 0.8], [-1, 0, 0], [0, 1, 0]);
  },
});

part({
  id: 'ut-hangar', name: 'Hangar Bay Door', category: 'utility', size: [4, 3, 1], tier: 4,
  mass: 22, hp: 900, cost: { titanium: 40, plates: 24, circuits: 8, iridium: 4 }, stats: { dock: 2, hangar: 1 },
  attach: faces([4, 3, 1], ['+z', '+x', '-x', '+y', '-y']), paintable: true,
  mounts: [{ kind: 'dock', pos: [0, -0.4, -H], dir: [0, 0, -1], data: { type: 'hangar', w: 5, h: 3.4 } },
    { kind: 'light', pos: [-2.75, 1.9, -H], dir: [0, 0, -1], data: { color: GLOW.amber, blink: 0.8 } }, { kind: 'light', pos: [2.75, 1.9, -H], dir: [0, 0, -1], data: { color: GLOW.amber, blink: 0.8 } }],
  desc: 'Armoured bay door for carriers and stations. Small craft launch and land here.',
  build(k) {
    const W = 4 * C, Hh = 3 * C, w = W / 2, h = Hh / 2;
    // heavy frame
    k.dark(cbox(W - 0.4, Hh - 0.4, 0.3, 0.04, [0, 0, H - 0.15]));
    k.paint(cbox(W, 0.5, C, 0.12, [0, h - 0.25, 0]));
    k.paint(cbox(W, 0.36, C, 0.1, [0, -h + 0.18, 0]));
    for (const s of [-1, 1]) k.paint(cbox(0.5, Hh - 0.86, C, 0.1, [s * (w - 0.25), -0.07, 0]));
    // inner chamfered lip
    k.metal(cbox(W - 0.94, 0.08, 0.3, 0.02, [0, h - 0.54, -H + 0.25]));
    // door segments (horizontal slats)
    const top = h - 0.5, bot = -h + 0.36, n = 6, sh = (top - bot) / n;
    for (let i = 0; i < n; i++) {
      const y = bot + sh * (i + 0.5);
      k.paint(cbox(W - 1.04, sh - 0.06, 0.22, 0.05, [0, y, -0.1]));
      k.dark(cbox(W - 1.04, 0.05, 0.12, 0.01, [0, y + sh / 2, -0.06]));
      for (const s of [-1, 1]) k.metal(cbox(0.12, sh * 0.5, 0.06, 0.02, [s * (w - 0.7), y, -0.24]));
    }
    // actuators and approach lights
    for (const s of [-1, 1]) {
      piston(k, [s * (w - 0.25), h - 0.6, -0.55], [s * (w - 0.3), -h + 0.6, -0.55], 0.07);
      for (let i = 0; i < 5; i++) k.glow(quad(0.12, 0.18, [s * (w - 0.25), -h + 0.8 + i * 0.55, -H], [0, 0, -1]), GLOW.amber);
      lamp(k, [s * (w - 0.25), h - 0.25, -H + 0.12], [0, 0, -1], GLOW.amber, 0.06);
    }
    k.decal('hazard', W - 0.2, 0.2, [0, -h + 0.18, -H], [0, 0, -1], [0, 1, 0], [0, 1]);
    k.decal('hazard', W - 0.2, 0.2, [0, h - 0.25, -H], [0, 0, -1], [0, 1, 0], [0, 1]);
    k.decal('num5', 1.4, 0.7, [0, 0.35, -0.212], [0, 0, -1], [0, 1, 0]);
    k.decal('noStep', 1.0, 0.25, [0, -0.85, -0.212], [0, 0, -1], [0, 1, 0]);
  },
});

part({
  id: 'ut-scanner', name: 'Scanner Dome', category: 'utility', size: [2, 1, 2], tier: 3,
  mass: 3, hp: 90, cost: { titanium: 8, circuits: 8, optics: 6, crystal: 3 }, stats: { sensor: 2800, power: -4 },
  attach: faces([2, 1, 2], ['-y']), paintable: true,
  mounts: [{ kind: 'sensor', pos: [0, 0.4, 0], dir: [0, 1, 0], data: { range: 2800, omni: true } }],
  desc: 'Omnidirectional survey dome. Reveals ore types and cloaked contacts nearby.',
  build(k) {
    const W = 2 * C;
    k.dark(cbox(W, 0.12, W, 0.04, [0, -H + 0.06, 0]));
    k.paint(lathe([[1.46, 0], [1.46, 0.12], [1.36, 0.3], [1.15, 0.36]], 8, { at: [0, -H + 0.12, 0], phi: Math.PI / 8 }));
    k.dark(lathe([[1.16, 0.36], [1.1, 0.4], [1.02, 0.4]], 24, { at: [0, -H + 0.12, 0] }));
    k.glow(torus(1.06, 0.02, 24, 3, 'y', [0, -H + 0.53, 0]), GLOW.cyan);
    const y0 = -H + 0.5;
    k.glass(dome(1.0, 0.95, 1.0, [0, y0, 0], 20, 7));
    for (let i = 0; i < 6; i++) {
      const g = new THREE.TorusGeometry(1.0, 0.025, 3, 12, Math.PI).scale(1, 0.95, 1).rotateY(i / 6 * Math.PI);
      k.dark(g.translate(0, y0, 0));
    }
    k.dark(torus(0.86, 0.025, 16, 3, 'y', [0, y0 + 0.48, 0]));
    k.metal(cyl(0.14, 0.14, 0.06, 10, 'y', [0, y0 + 0.96, 0]));
    for (let i = 0; i < 4; i++) {
      const a = i / 4 * Math.PI * 2 + Math.PI / 4;
      lamp(k, [Math.cos(a) * 1.3, -H + 0.38, Math.sin(a) * 1.3], [Math.cos(a), 1, Math.sin(a)], GLOW.cyan, 0.035);
    }
  },
});
