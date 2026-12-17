// Engines: chemical bells from micro to capital, an ion drive, an afterburner and an RCS quad.
// Nozzles exhaust toward +Z and end flush with the rear face of the footprint; thruster mounts sit at
// the nozzle exit. The front cell of each engine is a full-width housing so it attaches on any side.
import * as THREE from 'three';
import { part, faces, shell, bell, lamp, piston, bolts, nacelle, C, GLOW, cbox, cyl, lathe, torus, hull } from './util.js';
import { pipe, prism } from '../kit.js';

const thr = (pos, size, dir = [0, 0, 1]) => ({ kind: 'thruster', pos, dir, data: { size } });

// Shared: a mounting housing occupying the front of the engine (flush to -z and the sides).
function housing(k, w, h, len, zFront, o = {}) { return nacelle(k, w, h, len, zFront, o); }

part({
  id: 'eng-micro', name: 'Micro Thruster', category: 'engine', size: [1, 1, 1], tier: 1,
  mass: 0.6, hp: 25, cost: { iron: 6, copper: 4, plates: 1 },
  stats: { thrust: 260, power: -1 },
  attach: faces([1, 1, 1], ['-z', '+x', '-x', '+y', '-y']),
  mounts: [thr([0, 0, 0.75], 0.36)], paintable: true,
  desc: 'Cheap, light kick for drones and starter craft.',
  build(k) {
    const { zc } = housing(k, C, C, 0.62, -C / 2);
    k.dark(lathe([[0.4, 0], [0.4, 0.2], [0.3, 0.26]], 12, { axis: 'z', at: [0, 0, -0.13] }));
    bell(k, 0.15, 0.33, 0.62, [0, 0, 0.13], { seg: 10 });
    k.decal('hazard', 0.8, 0.1, [0, C / 2, zc], [0, 1, 0], [0, 0, -1], [0, 0.28]);
  },
});

part({
  id: 'eng-s', name: 'Ember S Drive', category: 'engine', size: [1, 1, 2], tier: 1,
  mass: 1.4, hp: 45, cost: { iron: 10, copper: 8, plates: 2, circuits: 1 },
  stats: { thrust: 700, power: -2 },
  attach: faces([1, 1, 2], ['-z', '+x', '-x', '+y', '-y'], c => c[2] === 0),
  mounts: [thr([0, 0, 1.5], 0.6)], paintable: true,
  desc: 'Compact chemical drive. The workhorse of light craft.',
  build(k) {
    const { zc } = housing(k, C, C, 1.35, -1.5);
    // combustion chamber and turbopump
    k.dark(cyl(0.46, 0.5, 0.5, 14, 'z', [0, 0, 0.05]));
    k.metal(cyl(0.36, 0.36, 0.4, 14, 'z', [0, 0, 0.4]));
    k.trim(torus(0.5, 0.035, 14, 4, 'z', [0, 0, -0.18]));
    for (const s of [-1, 1]) {
      k.metal(pipe([[s * 0.55, 0.5, -0.2], [s * 0.55, 0.5, 0.25], [s * 0.3, 0.34, 0.5]], 0.045, 0.12, 6));
      k.dark(cbox(0.2, 0.26, 0.34, 0.03, [s * 0.5, -0.42, 0.05]));
    }
    bell(k, 0.26, 0.6, 0.92, [0, 0, 0.58], { seg: 16 });
    k.decal('vent', 0.6, 0.3, [0, C / 2, zc - 0.1], [0, 1, 0], [0, 0, -1]);
    for (const s of [-1, 1]) k.decal('hazard', 0.8, 0.1, [s * C / 2, 0.3, zc], [s, 0, 0], [0, 1, 0], [0, 0.28]);
  },
});

