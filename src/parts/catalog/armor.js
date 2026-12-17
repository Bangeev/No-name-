// Armour (category 'structure', tag 'armor'): heavy blocks, slopes, a corner, surface panels and
// reactive bricks. stats.armor is flat damage reduction for hits landing on the part.
import { part, faces, shell, plate4, onQuad, bolts, C, cbox, hull } from './util.js';
import { fplate } from '../kit.js';

const H = C / 2;
const tags = ['armor'];

part({
  id: 'arm-block', name: 'Heavy Armor Block', category: 'structure', size: [1, 1, 1], tier: 1,
  mass: 3.2, hp: 160, cost: { iron: 10, titanium: 4, plates: 2 }, stats: { armor: 6 },
  paintable: true, tags,
  desc: 'Layered composite cube. Thick plates with deep chamfered seams.',
  build(k) {
    shell(k, C, C, C, [0, 0, 0], { t: 0.2, gap: 0.03, bevel: 0.085 });
    k.decal('stencil', 0.4, 0.2, [H, -0.4, 0.38], [1, 0, 0], [0, 1, 0]);
  },
});

part({
  id: 'arm-panel', name: 'Armor Panel', category: 'structure', size: [1, 1, 1], tier: 1,
  mass: 1.2, hp: 70, cost: { iron: 4, titanium: 2, plates: 1 }, stats: { armor: 4 },
  attach: [{ at: [0, 0, 0], face: '-y' }], paintable: true, tags: ['armor', 'surface'],
  desc: 'Bolt-on plate for any surface. Cheap extra protection.',
  build(k) {
    k.dark(cbox(C, 0.12, C, 0.03, [0, -H + 0.06, 0]));
    k.paint(cbox(C - 0.08, 0.24, C - 0.08, 0.09, [0, -H + 0.24, 0]));
    const y = -H + 0.36;
    bolts(k, [[-0.56, y, -0.56], [0.56, y, -0.56], [-0.56, y, 0.56], [0.56, y, 0.56], [0, y, -0.56], [0, y, 0.56]], 0.04, 0.04);
  },
});

// Ramp with a layered applique on the slope. len in cells.
function slope(k, d) {
  const D = d * C, hd = D / 2, xi = H - 0.04;
  k.paint(hull([[-xi, -H, -hd], [xi, -H, -hd], [-xi, -H, hd], [xi, -H, hd], [-xi, H, hd], [xi, H, hd], [-xi, -H + 0.12, -hd], [xi, -H + 0.12, -hd]]));
  const Q = [[-xi, -H + 0.12, -hd], [xi, -H + 0.12, -hd], [xi, H, hd], [-xi, H, hd]];
  const sub = (u0, u1, v0, v1) => [onQuad(Q, u0, v0), onQuad(Q, u1, v0), onQuad(Q, u1, v1), onQuad(Q, u0, v1)];
  k.dark(plate4(sub(0.05, 0.95, 0.06, 0.92), 0.025, [0, -H, hd]));
  k.paint(plate4(sub(0.1, 0.9, 0.1, 0.88), 0.06, [0, -H, hd], 0.02));
  // side cheek plates (step out to the footprint) and a toe strip
  const rise = (H * 2 - 0.12) / D;
  for (const s of [-1, 1]) {
    const tri = [[-hd + 0.32, -H + 0.06], [hd - 0.06, -H + 0.06], [hd - 0.06, -H + 0.12 + rise * (D - 0.06) - 0.16]];
    k.paint(hull(tri.flatMap(([z, y]) => [[s * xi, y, z], [s * H, y, z]])));
  }
  k.dark(cbox(C - 0.04, 0.08, 0.1, 0.02, [0, -H + 0.04, -hd + 0.05]));
}

part({
  id: 'arm-slope', name: 'Sloped Armor', category: 'structure', size: [1, 1, 1], tier: 1,
  mass: 2.2, hp: 120, cost: { iron: 8, titanium: 3, plates: 1 }, stats: { armor: 7 },
  attach: faces([1, 1, 1], ['-y', '+z', '+x', '-x']), paintable: true, tags,
  desc: 'Angled plate: deflects more than it weighs.',
  build(k) { slope(k, 1); },
});

part({
  id: 'arm-slope-l', name: 'Long Sloped Armor', category: 'structure', size: [1, 1, 2], tier: 1,
  mass: 3.6, hp: 200, cost: { iron: 14, titanium: 5, plates: 2 }, stats: { armor: 8 },
  attach: faces([1, 1, 2], ['-y', '+z', '+x', '-x']), paintable: true, tags,
  desc: 'Shallow two-cell glacis for noses and prows.',
  build(k) { slope(k, 2); },
});

part({
  id: 'arm-corner', name: 'Armor Corner', category: 'structure', size: [1, 1, 1], tier: 1,
  mass: 1.6, hp: 90, cost: { iron: 6, titanium: 2, plates: 1 }, stats: { armor: 7 },
  attach: faces([1, 1, 1], ['-y', '+z', '+x']), paintable: true, tags,
  desc: 'Outer corner joining two slopes.',
  build(k) {
    const A = [H, H, H];
    k.paint(hull([[-H, -H, -H], [H, -H, -H], [-H, -H, H], [H, -H, H], A, [-H, -H + 0.12, -H], [-H, -H + 0.12, H], [H, -H + 0.12, -H]]));
    // appliques on the two sloped faces
    const f1 = [[-H, -H + 0.12, -H], [H, -H + 0.12, -H], A], f2 = [[-H, -H + 0.12, -H], A, [-H, -H + 0.12, H]];
    const shrink = (tri, k2) => { const c = [0, 1, 2].map(i => (tri[0][i] + tri[1][i] + tri[2][i]) / 3); return tri.map(p => p.map((v, i) => c[i] + (v - c[i]) * k2)); };
    for (const f of [f1, f2]) {
      k.dark(plate4(shrink(f, 0.86), 0.025, [H, -H, H]));
      k.paint(plate4(shrink(f, 0.72), 0.05, [H, -H, H], 0.02));
    }
  },
});

part({
  id: 'arm-reactive', name: 'Reactive Armor', category: 'structure', size: [1, 1, 1], tier: 2,
  mass: 2.8, hp: 140, cost: { iron: 8, titanium: 4, plates: 2, circuits: 1 }, stats: { armor: 10 },
  attach: faces([1, 1, 1], ['-y', '+x', '-x', '+z', '-z']), paintable: true, tags,
  desc: 'Explosive bricks that blunt heavy hits. Best on the facing side.',
  build(k) {
    shell(k, C, 1.1, C, [0, -H + 0.55, 0], { faces: ['+x', '-x', '-y', '+z', '-z'], t: 0.12 });
    k.dark(cbox(C - 0.06, 0.08, C - 0.06, 0.02, [0, 0.39, 0]));
    const n = 3, s = (C - 0.12) / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = -H + 0.06 + s * (i + 0.5), z = -H + 0.06 + s * (j + 0.5);
      k.paint(fplate('+y', s - 0.06, s - 0.06, 0.26, 0.06, [x, 0.43, z]));
      k.metal(cbox(0.06, 0.02, 0.06, 0, [x + s * 0.24, 0.7, z - s * 0.24]));
    }
    k.decal('warn', 0.2, 0.2, [-H + 0.06 + s * 1.5, 0.691, -H + 0.06 + s * 1.5], [0, 1, 0], [0, 0, -1]);
    for (const sx of [-1, 1]) k.decal('hazard', 1.3, 0.1, [sx * H, 0.2, 0], [sx, 0, 0], [0, 1, 0], [0, 0.45]);
  },
});
