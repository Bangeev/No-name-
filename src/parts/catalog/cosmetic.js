// Cosmetic surface parts: nav lights, strobes, light strips, floodlight, greebles, pipes, vents,
// intake scoop and a nameplate. All mount on their -Y face and stay low so they read as detail.
import { part, lamp, bolts, C, GLOW, cbox, cyl, lathe, torus, hull } from './util.js';
import { pipe, quad, fplate } from '../kit.js';
import { mulberry32 } from '../../noise.js';

const H = C / 2, yb = -H;
const surface = [{ at: [0, 0, 0], face: '-y' }];
const tags = ['surface'];
const lightMount = (pos, dir, color, data = {}) => ({ kind: 'light', pos, dir, data: { color, ...data } });

// Nav light pod: low housing, lens dome, guard ring.
function navPod(k, color) {
  k.dark(cbox(0.56, 0.08, 0.56, 0.025, [0, yb + 0.04, 0]));
  k.paint(lathe([[0.25, 0], [0.25, 0.06], [0.2, 0.14], [0.14, 0.16]], 10, { at: [0, yb + 0.08, 0] }));
  k.glow(lathe([[0.14, 0.0], [0.13, 0.08], [0.07, 0.14], [0, 0.16]], 10, { smooth: true, at: [0, yb + 0.24, 0] }), color);
  k.metal(torus(0.17, 0.018, 10, 4, 'y', [0, yb + 0.33, 0]));
  for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI * 2; k.metal(cyl(0.015, 0.015, 0.16, 4, 'y', [Math.cos(a) * 0.17, yb + 0.26, Math.sin(a) * 0.17])); }
}

part({
  id: 'deco-nav-r', name: 'Nav Light (Port Red)', category: 'cosmetic', size: [1, 1, 1], tier: 1,
  mass: 0.05, hp: 5, cost: { iron: 1, copper: 1 }, attach: surface, tags, paintable: true,
  mounts: [lightMount([0, yb + 0.32, 0], [0, 1, 0], GLOW.red, { nav: true })],
  desc: 'Red position light. Port side by convention.',
  build(k) { navPod(k, GLOW.red); },
});
part({
  id: 'deco-nav-g', name: 'Nav Light (Starboard Green)', category: 'cosmetic', size: [1, 1, 1], tier: 1,
  mass: 0.05, hp: 5, cost: { iron: 1, copper: 1 }, attach: surface, tags, paintable: true,
  mounts: [lightMount([0, yb + 0.32, 0], [0, 1, 0], GLOW.green, { nav: true })],
  desc: 'Green position light. Starboard side by convention.',
  build(k) { navPod(k, GLOW.green); },
});
part({
  id: 'deco-strobe', name: 'Anti-Collision Strobe', category: 'cosmetic', size: [1, 1, 1], tier: 1,
  mass: 0.05, hp: 5, cost: { iron: 1, copper: 1, circuits: 1 }, attach: surface, tags, paintable: true,
  mounts: [lightMount([0, yb + 0.4, 0], [0, 1, 0], GLOW.white, { blink: 1.1 })],
  desc: 'White strobe that flashes about once a second.',
  build(k) {
    k.dark(cbox(0.5, 0.08, 0.5, 0.025, [0, yb + 0.04, 0]));
    k.paint(cyl(0.12, 0.2, 0.16, 10, 'y', [0, yb + 0.16, 0]));
    k.glow(cyl(0.09, 0.09, 0.14, 10, 'y', [0, yb + 0.31, 0]), GLOW.white);
    k.dark(cyl(0.11, 0.11, 0.03, 10, 'y', [0, yb + 0.395, 0]));
  },
});

part({
  id: 'deco-strip', name: 'Light Strip', category: 'cosmetic', size: [1, 1, 1], tier: 1,
  mass: 0.1, hp: 5, cost: { iron: 1, copper: 2 }, attach: surface, tags, paintable: true,
  mounts: [lightMount([0, yb + 0.1, 0], [0, 1, 0], GLOW.cyan, { strip: C })],
  desc: 'Recessed light channel. Line them up for running lights.',
  build(k) {
    k.dark(cbox(0.34, 0.1, C, 0.02, [0, yb + 0.05, 0]));
    for (const s of [-1, 1]) k.paint(cbox(0.08, 0.13, C, 0.025, [s * 0.15, yb + 0.065, 0]));
    k.glow(cbox(0.12, 0.03, C - 0.12, 0, [0, yb + 0.105, 0]), GLOW.cyan);
    for (const z of [-0.55, 0, 0.55]) k.metal(cbox(0.24, 0.02, 0.04, 0.005, [0, yb + 0.12, z]));
  },
});