part({
  id: 'eng-m', name: 'Torrent M Drive', category: 'engine', size: [2, 2, 3], tier: 2,
  mass: 6, hp: 160, cost: { iron: 30, titanium: 10, plates: 8, circuits: 3 },
  stats: { thrust: 3000, power: -6 },
  attach: faces([2, 2, 3], ['-z', '+x', '-x', '+y', '-y'], c => c[2] === 0),
  mounts: [thr([0, 0, 2.25], 1.25)], paintable: true,
  desc: 'Gimballed mid-size drive for gunships and haulers.',
  build(k) {
    const W = 2 * C;
    const { zc } = housing(k, W, W, 2.3, -2.25);
    // turbopumps either side, feeding the chamber
    for (const s of [-1, 1]) {
      k.metal(cyl(0.26, 0.26, 0.9, 12, 'z', [s * 0.95, 0.9, 0.45]));
      k.dark(cyl(0.3, 0.3, 0.12, 12, 'z', [s * 0.95, 0.9, 0.0]));
      k.metal(pipe([[s * 0.95, 0.9, 0.9], [s * 0.95, 0.9, 1.05], [s * 0.6, 0.55, 1.1]], 0.07, 0.15, 6));
      k.metal(pipe([[s * 1.1, -0.95, 0.05], [s * 1.1, -0.95, 0.6], [s * 0.6, -0.6, 0.95]], 0.06, 0.15, 6));
    }
    k.dark(cyl(0.85, 0.95, 0.6, 16, 'z', [0, 0, 0.35]));
    k.trim(torus(0.92, 0.05, 16, 4, 'z', [0, 0, 0.08]));
    k.metal(cyl(0.62, 0.62, 0.45, 16, 'z', [0, 0, 0.85]));
    // gimbal actuators
    for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
      const cx = Math.cos(a), cy = Math.sin(a);
      piston(k, [cx * 0.9, cy * 0.9, 0.2], [cx * 0.72, cy * 0.72, 1.25], 0.045);
    }
    bell(k, 0.46, 1.25, 1.2, [0, 0, 1.05], { seg: 20 });
    k.decal('warn', 0.45, 0.45, [W / 2, 0.45, zc], [1, 0, 0], [0, 1, 0]);
    k.decal('stencil', 0.8, 0.4, [-W / 2, 0.45, zc], [-1, 0, 0], [0, 1, 0]);
    k.decal('hazard', 1.7, 0.14, [0, W / 2, zc + 0.42], [0, 1, 0], [0, 0, -1], [0, 0.6]);
    k.decal('vent', 1.0, 0.5, [0, W / 2, zc - 0.15], [0, 1, 0], [0, 0, -1]);
  },
});

