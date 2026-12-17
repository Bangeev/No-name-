// Cockpits and control: from an open pilot frame to a capital command tower. Each one carries seat
// mounts (crew stat) and a canopy or window band in the 'glass' slot.
import * as THREE from 'three';
import { part, faces, shell, lamp, loft, plate4, onQuad, rib, dome, piston, C, GLOW, cbox, cyl, lathe, torus, hull } from './util.js';
import { pipe, quad, fplate } from '../kit.js';

const seat = (pos, i = 0) => ({ kind: 'seat', pos, dir: [0, 0, -1], data: { index: i } });

// Lofted hull along Y (stations [w, d, bevel, y]) for towers and columns.
function loftY(stations) {
  const pts = [];
  for (const [w, d, b, y, cz = 0] of stations) {
    const x = w / 2, z = d / 2;
    for (const [a, c] of [[x, z - b], [x - b, z], [-x + b, z], [-x, z - b], [-x, -z + b], [-x + b, -z], [x - b, -z], [x, -z + b]]) pts.push([a, y, c + cz]);
  }
  return hull(pts);
}

// Fighter nose: tapered hull with dark belly pan, bubble canopy, intakes and spine.
function fighterNose(k, L, seats) {
  const st = [[1.46, 1.46, 0.2, L / 2, 0], [1.46, 1.46, 0.2, L / 2 - 0.6, 0], [1.22, 1.0, 0.22, -L / 2 + L * 0.36, -0.16], [0.56, 0.42, 0.12, -L / 2 + 0.14, -0.32], [0.34, 0.22, 0.06, -L / 2, -0.34]];
  k.paint(loft(st));
  k.dark(loft(st.map(([w, h, b, z, cy]) => [Math.min(w + 0.02, 1.48), h * 0.5, b * 0.5, z, cy - h * 0.25 - 0.01])));
  // canopy
  const zc = -L / 2 + L * (seats > 1 ? 0.45 : 0.42), rz = L * (seats > 1 ? 0.36 : 0.29), rx = 0.46, ry = 0.69;
  k.glass(dome(rx, ry, rz, [0, -0.02, zc], 20, 8));
  const ribs = seats > 1 ? [-0.55, -0.05, 0.42] : [-0.5, 0.25];
  for (const f of ribs) rib(k, rx + 0.012, ry + 0.012, rz + 0.012, f * rz, 0.03, [0, -0.02, zc]);
  // canopy sill rails
  for (const s of [-1, 1]) k.dark(cbox(0.06, 0.06, rz * 1.5, 0.02, [s * (rx - 0.02), 0.3, zc + rz * 0.05]));
  // spine and dorsal antenna
  k.paint(cbox(0.4, 0.14, L / 2 - zc - rz * 0.55, 0.05, [0, 0.67, (L / 2 + zc + rz * 0.55) / 2]));
  k.metal(cbox(0.03, 0.06, 0.3, 0.01, [0, 0.72, L / 2 - 0.3]));
  // side intakes
  for (const s of [-1, 1]) {
    const z0 = L / 2 - 0.95;
    k.dark(cbox(0.2, 0.42, 0.9, 0.04, [s * 0.63, -0.18, z0]));
    k.decal('grille', 0.16, 0.36, [s * 0.63, -0.18, z0 - 0.45], [0, 0, -1], [0, 1, 0]);
    k.decal(seats > 1 ? 'num1' : 'num0', 0.5, 0.25, [s * 0.73, 0.32, L / 2 - 0.3], [s, 0, 0], [0, 1, 0]);
  }
  k.decal('rescue', 0.22, 0.11, [0.62, 0.5, L / 2 - 0.62], [1, 0, 0], [0, 1, 0]);
  k.decal('stripeRed', 0.08, Math.min(1.2, L * 0.3), [0, 0.745, L / 2 - 0.62 - Math.min(0.6, L * 0.15)], [0, 1, 0], [0, 0, -1]);
  return { zc, rz };
}

