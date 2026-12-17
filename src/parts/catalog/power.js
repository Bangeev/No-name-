// Power: reactors, isotope cells, batteries, solar wings and radiators. stats.power > 0 is generation
// (MW) read by the power system; stats.battery is storage (MJ).
import * as THREE from 'three';
import { part, pair, faces, shell, lamp, loft, C, GLOW, cbox, cyl, lathe, torus, hull } from './util.js';
import { pipe, quad, slab } from '../kit.js';

// Arc segment (stave) of a cylinder shell around +Y: angles a0..a1, radii r0..r1, height h.
function stave(a0, a1, r0, r1, h, y = 0) {
  const pts = [];
  for (const a of [a0, a1]) for (const r of [r0, r1]) for (const yy of [-h / 2, h / 2]) pts.push([Math.cos(a) * r, y + yy, Math.sin(a) * r]);
  const am = (a0 + a1) / 2;
  for (const yy of [-h / 2, h / 2]) pts.push([Math.cos(am) * r1 / Math.cos((a1 - a0) / 2), y + yy, Math.sin(am) * r1 / Math.cos((a1 - a0) / 2)]);
  return hull(pts);
}

part({
  id: 'pwr-fusion-s', name: 'Fusion Reactor S', category: 'power', size: [2, 2, 2], tier: 2,
  mass: 8, hp: 200, cost: { titanium: 15, copper: 20, circuits: 6, cores: 2, helium3: 4 },
  stats: { power: 30 },
  mounts: [{ kind: 'light', pos: [0, 0, 0], dir: [0, 1, 0], data: { color: GLOW.fusion, glow: true } }],
  paintable: true,
  desc: 'Compact magnetic-bottle reactor. The core glows through the vessel staves.',
  build(k) {
    const W = 2 * C, h = W / 2;
    // deck and lid plates (flush, attachable)
    k.paint(cbox(W, 0.22, W, 0.06, [0, -h + 0.11, 0]));
    k.paint(cbox(W, 0.18, W, 0.05, [0, h - 0.09, 0]));
    k.dark(cbox(W - 0.3, 0.08, W - 0.3, 0.03, [0, h - 0.22, 0]));
    // corner posts
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.dark(cbox(0.24, W - 0.4, 0.24, 0.05, [x * (h - 0.12), 0, z * (h - 0.12)]));
    // glowing core and vessel staves
    k.glow(cyl(0.62, 0.62, 2.0, 12, 'y', [0, 0, 0]), GLOW.fusion);
    const n = 8;
    for (let i = 0; i < n; i++) k.metal(stave(i / n * Math.PI * 2 + 0.09, (i + 1) / n * Math.PI * 2 - 0.09, 0.64, 0.82, 1.7));
    for (const y of [-0.95, 0.95]) {
      k.paint(lathe([[0.95, -0.14], [1.02, -0.08], [1.02, 0.08], [0.95, 0.14], [0.5, 0.14]], 16, { at: [0, y, 0] }));
      k.paint(lathe([[0.5, -0.14], [0.95, -0.14]], 16, { at: [0, y, 0] }));
    }
    k.trim(torus(0.86, 0.06, 16, 4, 'y', [0, 0.0, 0]));
    k.trim(torus(0.86, 0.05, 16, 4, 'y', [0, 0.45, 0]));
    k.trim(torus(0.86, 0.05, 16, 4, 'y', [0, -0.45, 0]));
    // coolant lines to the posts
    for (const [x, z] of [[-1, -1], [1, 1]]) k.metal(pipe([[x * 0.9, 0.6, z * 0.4], [x * 1.25, 0.6, z * 0.4], [x * 1.25, 0.6, z * 1.1]], 0.06, 0.15, 6));
    for (const [x, z] of [[1, -1], [-1, 1]]) k.metal(pipe([[x * 0.4, -0.6, z * 0.9], [x * 0.4, -0.6, z * 1.25], [x * 1.1, -0.6, z * 1.25]], 0.06, 0.15, 6));
    k.decal('radiation', 0.7, 0.7, [0, h, 0], [0, 1, 0], [0, 0, -1]);
    for (const s of [-1, 1]) {
      k.decal('danger', 1.2, 0.18, [0, -h + 0.11, s * h], [0, 0, s], [0, 1, 0]);
      k.decal('hazard', 2.4, 0.12, [s * h, h - 0.09, 0], [s, 0, 0], [0, 1, 0], [0, 0.83]);
    }
    lamp(k, [h - 0.45, -h + 0.22, h - 0.3], [0, 1, 0], GLOW.fusion, 0.04);
  },
});