part({
  id: 'deco-flood', name: 'Floodlight', category: 'cosmetic', size: [1, 1, 1], tier: 1,
  mass: 0.3, hp: 10, cost: { iron: 2, copper: 2, optics: 1 }, attach: surface, tags, paintable: true,
  mounts: [lightMount([0, yb + 0.5, -0.32], [0, -0.35, -1], GLOW.white, { spot: true, range: 90 })],
  desc: 'Swivel floodlight for landing zones and mining work.',
  build(k) {
    k.dark(cbox(0.6, 0.08, 0.6, 0.025, [0, yb + 0.04, 0]));
    k.metal(cyl(0.08, 0.12, 0.24, 8, 'y', [0, yb + 0.2, 0.05]));
    for (const s of [-1, 1]) k.dark(cbox(0.05, 0.34, 0.1, 0.015, [s * 0.27, yb + 0.42, 0.05]));
    k.dark(cbox(0.6, 0.06, 0.12, 0.02, [0, yb + 0.3, 0.05]));
    // lamp head tilted down-forward
    const tilt = g => g.rotateX(0.33).translate(0, yb + 0.5, -0.02);
    k.paint(tilt(lathe([[0.15, 0.2], [0.22, 0.05], [0.24, -0.2], [0.2, -0.24]], 12, { axis: 'z' })));
    k.dark(tilt(lathe([[0.2, -0.24], [0.1, -0.26], [0, -0.26]], 12, { axis: 'z' })));
    k.glow(tilt(lathe([[0.2, -0.21], [0, -0.21]], 12, { axis: 'z' }).rotateX(Math.PI).translate(0, 0, -0.42)), GLOW.white);
    k.metal(tilt(torus(0.215, 0.02, 12, 4, 'z', [0, 0, -0.21])));
    for (let i = -1; i <= 1; i++) k.dark(tilt(cbox(0.4, 0.012, 0.012, 0, [0, i * 0.1, -0.23])));
  },
});

// Seeded greeble field on a base plate: boxes, cylinders, pipe runs and a vent, never taller than hMax.
function greebles(k, w, d, seed, hMax) {
  const r = mulberry32(seed);
  k.dark(cbox(w, 0.08, d, 0.025, [0, yb + 0.04, 0]));
  k.paint(cbox(w - 0.1, 0.06, d - 0.1, 0.02, [0, yb + 0.11, 0]));
  const y0 = yb + 0.14, cells = [];
  const gx = Math.max(2, Math.round(w / 0.45)), gz = Math.max(2, Math.round(d / 0.45));
  for (let i = 0; i < gx; i++) for (let j = 0; j < gz; j++) cells.push([i, j]);
  cells.sort(() => r() - 0.5);
  const cw = (w - 0.2) / gx, cd = (d - 0.2) / gz;
  let n = 0;
  for (const [i, j] of cells) {
    if (r() < 0.25) continue;
    const x = -w / 2 + 0.1 + cw * (i + 0.5), z = -d / 2 + 0.1 + cd * (j + 0.5);
    const kind = (n++) % 5;
    const hh = 0.06 + r() * (hMax - 0.06);
    if (kind === 0) k.dark(cbox(cw * 0.8, hh, cd * 0.7, 0, [x, y0 + hh / 2, z]));
    else if (kind === 1) { k.metal(cyl(Math.min(cw, cd) * 0.3, Math.min(cw, cd) * 0.34, hh, 8, 'y', [x, y0 + hh / 2, z])); k.trim(cyl(Math.min(cw, cd) * 0.18, Math.min(cw, cd) * 0.18, 0.03, 6, 'y', [x, y0 + hh + 0.015, z])); }
    else if (kind === 2) { k.paint(fplate('+y', cw * 0.9, cd * 0.9, hh * 0.6, 0.04, [x, y0, z])); k.dark(cbox(cw * 0.5, 0.03, cd * 0.5, 0, [x, y0 + hh * 0.6 + 0.015, z])); }
    else if (kind === 3) k.metal(pipe([[x - cw * 0.45, y0 + 0.06, z], [x, y0 + 0.06, z], [x, y0 + 0.06, z + cd * 0.45]], 0.035, 0.06, 5));
    else { k.dark(cbox(cw * 0.85, 0.08, cd * 0.85, 0, [x, y0 + 0.04, z])); k.decal('vent', cw * 0.7, cd * 0.55, [x, y0 + 0.08, z], [0, 1, 0], [0, 0, -1]); }
  }
}