part({
  id: 'ck-seat', name: 'Open Pilot Frame', category: 'cockpit', size: [1, 1, 1], tier: 1,
  mass: 0.8, hp: 25, cost: { iron: 6, plates: 1, circuits: 1 },
  stats: { crew: 1 },
  attach: [{ at: [0, 0, 0], face: '-y' }, { at: [0, 0, 0], face: '+z' }],
  mounts: [seat([0, -0.2, 0.12])], paintable: true,
  desc: 'Exposed seat in a roll cage. Cheap, light and fragile.',
  build(k) {
    k.dark(cbox(1.48, 0.12, 1.48, 0.04, [0, -0.69, 0]));
    k.paint(fplate('+y', 1.2, 1.25, 0.05, 0.03, [0, -0.63, 0.0]));
    k.trim(cbox(1.22, 0.02, 0.05, 0, [0, -0.58, -0.6]));
    // seat
    k.metal(cyl(0.06, 0.08, 0.24, 8, 'y', [0, -0.46, 0.18]));
    k.dark(cbox(0.52, 0.1, 0.5, 0.04, [0, -0.3, 0.12]));
    k.paint(cbox(0.56, 0.06, 0.54, 0.02, [0, -0.37, 0.12]));
    k.paint(hull([[-0.28, -0.34, 0.42], [0.28, -0.34, 0.42], [-0.28, 0.32, 0.55], [0.28, 0.32, 0.55], [-0.28, -0.34, 0.33], [0.28, -0.34, 0.33], [-0.28, 0.32, 0.47], [0.28, 0.32, 0.47]]));
    k.dark(hull([[-0.24, -0.25, 0.33], [0.24, -0.25, 0.33], [-0.24, 0.26, 0.46], [0.24, 0.26, 0.46], [-0.24, -0.25, 0.3], [0.24, -0.25, 0.3], [-0.24, 0.26, 0.43], [0.24, 0.26, 0.43]]));
    k.dark(cbox(0.3, 0.16, 0.1, 0, [0, 0.42, 0.53]));
    // roll cage
    k.metal(pipe([[-0.62, -0.6, 0.62], [-0.62, 0.62, 0.62], [0.62, 0.62, 0.62], [0.62, -0.6, 0.62]], 0.04, 0.2, 5));
    k.metal(pipe([[-0.62, -0.6, -0.55], [-0.62, 0.05, -0.55], [0.62, 0.05, -0.55], [0.62, -0.6, -0.55]], 0.035, 0.15, 5));
    for (const s of [-1, 1]) k.metal(pipe([[s * 0.62, 0.05, -0.55], [s * 0.62, 0.62, 0.62]], 0.03, 0.1, 5));
    // console and sticks
    k.dark(hull([[-0.36, -0.58, -0.5], [0.36, -0.58, -0.5], [-0.36, -0.58, -0.2], [0.36, -0.58, -0.2], [-0.36, -0.12, -0.48], [0.36, -0.12, -0.48], [-0.36, -0.2, -0.3], [0.36, -0.2, -0.3]]));
    k.glow(quad(0.5, 0.14, [0, -0.17, -0.39], [0, 0.75, 0.66]), GLOW.cyan);
    for (const s of [-1, 1]) { k.metal(cyl(0.02, 0.02, 0.2, 6, 'y', [s * 0.36, -0.2, 0.0])); k.dark(cyl(0.035, 0.03, 0.07, 6, 'y', [s * 0.36, -0.08, 0.0])); }
    // windscreen
    k.glass(plate4([[-0.42, -0.1, -0.52], [0.42, -0.1, -0.52], [0.42, 0.3, -0.62], [-0.42, 0.3, -0.62]], 0.02));
    k.dark(plate4([[-0.45, -0.13, -0.505], [0.45, -0.13, -0.505], [0.45, -0.09, -0.515], [-0.45, -0.09, -0.515]], 0.04));
    lamp(k, [0.6, -0.63, -0.66], [0, 1, 0], GLOW.amber, 0.04);
    lamp(k, [-0.6, -0.63, -0.66], [0, 1, 0], GLOW.amber, 0.04);
    k.decal('hazard', 1.1, 0.08, [0, -0.577, -0.69], [0, 1, 0], [0, 0, -1], [0, 0.38]);
  },
});