part({
  id: 'pwr-fusion-l', name: 'Tokamak Reactor L', category: 'power', size: [3, 3, 3], tier: 3,
  mass: 30, hp: 600, cost: { titanium: 40, iridium: 6, circuits: 18, cores: 6, helium3: 12, exotic: 1 },
  stats: { power: 95 },
  attach: faces([3, 3, 3], ['-y', '+x', '-x', '+z', '-z'], (c, f) => f === '-y' || c[1] === 0),
  mounts: [{ kind: 'light', pos: [0, 0, 0], dir: [0, 1, 0], data: { color: GLOW.fusion, glow: true } }],
  paintable: true,
  desc: 'Capital tokamak: a plasma ring in a cage of field coils.',
  build(k) {
    const W = 3 * C, h = W / 2;
    shell(k, W, 0.6, W, [0, -h + 0.3, 0], { t: 0.1, faces: ['+x', '-x', '-y', '+z', '-z', '+y'] });
    // supports
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + Math.PI / 4;
      k.dark(cbox(0.3, 1.2, 0.3, 0.05, [Math.cos(a) * 1.35, -h + 1.1, Math.sin(a) * 1.35]));
    }
    // vacuum vessel torus with glowing plasma seams
    const y0 = 0.15, R = 1.32, r = 0.56;
    k.metal(torus(R, r, 28, 12, 'y', [0, y0, 0]));
    k.glow(torus(R + r + 0.005, 0.05, 28, 4, 'y', [0, y0, 0]), GLOW.fusion);
    k.glow(torus(R - r - 0.005, 0.05, 20, 4, 'y', [0, y0, 0]), GLOW.fusion);
    // toroidal field coils: square rings around the tube
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2;
      const g = new THREE.TorusGeometry(0.7, 0.08, 4, 12, Math.PI * 2).scale(1, 1.15, 1).rotateZ(Math.PI / 4);
      g.translate(R, 0, 0).rotateY(a).translate(0, y0, 0);
      k.dark(g);
    }
    // central solenoid
    k.metal(cyl(0.38, 0.38, 2.6, 16, 'y', [0, y0 + 0.2, 0]));
    for (const y of [-0.5, 0.15, 0.8]) k.trim(cyl(0.44, 0.44, 0.18, 16, 'y', [0, y0 + y, 0]));
    k.glow(cyl(0.22, 0.22, 0.06, 12, 'y', [0, y0 + 1.52, 0]), GLOW.fusion);
    k.dark(cyl(0.3, 0.38, 0.12, 12, 'y', [0, y0 + 1.45, 0]));
    // injector lines
    for (let i = 0; i < 3; i++) {
      const a = i / 3 * Math.PI * 2 + 0.4;
      k.metal(pipe([[Math.cos(a) * 2.0, -h + 0.6, Math.sin(a) * 2.0], [Math.cos(a) * 2.0, y0 - 0.2, Math.sin(a) * 2.0], [Math.cos(a) * 1.85, y0, Math.sin(a) * 1.85]], 0.08, 0.2, 6));
    }
    k.decal('radiation', 0.8, 0.8, [1.6, -h + 0.6, 1.6], [0, 1, 0], [0, 0, -1]);
    k.decal('stencil', 1.0, 0.5, [-1.5, -h + 0.6, -1.6], [0, 1, 0], [0, 0, -1]);
    for (const s of [-1, 1]) k.decal('hazard', 4.2, 0.16, [0, -h + 0.32, s * h], [0, 0, s], [0, 1, 0], [0, 1]);
  },
});