part({
  id: 'deco-greeble', name: 'Greeble Panel', category: 'cosmetic', size: [1, 1, 1], tier: 1,
  mass: 0.3, hp: 15, cost: { iron: 2, copper: 1 }, attach: surface, tags, paintable: true,
  desc: 'Machinery clutter: boxes, valves and conduits. Breaks up flat hulls.',
  build(k) { greebles(k, C, C, 7, 0.32); },
});
part({
  id: 'deco-greeble-l', name: 'Greeble Deck', category: 'cosmetic', size: [2, 1, 2], tier: 1,
  mass: 1.0, hp: 40, cost: { iron: 6, copper: 3 }, attach: [{ at: [0, 0, 0], face: '-y' }, { at: [1, 0, 0], face: '-y' }, { at: [0, 0, 1], face: '-y' }, { at: [1, 0, 1], face: '-y' }], tags, paintable: true,
  desc: 'A larger field of surface machinery for capital hulls.',
  build(k) { greebles(k, 2 * C, 2 * C, 19, 0.45); },
});

part({
  id: 'deco-pipes', name: 'Conduit Run', category: 'cosmetic', size: [1, 1, 2], tier: 1,
  mass: 0.4, hp: 15, cost: { iron: 2, copper: 3 }, attach: [{ at: [0, 0, 0], face: '-y' }, { at: [0, 0, 1], face: '-y' }], tags, paintable: true,
  desc: 'Bundle of coolant and fuel lines with brackets and a valve.',
  build(k) {
    const D = 2 * C;
    for (const z of [-1.1, 0, 1.1]) { k.dark(cbox(1.2, 0.08, 0.16, 0.02, [0, yb + 0.04, z])); k.paint(cbox(1.1, 0.28, 0.08, 0.02, [0, yb + 0.16, z])); }
    const rows = [[-0.4, 0.09, 0.075], [-0.15, 0.12, 0.06], [0.12, 0.09, 0.09], [0.4, 0.13, 0.05]];
    for (const [x, y, r] of rows) k.metal(pipe([[x, yb + y + r, -D / 2 + 0.02], [x, yb + y + r, D / 2 - 0.02]], r, 0.05, 8));
    k.dark(pipe([[0.4, yb + 0.18, -0.6], [0.4, yb + 0.36, -0.45], [0.4, yb + 0.36, 0.45], [0.4, yb + 0.18, 0.6]], 0.045, 0.12, 6));
    k.trim(cyl(0.11, 0.11, 0.12, 10, 'z', [0.12, yb + 0.18, 0.5]));
    k.metal(cyl(0.03, 0.03, 0.14, 6, 'y', [0.12, yb + 0.33, 0.5]));
    k.metal(torus(0.09, 0.018, 10, 4, 'y', [0.12, yb + 0.4, 0.5]));
    k.decal('stripeRed', 0.06, 0.3, [-0.15, yb + 0.181, 0.6], [0, 1, 0], [0, 0, -1]);
    k.decal('stripeWhite', 0.06, 0.3, [-0.4, yb + 0.166, -0.6], [0, 1, 0], [0, 0, -1]);
  },
});

part({
  id: 'deco-vents', name: 'Vent Cluster', category: 'cosmetic', size: [1, 1, 1], tier: 1,
  mass: 0.3, hp: 15, cost: { iron: 2, copper: 1 }, attach: surface, tags, paintable: true,
  desc: 'Louvred exhaust vents with a warm glow from the heat inside.',
  build(k) {
    k.dark(cbox(C - 0.04, 0.08, C - 0.04, 0.025, [0, yb + 0.04, 0]));
    for (const s of [-1, 1]) {
      const x = s * 0.36;
      k.paint(hull([[x - 0.3, yb + 0.08, -0.6], [x + 0.3, yb + 0.08, -0.6], [x - 0.3, yb + 0.08, 0.6], [x + 0.3, yb + 0.08, 0.6], [x - 0.27, yb + 0.3, -0.5], [x + 0.27, yb + 0.3, -0.5], [x - 0.27, yb + 0.3, 0.5], [x + 0.27, yb + 0.3, 0.5]]));
      k.glow(cbox(0.42, 0.01, 0.86, 0, [x, yb + 0.302, 0]), '#ff6a2a');
      for (let i = 0; i < 7; i++) k.metal(cbox(0.48, 0.025, 0.06, 0, [x, yb + 0.32, -0.39 + i * 0.13]));
    }
  },
});