part({
  id: 'ck-canopy', name: 'Strike Canopy', category: 'cockpit', size: [1, 1, 2], tier: 1,
  mass: 2.2, hp: 70, cost: { iron: 12, plates: 4, circuits: 2, optics: 1 },
  stats: { crew: 1, sensor: 400 },
  attach: faces([1, 1, 2], ['+z', '-y', '+x', '-x'], (c, f) => f === '+z' || c[2] === 1),
  mounts: [seat([0, 0.18, -0.3])], paintable: true, tags: ['nose'],
  desc: 'Single-seat fighter nose with a bubble canopy.',
  build(k) { fighterNose(k, 2 * C, 1); },
});

part({
  id: 'ck-tandem', name: 'Tandem Canopy', category: 'cockpit', size: [1, 1, 3], tier: 2,
  mass: 3.4, hp: 110, cost: { iron: 16, titanium: 4, plates: 6, circuits: 4, optics: 2 },
  stats: { crew: 2, sensor: 650 },
  attach: faces([1, 1, 3], ['+z', '-y', '+x', '-x'], (c, f) => f === '+z' || c[2] === 2),
  mounts: [seat([0, 0.18, -0.85], 0), seat([0, 0.24, 0.25], 1)], paintable: true, tags: ['nose'],
  desc: 'Two-seat nose for pilot and gunner. Better sensors.',
  build(k) { fighterNose(k, 3 * C, 2); },
});

part({
  id: 'ck-armored', name: 'Ironclad Cockpit', category: 'cockpit', size: [2, 1, 2], tier: 2,
  mass: 7, hp: 320, cost: { iron: 24, titanium: 12, plates: 10, circuits: 3, optics: 1 },
  stats: { crew: 1, armor: 4, sensor: 350 },
  attach: faces([2, 1, 2], ['+z', '-y', '+x', '-x'], (c, f) => f === '+z' || f === '-y' || c[2] === 1),
  mounts: [seat([0, 0.0, 0.1])], paintable: true, tags: ['nose'],
  desc: 'Slab-armoured wedge with a slit visor. Shrugs off hits.',
  build(k) {
    const st = [[2.96, 1.46, 0.2, 1.5, 0], [2.96, 1.46, 0.2, 0.25, 0], [2.6, 0.86, 0.18, -1.5, -0.3]];
    k.paint(loft(st));
    k.dark(loft(st.map(([w, h, b, z, cy]) => [Math.min(w + 0.02, 2.98), h * 0.45, b * 0.5, z, cy - h * 0.275 - 0.01])));
    // slope quad of the glacis
    const Q = [[-1.28, 0.13, -1.5], [1.28, 0.13, -1.5], [1.46, 0.73, 0.25], [-1.46, 0.73, 0.25]].map(([x, y, z]) => [x * 0.98, y, z]);
    const sub = (u0, u1, v0, v1) => [onQuad(Q, u0, v0), onQuad(Q, u1, v0), onQuad(Q, u1, v1), onQuad(Q, u0, v1)];
    k.paint(plate4(sub(0.05, 0.47, 0.06, 0.5), 0.05, [0, -1, 0]));
    k.paint(plate4(sub(0.53, 0.95, 0.06, 0.5), 0.05, [0, -1, 0]));
    k.dark(plate4(sub(0.12, 0.88, 0.56, 0.78), 0.03, [0, -1, 0]));
    k.glass(plate4(sub(0.15, 0.85, 0.6, 0.74), 0.02, [0, -1, 0], 0.025));
    for (const u of [0.38, 0.62]) k.dark(plate4(sub(u - 0.01, u + 0.01, 0.58, 0.76), 0.05, [0, -1, 0]));
    // side skirts and periscopes
    for (const s of [-1, 1]) {
      k.paint(cbox(0.07, 0.78, 1.6, 0.03, [s * 1.445, -0.12, 0.55]));
      k.dark(cbox(0.3, 0.12, 0.26, 0.04, [s * 0.75, 0.69, 0.9]));
      k.glass(quad(0.22, 0.06, [s * 0.75, 0.69, 0.765], [0, 0, -1]));
      k.decal('num2', 0.7, 0.35, [s * 1.48, -0.05, 0.6], [s, 0, 0], [0, 1, 0]);
      k.glow(quad(0.34, 0.08, [s * 0.85, -0.42, -1.5], [0, 0, -1]), GLOW.white);
    }
    k.decal('hatch', 0.6, 0.6, [0, 0.75, 0.9], [0, 1, 0], [0, 0, -1]);
    k.decal('noStep', 0.5, 0.125, [0.9, 0.75, 0.95], [0, 1, 0], [0, 0, -1]);
  },
});