part({
  id: 'pwr-rtg', name: 'Isotope Cell', category: 'power', size: [1, 1, 1], tier: 1,
  mass: 1.2, hp: 40, cost: { iron: 6, copper: 6, circuits: 1, cores: 1 },
  stats: { power: 5 },
  attach: [{ at: [0, 0, 0], face: '-y' }], paintable: true, tags: ['surface'],
  desc: 'Radioisotope generator. Small, steady, never runs dry.',
  build(k) {
    k.paint(cbox(1.3, 0.16, 1.3, 0.05, [0, -0.67, 0]));
    k.dark(cyl(0.3, 0.34, 1.0, 12, 'y', [0, -0.08, 0]));
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2;
      k.metal(cbox(0.24, 0.84, 0.035, 0, [0.44, 0, 0]).rotateY(a).translate(0, -0.12, 0));
    }
    k.trim(cyl(0.36, 0.36, 0.08, 12, 'y', [0, 0.42, 0]));
    k.glow(torus(0.2, 0.025, 12, 4, 'y', [0, 0.47, 0]), GLOW.reactor);
    k.dark(cyl(0.17, 0.17, 0.03, 12, 'y', [0, 0.475, 0]));
    k.decal('radiation', 0.34, 0.34, [0.42, -0.59 + 0.0, 0.42], [0, 1, 0], [0, 0, -1]);
    k.decal('warn', 0.26, 0.26, [-0.44, -0.59, 0.44], [0, 1, 0], [0, 0, -1]);
  },
});

part({
  id: 'pwr-battery', name: 'Battery Bank', category: 'power', size: [1, 1, 2], tier: 1,
  mass: 2, hp: 60, cost: { copper: 12, iron: 4, circuits: 4, cores: 1 },
  stats: { power: 1, battery: 400 },
  paintable: true,
  desc: 'Racked capacitor cells. Buffers power for shields and weapons.',
  build(k) {
    for (const s of [-1, 1]) {
      k.paint(cbox(C, C, 0.16, 0.05, [0, 0, s * (C - 0.08)]));
      k.dark(cbox(C - 0.3, C - 0.3, 0.06, 0.02, [0, 0, s * (C - 0.19)]));
    }
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.dark(cbox(0.14, 0.14, 2 * C - 0.3, 0.03, [x * 0.68, y * 0.68, 0]));
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      k.metal(cyl(0.27, 0.27, 2.5, 12, 'z', [x * 0.32, y * 0.32, 0]));
      for (const z of [-0.8, 0, 0.8]) k.trim(cyl(0.29, 0.29, 0.07, 12, 'z', [x * 0.32, y * 0.32, z]));
    }
    for (const s of [-1, 1]) k.glow(cbox(0.05, 0.05, 2.2, 0, [s * 0.32, 0.6, 0]), GLOW.green);
    k.decal('danger', 0.9, 0.2, [0, 0.4, -C], [0, 0, -1], [0, 1, 0]);
    k.decal('num1', 0.6, 0.3, [0, -0.35, -C], [0, 0, -1], [0, 1, 0]);
  },
});