part({
  id: 'deco-intake', name: 'Intake Scoop', category: 'cosmetic', size: [1, 1, 2], tier: 1,
  mass: 0.4, hp: 20, cost: { iron: 3, plates: 1 }, attach: [{ at: [0, 0, 0], face: '-y' }, { at: [0, 0, 1], face: '-y' }], tags, paintable: true,
  desc: 'Ram scoop for gas harvesting looks, or just aggression.',
  build(k) {
    const D = 2 * C, zf = -D / 2 + 0.05, zb = D / 2 - 0.05;
    k.dark(cbox(1.2, 0.06, D - 0.1, 0.02, [0, yb + 0.03, 0]));
    // walls of the scoop (a hollow wedge): top, two sides
    k.paint(hull([[-0.55, yb + 0.62, zf], [0.55, yb + 0.62, zf], [-0.55, yb + 0.54, zf], [0.55, yb + 0.54, zf], [-0.5, yb + 0.06, zb], [0.5, yb + 0.06, zb], [-0.5, yb + 0.14, zb - 0.3], [0.5, yb + 0.14, zb - 0.3]]));
    for (const s of [-1, 1]) k.paint(hull([[s * 0.55, yb + 0.06, zf], [s * 0.47, yb + 0.06, zf], [s * 0.55, yb + 0.6, zf], [s * 0.47, yb + 0.6, zf], [s * 0.5, yb + 0.06, zb - 0.2], [s * 0.44, yb + 0.06, zb - 0.2]]));
    k.dark(cbox(0.94, 0.48, 0.1, 0.01, [0, yb + 0.31, zf + 0.35]));
    k.decal('grille', 0.9, 0.44, [0, yb + 0.31, zf + 0.299], [0, 0, -1], [0, 1, 0]);
    k.trim(cbox(1.12, 0.05, 0.06, 0.015, [0, yb + 0.63, zf + 0.03]));
    k.decal('hazard', 0.8, 0.1, [0, yb + 0.627, zf + 0.35], [0, 1, 0.08], [0, 0, -1], [0, 0.28]);
  },
});

part({
  id: 'deco-plate', name: 'Nameplate', category: 'cosmetic', size: [2, 1, 1], tier: 1,
  mass: 0.2, hp: 10, cost: { iron: 2, copper: 1 }, attach: [{ at: [0, 0, 0], face: '-y' }, { at: [1, 0, 0], face: '-y' }], tags, paintable: true,
  desc: 'Registry plate with the faction mark and a pair of courtesy lights.',
  build(k) {
    const W = 2 * C;
    k.dark(cbox(W - 0.1, 0.08, 1.1, 0.025, [0, yb + 0.04, 0]));
    k.paint(cbox(W - 0.2, 0.1, 0.95, 0.03, [0, yb + 0.13, 0]));
    k.trim(cbox(W - 0.24, 0.02, 0.04, 0.005, [0, yb + 0.19, -0.44]));
    k.trim(cbox(W - 0.24, 0.02, 0.04, 0.005, [0, yb + 0.19, 0.44]));
    k.decal('numberPlate', 1.7, 0.85, [-0.45, yb + 0.18, 0], [0, 1, 0], [0, 0, -1]);
    k.decal('emblem', 0.78, 0.78, [1.0, yb + 0.18, 0], [0, 1, 0], [0, 0, -1]);
    for (const s of [-1, 1]) lamp(k, [s * 1.38, yb + 0.18, 0], [0, 1, 0], GLOW.white, 0.035);
    bolts(k, [[-1.3, yb + 0.18, -0.38], [-1.3, yb + 0.18, 0.38], [1.3, yb + 0.18, -0.38], [1.3, yb + 0.18, 0.38]].map(([x, y, z]) => [x * 0.93, y + 0.01, z]), 0.03, 0.02);
  },
});