part({
  id: 'ck-cab', name: 'Hauler Cab', category: 'cockpit', size: [2, 2, 2], tier: 2,
  mass: 9, hp: 260, cost: { iron: 30, plates: 10, circuits: 4, optics: 2 },
  stats: { crew: 2, sensor: 500 },
  attach: faces([2, 2, 2], ['+z', '-y', '+y', '+x', '-x'], (c, f) => f !== '+x' && f !== '-x' || c[2] === 1),
  mounts: [seat([-0.6, 0.1, -0.4], 0), seat([0.6, 0.1, -0.4], 1), { kind: 'light', pos: [0, -0.7, -1.5], dir: [0, 0, -1], data: { color: GLOW.white, spot: true, range: 120 } }],
  paintable: true, tags: ['nose'],
  desc: 'Roomy freighter cab with a panoramic windscreen.',
  build(k) {
    const H = 2.8, yc = -0.1; // body height, roof at 1.3 leaves room for roof gear
    shell(k, 3, H, 1.8, [0, yc, 0.6], { faces: ['+x', '-x', '+y', '-y', '+z'], t: 0.1 });
    // nose block below the windscreen
    k.paint(cbox(2.96, 1.3, 1.2, 0.12, [0, -0.85, -0.9]));
    k.dark(cbox(2.9, 0.3, 0.12, 0.04, [0, -1.3, -1.44]));
    // upper front: sloped windscreen block
    const Q = [[-1.48, -0.2, -1.45], [1.48, -0.2, -1.45], [1.48, 1.12, -0.42], [-1.48, 1.12, -0.42]];
    k.paint(hull([...Q, [-1.48, 1.3, -0.3], [1.48, 1.3, -0.3], [-1.48, -0.2, -0.3], [1.48, -0.2, -0.3]]));
    const sub = (u0, u1, v0, v1) => [onQuad(Q, u0, v0), onQuad(Q, u1, v0), onQuad(Q, u1, v1), onQuad(Q, u0, v1)];
    k.dark(plate4(sub(0.03, 0.97, 0.06, 0.94), 0.02, [0, 0, 0]));
    for (const [u0, u1] of [[0.05, 0.33], [0.36, 0.64], [0.67, 0.95]]) k.glass(plate4(sub(u0, u1, 0.09, 0.91), 0.015, [0, 0, 0], 0.02));
    for (const u of [0.345, 0.655]) k.paint(plate4(sub(u - 0.012, u + 0.012, 0.06, 0.94), 0.05, [0, 0, 0]));
    // side windows
    for (const s of [-1, 1]) {
      k.glass(plate4([[s * 1.48, -0.05, -1.2], [s * 1.48, -0.05, -0.42], [s * 1.48, 0.95, -0.42]], 0.015, [0, 0, 0]).translate(0, 0, 0));
      k.metal(pipe([[s * 1.47, -0.6, 0.1], [s * 1.47, -0.6, 1.2]], 0.03, 0.05, 6).translate(-s * 0.03, 0, 0));
      k.decal('num4', 0.9, 0.45, [s * 1.5, 0.35, 0.75], [s, 0, 0], [0, 1, 0]);
      k.decal('hatch', 0.7, 0.7, [s * 1.5, -0.7, 0.75], [s, 0, 0], [0, 1, 0]);
      k.glow(quad(0.4, 0.13, [s * 1.0, -0.7, -1.5], [0, 0, -1]), GLOW.white);
      k.glow(quad(0.12, 0.13, [s * 1.36, -0.7, -1.5], [0, 0, -1]), GLOW.amber);
    }
    // sun visor
    k.paint(hull([[-1.46, 1.28, -0.32], [1.46, 1.28, -0.32], [-1.4, 1.14, -0.72], [1.4, 1.14, -0.72], [-1.46, 1.2, -0.32], [1.46, 1.2, -0.32], [-1.4, 1.1, -0.72], [1.4, 1.1, -0.72]]));
    // roof gear: light bar, horns, antenna
    k.dark(cbox(1.8, 0.12, 0.26, 0.04, [0, 1.36, -0.1]));
    for (let i = -2; i <= 2; i++) k.glow(quad(0.24, 0.07, [i * 0.34, 1.36, -0.231], [0, 0, -1]), i % 2 ? GLOW.amber : GLOW.white);
    for (const s of [-1, 1]) k.metal(cyl(0.05, 0.08, 0.36, 8, 'z', [s * 1.05, 1.38, 0.35]));
    k.dark(cyl(0.06, 0.08, 0.1, 8, 'y', [1.1, 1.35, 1.1]));
    k.metal(cyl(0.012, 0.012, 0.15, 4, 'y', [1.1, 1.43, 1.1]));
    k.decal('hazard', 2.8, 0.16, [0, 1.301, 1.3], [0, 1, 0], [0, 0, -1], [0, 0.97]);
    k.decal('emblem', 0.7, 0.7, [0, 1.301, 0.55], [0, 1, 0], [0, 0, -1]);
  },
});