pair({
  category: 'power', size: [3, 1, 2], tier: 1, mass: 1.2, hp: 40, cost: { iron: 6, copper: 4, optics: 1, circuits: 1 },
  stats: { power: 6 }, attach: faces([3, 1, 2], ['-x'], c => c[0] === 0), paintable: true, tags: ['wing'],
  desc: 'Photovoltaic wing on a rotary root. Free power in sunlight.',
  build(k) {
    const W = 3 * C, xr = -W / 2;
    k.paint(cbox(0.3, 0.6, 0.9, 0.06, [xr + 0.15, 0, 0]));
    k.metal(cyl(0.17, 0.17, 0.3, 12, 'x', [xr + 0.45, 0, 0]));
    k.trim(cyl(0.2, 0.2, 0.05, 12, 'x', [xr + 0.38, 0, 0]));
    k.dark(cbox(0.5, 0.12, 0.16, 0.03, [xr + 0.82, 0, 0]));
    // panel frame and cells
    const x0 = -1.05, x1 = 2.2, z0 = -1.42, z1 = 1.42, t = 0.06;
    k.metal(cbox(x1 - x0, t, 0.07, 0.015, [(x0 + x1) / 2, 0, z0 + 0.035]));
    k.metal(cbox(x1 - x0, t, 0.07, 0.015, [(x0 + x1) / 2, 0, z1 - 0.035]));
    k.metal(cbox(0.07, t, z1 - z0, 0.015, [x0 + 0.035, 0, 0]));
    k.metal(cbox(0.07, t, z1 - z0, 0.015, [x1 - 0.035, 0, 0]));
    k.metal(cbox(x1 - x0, t * 0.8, 0.05, 0.01, [(x0 + x1) / 2, 0, 0]));
    k.dark(cbox(x1 - x0 - 0.1, 0.03, z1 - z0 - 0.1, 0.01, [(x0 + x1) / 2, -0.012, 0]));
    const nx = 5, nz = 2;
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const cw = (x1 - x0 - 0.1) / nx, cd = (z1 - z0 - 0.12) / nz;
      k.glass(cbox(cw - 0.04, 0.025, cd - 0.05, 0.006, [x0 + 0.05 + cw * (i + 0.5), 0.012, z0 + 0.06 + cd * (j + 0.5) + (j ? 0.01 : -0.01)]));
    }
    k.decal('stencil', 0.24, 0.12, [xr + 0.15, 0.3, 0.2], [0, 1, 0], [0, 0, -1]);
  },
}, ['pwr-solar-r', 'pwr-solar-l'], ['Solar Wing (R)', 'Solar Wing (L)']);

part({
  id: 'pwr-radiator', name: 'Radiator Array', category: 'power', size: [1, 2, 2], tier: 2,
  mass: 1.8, hp: 50, cost: { copper: 16, iron: 6, plates: 2 },
  stats: { power: 4, cooling: 40 },
  attach: faces([1, 2, 2], ['-y'], c => c[1] === 0), paintable: true, tags: ['surface'],
  desc: 'Heat-rejection fins. Lets reactors run hotter: small power bonus.',
  build(k) {
    const H = 2 * C, yb = -H / 2;
    k.paint(cbox(C, 0.22, 2 * C, 0.06, [0, yb + 0.11, 0]));
    for (const s of [-1, 1]) k.metal(pipe([[-0.55, yb + 0.32, s * 1.3], [0.55, yb + 0.32, s * 1.3]], 0.07, 0.05, 6));
    k.metal(pipe([[0.62, yb + 0.32, -1.3], [0.62, yb + 0.32, 1.3]], 0.06, 0.05, 6));
    const n = 5;
    for (let i = 0; i < n; i++) {
      const x = -0.56 + i * 0.28;
      k.metal(cbox(0.035, H - 0.5, 2 * C - 0.3, 0.01, [x, yb + 0.25 + (H - 0.5) / 2, 0]));
      k.dark(cbox(0.06, 0.05, 2 * C - 0.3, 0.01, [x, yb + 0.25, 0]));
      k.glow(cbox(0.04, 0.03, 2 * C - 0.4, 0, [x, H / 2 - 0.235, 0]), '#ff5a1e');
    }
    for (const s of [-1, 1]) k.dark(cbox(1.3, 0.08, 0.08, 0.02, [0, H / 2 - 0.28, s * 1.38]));
    k.decal('hazardRed', 1.3, 0.12, [0, yb + 0.15, -C], [0, 0, -1], [0, 1, 0], [0, 0.45]);
  },
});