part({
  id: 'eng-l', name: 'Bastion L Drive', category: 'engine', size: [3, 3, 4], tier: 3,
  mass: 18, hp: 420, cost: { iron: 60, titanium: 30, plates: 20, circuits: 8, cores: 1 },
  stats: { thrust: 9500, power: -14 },
  attach: faces([3, 3, 4], ['-z', '+x', '-x', '+y', '-y'], c => c[2] === 0),
  mounts: [thr([0, 0, 3], 1.95)], paintable: true,
  desc: 'Heavy main drive for frigates and bulk freighters.',
  build(k) {
    const W = 3 * C;
    const { zc } = housing(k, W, W, 3.0, -3);
    // armoured collar with ribs
    k.dark(lathe([[1.75, 0], [1.95, 0.25], [1.95, 0.9], [1.6, 1.1]], 20, { axis: 'z', at: [0, 0, -0.05] }));
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2 + Math.PI / 8;
      k.paint(cbox(0.22, 0.32, 1.0, 0.04, [0, 0, 0]).translate(0, 1.95, 0).rotateZ(a).translate(0, 0, 0.42));
    }
    // twin turbopumps and feed lines
    for (const s of [-1, 1]) {
      k.metal(cyl(0.34, 0.34, 1.3, 12, 'z', [s * 1.6, 1.55, 0.6]));
      k.trim(torus(0.35, 0.04, 12, 4, 'z', [s * 1.6, 1.55, 0.2]));
      k.metal(pipe([[s * 1.6, 1.55, 1.25], [s * 1.6, 1.55, 1.5], [s * 0.85, 0.85, 1.7]], 0.09, 0.2, 6));
      k.metal(pipe([[s * 1.75, -1.5, 0.0], [s * 1.75, -1.5, 1.0], [s * 0.9, -0.9, 1.55]], 0.08, 0.2, 6));
    }
    k.metal(cyl(0.95, 0.95, 0.6, 20, 'z', [0, 0, 1.4]));
    for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) piston(k, [Math.cos(a) * 1.45, Math.sin(a) * 1.45, 0.9], [Math.cos(a) * 1.05, Math.sin(a) * 1.05, 1.95], 0.07);
    bell(k, 0.72, 1.92, 1.45, [0, 0, 1.55], { seg: 24 });
    k.decal('num3', 1.1, 0.55, [W / 2, 0.6, zc], [1, 0, 0], [0, 1, 0]);
    k.decal('radiation', 0.55, 0.55, [-W / 2, 0.6, zc], [-1, 0, 0], [0, 1, 0]);
    k.decal('hazard', 2.6, 0.16, [0, W / 2, zc + 0.45], [0, 1, 0], [0, 0, -1], [0, 0.9]);
    k.decal('grille', 1.4, 0.6, [0, W / 2, zc - 0.15], [0, 1, 0], [0, 0, -1]);
  },
});

part({
  id: 'eng-ion', name: 'Lumen Ion Drive', category: 'engine', size: [2, 2, 3], tier: 2,
  mass: 4, hp: 110, cost: { titanium: 10, copper: 15, circuits: 6, optics: 2, crystal: 3 },
  stats: { thrust: 1800, power: -14 },
  attach: faces([2, 2, 3], ['-z', '+x', '-x', '+y', '-y'], c => c[2] === 0),
  mounts: [thr([0, 0, 2.25], 1.2)], paintable: true,
  desc: 'Gridded ion emitter. Quiet, efficient, power hungry.',
  build(k) {
    const W = 2 * C;
    const { zc } = housing(k, W, W, 2.0, -2.25);
    // octagonal accelerator body
    const oct = n => Array.from({ length: 8 }, (_, i) => { const a = (i + 0.5) / 8 * Math.PI * 2; return [Math.cos(a) * n, Math.sin(a) * n]; });
    k.dark(prism(oct(1.2).map(([x, y]) => [x, y]), 2.5, 'z', 0.06, [0, 0, 0.98]));
    // magnetic coil rings with glowing gaps
    for (const z of [0.05, 0.75, 1.45]) {
      k.metal(lathe([[1.3, 0], [1.38, 0.08], [1.38, 0.3], [1.3, 0.38]], 8, { axis: 'z', at: [0, 0, z], phi: Math.PI / 8 }));
      k.glow(lathe([[1.24, 0.42], [1.24, 0.5]], 8, { axis: 'z', at: [0, 0, z], phi: Math.PI / 8 }), GLOW.ion);
    }
    // emitter grid face
    k.metal(lathe([[1.1, 0], [1.22, 0.05], [1.22, 0.1], [1.05, 0.14]], 24, { axis: 'z', at: [0, 0, 2.1] }));
    k.glow(lathe([[1.04, 0.05], [0, 0.05]], 24, { axis: 'z', at: [0, 0, 2.08] }), GLOW.ion);
    for (let i = -3; i <= 3; i++) {
      const L = 2 * Math.sqrt(Math.max(0, 1.04 ** 2 - (i * 0.27) ** 2));
      k.dark(cbox(L, 0.035, 0.05, 0, [0, i * 0.27, 2.17]));
      k.dark(cbox(0.035, L, 0.05, 0, [i * 0.27, 0, 2.17]));
    }
    for (const s of [-1, 1]) k.decal('danger', 1.0, 0.25, [s * W / 2, 0.45, zc], [s, 0, 0], [0, 1, 0]);
    k.decal('grille', 1.0, 0.5, [0, W / 2, zc], [0, 1, 0], [0, 0, -1]);
  },
});