part({
  id: 'ck-bridge', name: 'Command Bridge', category: 'cockpit', size: [4, 2, 3], tier: 3,
  mass: 32, hp: 900, cost: { iron: 60, titanium: 30, plates: 30, circuits: 14, optics: 8, cores: 1 },
  stats: { crew: 6, sensor: 1600, power: -4 },
  attach: faces([4, 2, 3], ['-y', '+z', '+x', '-x'], (c, f) => f === '-y' || c[1] === 0),
  mounts: [seat([0, 0.3, -0.8], 0), seat([-1.4, 0.3, -0.5], 1), seat([1.4, 0.3, -0.5], 2),
    { kind: 'sensor', pos: [1.8, 1.4, 1.2], dir: [0, 1, 0], data: { range: 1600 } },
    { kind: 'light', pos: [-2.9, -0.6, -2.2], dir: [-1, 0, 0], data: { color: GLOW.red, nav: true } },
    { kind: 'light', pos: [2.9, -0.6, -2.2], dir: [1, 0, 0], data: { color: GLOW.green, nav: true } }],
  paintable: true,
  desc: 'Multi-crew bridge with a panoramic window band and sensor mast.',
  build(k) {
    shell(k, 6, 1.2, 4.5, [0, -0.9, 0], { t: 0.12, bevel: 0.08 });
    // bridge superstructure (y -0.3 .. 1.1)
    const yb = -0.3, yt = 1.1;
    const A = [-2.7, yb + 0.42, -2.2], B = [2.7, yb + 0.42, -2.2], Cq = [2.25, yt, -0.95], D = [-2.25, yt, -0.95];
    k.paint(hull([[-2.85, yb, -2.2], [2.85, yb, -2.2], [-2.85, yb, 2.15], [2.85, yb, 2.15], A, B, Cq, D, [-2.4, yt, 2.0], [2.4, yt, 2.0]]));
    const Q = [A, B, Cq, D], sub = (u0, u1, v0, v1) => [onQuad(Q, u0, v0), onQuad(Q, u1, v0), onQuad(Q, u1, v1), onQuad(Q, u0, v1)];
    k.dark(plate4(sub(0.02, 0.98, 0.18, 0.8), 0.02, [0, 0, 0]));
    const n = 7;
    for (let i = 0; i < n; i++) {
      const u0 = 0.03 + i / n * 0.94 + 0.006, u1 = 0.03 + (i + 1) / n * 0.94 - 0.006;
      k.glass(plate4(sub(u0, u1, 0.22, 0.76), 0.015, [0, 0, 0], 0.02));
    }
    // side windows on the slanted flanks
    for (const s of [-1, 1]) {
      const F = [[s * 2.85, yb + 0.05, -2.1], [s * 2.85, yb + 0.05, 1.9], [s * 2.4, yt - 0.05, 1.9], [s * 2.25, yt - 0.05, -0.9]];
      const fq = (u0, u1, v0, v1) => [onQuad(F, u0, v0), onQuad(F, u1, v0), onQuad(F, u1, v1), onQuad(F, u0, v1)];
      for (let i = 0; i < 3; i++) k.glass(plate4(fq(0.12 + i * 0.22, 0.3 + i * 0.22, 0.35, 0.7), 0.015, [0, 0.4, 0], 0.005));
      k.decal('num5', 1.2, 0.6, [s * 3.0, -0.9, 0.6], [s, 0, 0], [0, 1, 0]);
      k.decal('hazard', 3.8, 0.16, [s * 3.0, -1.36, 0.0], [s, 0, 0], [0, 1, 0], [0, 1]);
      k.glow(quad(0.22, 0.22, [s * 3.0, -0.6, -1.95], [s, 0, 0]), s < 0 ? GLOW.red : GLOW.green);
    }
    // roof: sensor mast, comm dish, beacons (y 1.1 .. 1.5)
    k.dark(cbox(3.2, 0.1, 2.2, 0.04, [0, yt + 0.05, 0.6]));
    k.metal(cyl(0.06, 0.08, 0.3, 8, 'y', [1.8, yt + 0.2, 1.2]));
    k.metal(cbox(0.9, 0.04, 0.05, 0.01, [1.8, yt + 0.3, 1.2]));
    k.metal(lathe([[0.02, 0], [0.32, 0.12], [0.3, 0.13], [0.02, 0.03]], 12, { at: [-1.4, yt + 0.12, 1.3], smooth: true }));
    k.dark(cyl(0.05, 0.07, 0.12, 6, 'y', [-1.4, yt + 0.12, 1.3]));
    for (const x of [-0.6, 0.6]) lamp(k, [x, yt + 0.1, 1.6], [0, 1, 0], GLOW.red, 0.05);
    k.decal('emblem', 0.9, 0.9, [0, yt + 0.104, 0.55], [0, 1, 0], [0, 0, -1]);
    k.decal('stencil', 1.0, 0.5, [-0.9, yt + 0.104, 1.3], [0, 1, 0], [0, 0, -1]);
  },
});