part({
  id: 'eng-burner', name: 'Wrath Afterburner', category: 'engine', size: [2, 2, 4], tier: 3,
  mass: 8, hp: 180, cost: { titanium: 24, plates: 12, circuits: 5, cores: 1, helium3: 6 },
  stats: { thrust: 5200, power: -10 },
  attach: faces([2, 2, 4], ['-z', '+x', '-x', '+y', '-y'], c => c[2] === 0),
  mounts: [thr([0, 0, 3], 0.95, [0, 0, 1])], paintable: true, tags: ['afterburner'],
  desc: 'Reheat drive with a variable petal nozzle. Brutal acceleration.',
  build(k) {
    const W = 2 * C;
    const { zc } = housing(k, W, W, 1.8, -3);
    // long cowled body tapering into the nozzle
    k.paint(lathe([[1.25, 0], [1.3, 0.15], [1.3, 1.9], [1.15, 2.3]], 16, { axis: 'z', at: [0, 0, -1.25], phi: Math.PI / 16 }));
    k.dark(lathe([[1.15, 0], [1.15, 0.2]], 16, { axis: 'z', at: [0, 0, 1.05], phi: Math.PI / 16 }));
    for (const z of [-0.4, 0.4]) k.trim(lathe([[1.33, 0], [1.36, 0.04], [1.36, 0.12], [1.33, 0.16]], 16, { axis: 'z', at: [0, 0, z], phi: Math.PI / 16 }));
    // petals: 12 overlapping plates forming the convergent-divergent nozzle
    const n = 12;
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2;
      const pts = [];
      for (const [r, z, w] of [[1.12, 1.2, 0.62], [0.95, 2.25, 0.5]]) for (const s of [-1, 1]) for (const t of [0, 0.05]) pts.push([s * w / 2, r + t, z]);
      k.metal(hull(pts).rotateZ(a));
    }
    k.dark(lathe([[0.92, 2.2], [0.8, 1.6], [0.55, 1.3]], 16, { axis: 'z' }));
    // flame holder rings glowing inside
    k.glow(torus(0.5, 0.04, 16, 4, 'z', [0, 0, 1.45]), GLOW.burner);
    k.glow(torus(0.28, 0.035, 12, 4, 'z', [0, 0, 1.4]), GLOW.burner);
    k.glow(lathe([[0.58, 1.3], [0, 1.3]], 16, { axis: 'z' }), '#ff7a2a');
    for (const s of [-1, 1]) {
      piston(k, [s * 1.2, 0.2, 0.5], [s * 1.02, 0.2, 1.55], 0.05);
      piston(k, [0.2, s * 1.2, 0.5], [0.2, s * 1.02, 1.55], 0.05);
    }
    k.decal('hazardRed', 1.6, 0.12, [0, W / 2, zc + 0.3], [0, 1, 0], [0, 0, -1], [0, 0.55]);
    for (const s of [-1, 1]) k.decal('wing', 0.55, 0.55, [s * W / 2, 0.35, zc], [s, 0, 0], [0, 1, 0]);
  },
});

part({
  id: 'eng-rcs', name: 'RCS Quad', category: 'engine', size: [1, 1, 1], tier: 1,
  mass: 0.5, hp: 20, cost: { iron: 4, copper: 6, circuits: 1 },
  stats: { turn: 80, power: -1 },
  attach: [{ at: [0, 0, 0], face: '-y' }],
  mounts: [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].map(d => thr([d[0] * 0.74, -0.33, d[2] * 0.74], 0.12, d)),
  paintable: true, tags: ['surface'],
  desc: 'Four-way attitude jets. Mount far from the centre for more turn.',
  build(k) {
    k.dark(cbox(1.3, 0.14, 1.3, 0.04, [0, -0.68, 0]));
    k.paint(cbox(0.78, 0.62, 0.78, 0.1, [0, -0.32, 0]));
    k.paint(lathe([[0.34, 0], [0.31, 0.1], [0.18, 0.16]], 12, { at: [0, -0.01, 0] }));
    k.dark(cyl(0.12, 0.12, 0.1, 8, 'y', [0, 0.19, 0]));
    k.glow(cyl(0.06, 0.06, 0.03, 8, 'y', [0, 0.25, 0]), GLOW.amber);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ax = dx ? (dx > 0 ? 'x' : '-x') : (dz > 0 ? 'z' : '-z');
      const g = lathe([[0.07, 0], [0.11, 0.1], [0.14, 0.2], [0.11, 0.2], [0.06, 0.04]], 8, { axis: ax });
      k.metal(g.translate(dx * 0.53, -0.33, dz * 0.53));
      k.glow(lathe([[0.065, 0.03], [0, 0.03]], 8, { axis: ax }).translate(dx * 0.53, -0.33, dz * 0.53), GLOW.engine);
    }
    k.decal('warn', 0.22, 0.22, [0.22, -0.32, -0.39], [0, 0, -1], [0, 1, 0]);
  },
});

part({
  id: 'eng-capital', name: 'Titan Engine Bank', category: 'engine', size: [3, 3, 5], tier: 4,
  mass: 70, hp: 1600, cost: { titanium: 120, iridium: 20, plates: 60, circuits: 25, cores: 6, exotic: 2 },
  stats: { thrust: 32000, power: -40 },
  attach: faces([3, 3, 5], ['-z', '+x', '-x', '+y', '-y'], c => c[2] <= 1),
  mounts: [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y]) => thr([x * 1.08, y * 1.08, 3.75], 0.95)),
  paintable: true,
  desc: 'Four-chamber capital drive with integrated heat sinks.',
  build(k) {
    const W = 3 * C;
    const { zc } = housing(k, W, W, 4.2, -3.75, { full: 2 * C - 0.16 });
    // armoured rear frame around the four bells
    k.dark(cbox(W - 0.3, W - 0.3, 1.2, 0.1, [0, 0, 1.0]));
    for (const s of [-1, 1]) {
      k.paint(cbox(W, 0.35, 1.6, 0.08, [0, s * (W / 2 - 0.175), 1.15]));
      // radiator fins
      for (let i = 0; i < 6; i++) k.metal(cbox(0.05, 0.9, 1.25, 0.015, [s * (W / 2 - 0.12), (i - 2.5) * 0.36 * 0.8, 1.05]).scale(1, 1, 1));
    }
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const px = x * 1.08, py = y * 1.08;
      k.metal(cyl(0.5, 0.5, 0.5, 14, 'z', [px, py, 1.75]));
      k.trim(torus(0.52, 0.04, 14, 4, 'z', [px, py, 1.55]));
      bell(k, 0.38, 0.92, 1.75, [px, py, 2.0], { seg: 18 });
    }
    for (const s of [-1, 1]) {
      k.decal('num6', 1.4, 0.7, [s * W / 2, 0.7, zc - 0.3], [s, 0, 0], [0, 1, 0]);
      k.decal('hazard', 2.6, 0.2, [0, s * W / 2, zc + 0.9], [0, s, 0], [0, 0, -1], [0, 0.9]);
    }
    k.decal('radiation', 0.6, 0.6, [W / 2, -0.6, zc + 0.6], [1, 0, 0], [0, 1, 0]);
    k.decal('grille', 2.0, 0.9, [0, W / 2, zc - 0.4], [0, 1, 0], [0, 0, -1]);
  },
});