part({
  id: 'ck-tower', name: 'Command Tower', category: 'cockpit', size: [3, 4, 3], tier: 4, unique: true,
  mass: 85, hp: 2400, cost: { titanium: 90, iridium: 12, plates: 60, circuits: 30, optics: 18, cores: 3 },
  stats: { crew: 12, sensor: 3500, power: -10, armor: 2 },
  attach: faces([3, 4, 3], ['-y', '+x', '-x', '+z', '-z'], (c, f) => f === '-y' || c[1] === 0),
  mounts: [seat([0, 1.6, -0.6], 0), seat([-1, 1.6, 0], 1), seat([1, 1.6, 0], 2),
    { kind: 'sensor', pos: [0, 2.9, 0.4], dir: [0, 1, 0], data: { range: 3500 } },
    { kind: 'light', pos: [0, 2.95, 0.4], dir: [0, 1, 0], data: { color: GLOW.red, blink: 1.2 } }],
  paintable: true,
  desc: 'Capital command tower: fleet bridge, long-range sensors. One per ship.',
  build(k) {
    // base
    shell(k, 4.5, 1.5, 4.5, [0, -2.25, 0], { t: 0.14, bevel: 0.1 });
    // tapering column
    k.paint(loftY([[3.7, 3.7, 0.3, -1.5], [3.3, 3.4, 0.3, -0.6], [2.5, 2.8, 0.3, 0.95]]));
    for (const s of [-1, 1]) {
      k.dark(loftY([[0.5, 3.8, 0.1, -1.5, 0], [0.4, 2.9, 0.1, 0.9, 0]]).translate(s * 1.5, 0, 0).scale(1, 1, 1));
      k.metal(pipe([[s * 1.05, -1.5, -1.6], [s * 0.95, -0.4, -1.55], [s * 0.8, 0.95, -1.3]], 0.06, 0.2, 6));
      k.decal('num7', 1.2, 0.6, [s * 2.25, -2.1, 0], [s, 0, 0], [0, 1, 0]);
    }
    // bridge deck: skirt, window band, roof
    k.paint(loftY([[2.6, 2.9, 0.3, 0.9], [4.3, 4.2, 0.6, 1.55]]));
    const oct = (w, d, b) => [[w / 2, d / 2 - b], [w / 2 - b, d / 2], [-w / 2 + b, d / 2], [-w / 2, d / 2 - b], [-w / 2, -d / 2 + b], [-w / 2 + b, -d / 2], [w / 2 - b, -d / 2], [w / 2, -d / 2 + b]];
    const ring = oct(4.2, 4.1, 0.6);
    k.glass(hull([...ring.map(([x, z]) => [x, 1.55, z]), ...ring.map(([x, z]) => [x * 0.97, 2.15, z * 0.97])]));
    for (const [x, z] of ring) k.dark(cbox(0.09, 0.6, 0.09, 0.02, [x * 0.985, 1.85, z * 0.985]));
    for (const [x, z] of oct(4.0, 3.9, 0.55)) k.dark(cbox(0.06, 0.6, 0.06, 0.02, [(x + 0) * 1.0, 1.85, z]).scale(1, 1, 1));
    k.dark(loftY([[4.3, 4.2, 0.6, 1.52], [4.32, 4.22, 0.6, 1.6]]));
    k.paint(loftY([[4.25, 4.15, 0.6, 2.12], [4.3, 4.2, 0.6, 2.22], [3.6, 3.5, 0.5, 2.45]]));
    // roof gear
    k.dark(loftY([[2.0, 2.0, 0.3, 2.44], [1.8, 1.8, 0.3, 2.56]]));
    k.metal(cyl(0.07, 0.1, 0.4, 8, 'y', [0, 2.7, 0.4]));
    k.metal(cbox(1.1, 0.04, 0.05, 0.01, [0, 2.8, 0.4]));
    k.metal(cbox(0.05, 0.04, 0.7, 0.01, [0, 2.74, 0.4]));
    lamp(k, [0, 2.89, 0.4], [0, 1, 0], GLOW.red, 0.05);
    k.metal(lathe([[0.03, 0], [0.42, 0.15], [0.39, 0.17], [0.03, 0.05]], 14, { smooth: true }).rotateX(-0.5).translate(-0.9, 2.62, -0.4));
    k.dark(cyl(0.05, 0.08, 0.1, 6, 'y', [-0.9, 2.6, -0.4]));
    for (const [x, z] of [[1.4, -1.3], [-1.4, 1.3], [1.4, 1.3]]) lamp(k, [x, 2.32, z], [0, 1, 0], GLOW.white, 0.04);
    k.decal('emblem', 1.0, 1.0, [0, -0.3, -1.63], [0, 0.2, -1], [0, 1, 0]);
    k.decal('hazard', 4.2, 0.22, [0, -1.68, -2.25], [0, 0, -1], [0, 1, 0], [0, 1]);
  },
});
