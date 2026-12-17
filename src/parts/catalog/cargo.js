// Cargo: framed containers, a pressure tank for gas and an ore hopper. stats.cargo is ore units.
import { part, faces, lamp, plate4, C, GLOW, cbox, cyl, lathe, torus } from './util.js';
import { pipe, fplate } from '../kit.js';

// Corrugated container with a dark edge frame, corner castings and rear doors.
function container(k, w, h, d, o = {}) {
  const b = o.beam ?? 0.13, hw = w / 2, hh = h / 2, hd = d / 2;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    k.dark(cbox(b, b, d - 2 * b, 0.025, [sx * (hw - b / 2), sy * (hh - b / 2), 0]));
    k.dark(cbox(w - 2 * b, b, b, 0.025, [0, sy * (hh - b / 2), sx * (hd - b / 2)]));
    k.dark(cbox(b, h - 2 * b, b, 0.025, [sx * (hw - b / 2), 0, sy * (hd - b / 2)]));
    for (const sz of [-1, 1]) k.metal(cbox(b + 0.02, b + 0.02, b + 0.02, 0, [sx * (hw - b / 2 - 0.01), sy * (hh - b / 2 - 0.01), sz * (hd - b / 2 - 0.01)]));
  }
  // walls: recessed panel + ribs reaching the face
  const rib = 0.07, rec = 0.05, lh = Math.min(0.42, h * 0.22), lw = lh * 2.4, lz = -hd * 0.3;
  for (const s of [-1, 1]) {
    k.paint(cbox(0.06, h - 2 * b, d - 2 * b, 0.01, [s * (hw - rec - 0.03), 0, 0]));
    const n = Math.max(3, Math.round((d - 2 * b) / 0.34));
    for (let i = 0; i < n; i++) {
      const z = -hd + b + (i + 0.5) * (d - 2 * b) / n;
      if (o.code !== undefined && Math.abs(z - lz) < lw / 2 + rib) continue; // label panel interrupts the corrugation
      k.paint(cbox(rec, h - 2 * b - 0.04, rib, 0, [s * (hw - rec / 2), 0, z]));
    }
    if (o.code !== undefined) {
      k.paint(fplate(s > 0 ? '+x' : '-x', lh * 1.5, lw, rec, 0.02, [s * (hw - rec), hh * 0.3, lz]));
      k.decal('num' + o.code, lh * 2, lh, [s * hw, hh * 0.3, lz], [s, 0, 0], [0, 1, 0]);
    }
    k.paint(cbox(w - 2 * b, 0.06, d - 2 * b, 0.01, [0, s * (hh - rec - 0.03), 0]));
    const m = Math.max(2, Math.round((w - 2 * b) / 0.5));
    for (let i = 0; i < m; i++) k.paint(cbox(w - 2 * b - 0.04, rec, rib * 1.6, 0, [0, s * (hh - rec / 2), -hd + b + (i + 0.5) * (d - 2 * b) / m]).scale(1, 1, 1));
  }
  // front wall and rear doors
  k.paint(cbox(w - 2 * b, h - 2 * b, 0.08, 0.01, [0, 0, -hd + rec]));
  for (const s of [-1, 1]) {
    k.paint(cbox((w - 2 * b) / 2 - 0.02, h - 2 * b - 0.02, 0.08, 0.015, [s * ((w - 2 * b) / 4 + 0.005), 0, hd - rec]));
    for (const f of [0.3, 0.75]) k.metal(cyl(0.025, 0.025, h - 2 * b - 0.1, 6, 'y', [s * (w - 2 * b) / 2 * f, 0, hd - 0.036]));
    k.trim(cbox(0.05, 0.12, 0.025, 0, [s * (w - 2 * b) / 2 * 0.3 + s * 0.06, -0.05, hd - 0.0225]));
  }
}

part({
  id: 'cargo-box-s', name: 'Cargo Container S', category: 'cargo', size: [1, 1, 2], tier: 1,
  mass: 1.4, hp: 60, cost: { iron: 10, plates: 1 }, stats: { cargo: 14 },
  paintable: true,
  desc: 'Standard framed container. Stacks on any face.',
  build(k) { container(k, C, C, 2 * C, { code: 4 }); },
});

part({
  id: 'cargo-box-l', name: 'Cargo Container L', category: 'cargo', size: [2, 2, 3], tier: 2,
  mass: 6, hp: 220, cost: { iron: 30, titanium: 6, plates: 4 }, stats: { cargo: 90 },
  paintable: true,
  desc: 'Heavy intermodal container for freighters.',
  build(k) { container(k, 2 * C, 2 * C, 3 * C, { code: 6, beam: 0.18 }); },
});

part({
  id: 'cargo-pod', name: 'Cargo Pod', category: 'cargo', size: [1, 1, 1], tier: 1,
  mass: 0.6, hp: 30, cost: { iron: 5, ice: 2 }, stats: { cargo: 5 },
  attach: faces([1, 1, 1], ['+z', '-z', '-y']), paintable: true,
  desc: 'Small pressurised pod between two end frames.',
  build(k) {
    for (const s of [-1, 1]) {
      const z = s * (C / 2 - 0.07);
      for (const t of [-1, 1]) { k.dark(cbox(C, 0.14, 0.14, 0, [0, t * (C / 2 - 0.07), z])); k.dark(cbox(0.14, C - 0.28, 0.14, 0, [t * (C / 2 - 0.07), 0, z])); }
      for (const a of [0.785, -0.785]) k.dark(cbox(0.08, C * 1.2, 0.06, 0, [0, 0, z]).rotateZ(a));
      k.paint(lathe([[0.42, 0], [0.42, 0.1], [0.3, 0.1]], 12, { axis: s < 0 ? '-z' : 'z', at: [0, 0, s * 0.56] }));
    }
    k.dark(cbox(1.2, 0.1, C - 0.24, 0.03, [0, -0.66, 0]));
    k.paint(lathe([[0.4, -0.58], [0.55, -0.48], [0.6, -0.3], [0.6, 0.3], [0.55, 0.48], [0.4, 0.58]], 12, { smooth: true, axis: 'z' }));
    for (const z of [-0.2, 0.2]) k.trim(lathe([[0.615, z - 0.03], [0.615, z + 0.03]], 12, { axis: 'z' }));
    k.metal(pipe([[0.45, 0.4, -0.62], [0.45, 0.4, 0.62]], 0.03, 0.05, 6));
    k.decal('stripeWhite', 0.5, 0.08, [0, 0.0, -C / 2 + 0.17], [0, 0, -1], [0, 1, 0]);
  },
});

part({
  id: 'cargo-tank', name: 'Pressure Tank', category: 'cargo', size: [2, 2, 3], tier: 2,
  mass: 5, hp: 160, cost: { iron: 20, titanium: 10, plates: 3, circuits: 1 }, stats: { cargo: 70, gas: 1 },
  attach: faces([2, 2, 3], ['-y', '+z', '-z']), paintable: true, tags: ['gas'],
  desc: 'Cryo tank for helium-3 and ice slurry. Stores gas cargo.',
  build(k) {
    const W = 2 * C, D = 3 * C, h = W / 2;
    // end frames and cradle
    for (const s of [-1, 1]) {
      const z = s * (D / 2 - 0.08);
      k.dark(cbox(W, 0.16, 0.16, 0.04, [0, -h + 0.08, z])); k.dark(cbox(W, 0.16, 0.16, 0.04, [0, h - 0.08, z]));
      k.dark(cbox(0.16, W - 0.32, 0.16, 0.04, [-h + 0.08, 0, z])); k.dark(cbox(0.16, W - 0.32, 0.16, 0.04, [h - 0.08, 0, z]));
      for (const sx of [-1, 1]) k.dark(cbox(0.14, 0.14, D - 0.32, 0.03, [sx * (h - 0.07), -h + 0.07, 0]));
    }
    for (const z of [-1.2, 1.2]) k.paint(lathe([[1.1, -0.1], [1.22, -0.1], [1.22, 0.1], [1.1, 0.1]], 20, { axis: 'z', at: [0, 0, z] }));
    for (const z of [-1.2, 1.2]) k.dark(cbox(2.2, 0.35, 0.2, 0.04, [0, -1.1, z]));
    // tank
    k.paint(lathe([[0, -2.1], [0.45, -2.0], [0.82, -1.75], [1.02, -1.35], [1.08, -0.9], [1.08, 0.9], [1.02, 1.35], [0.82, 1.75], [0.45, 2.0], [0, 2.1]], 20, { smooth: true, axis: 'y' }).rotateX(Math.PI / 2));
    for (const z of [-0.45, 0.45]) k.trim(cyl(1.1, 1.1, 0.08, 20, 'z', [0, 0, z]));
    // valve manifold
    k.metal(cyl(0.16, 0.16, 0.25, 10, 'y', [0, 1.15, 0.3]));
    k.metal(torus(0.14, 0.025, 12, 4, 'y', [0, 1.3, 0.3]));
    k.metal(pipe([[0, 1.15, 0.3], [0, 1.2, 1.4], [0.6, 1.2, 1.4], [0.6, 1.2, 2.15]], 0.05, 0.15, 6));
    k.metal(pipe([[0.4, 1.0, -0.6], [1.2, 1.0, -0.6], [1.2, 1.0, -2.15]], 0.045, 0.15, 6));
    k.decal('fuel', 1.1, 0.27, [1.085, 0.0, 0.0], [1, 0, 0], [0, 1, 0]);
    k.decal('fuel', 1.1, 0.27, [-1.085, 0.0, 0.0], [-1, 0, 0], [0, 1, 0]);
    lamp(k, [h - 0.1, h - 0.16, D / 2 - 0.08], [0, 1, 0], GLOW.amber, 0.04);
  },
});

part({
  id: 'cargo-hopper', name: 'Ore Hopper', category: 'cargo', size: [2, 2, 2], tier: 2,
  mass: 4.5, hp: 180, cost: { iron: 26, plates: 3 }, stats: { cargo: 60, ore: 1 },
  attach: faces([2, 2, 2], ['-y', '+x', '-x', '+z', '-z']), paintable: true, tags: ['ore'],
  desc: 'Open funnel bin fed by the mining laser\'s collector. Ore only.',
  build(k) {
    const W = 2 * C, h = W / 2;
    // corner legs and rim frame
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.dark(cbox(0.2, W, 0.2, 0.04, [x * (h - 0.1), 0, z * (h - 0.1)]));
    for (const s of [-1, 1]) {
      k.paint(cbox(W, 0.2, 0.2, 0.04, [0, h - 0.1, s * (h - 0.1)]));
      k.paint(cbox(0.2, 0.2, W - 0.4, 0.04, [s * (h - 0.1), h - 0.1, 0]));
      k.dark(cbox(W - 0.4, 0.16, 0.16, 0.03, [0, -h + 0.08, s * (h - 0.1)]));
      k.dark(cbox(0.16, 0.16, W - 0.4, 0.03, [s * (h - 0.1), -h + 0.08, 0]));
    }
    // sloped walls of the funnel
    const top = h - 0.2, bot = -0.45, ro = h - 0.2, ri = 0.42;
    const walls = [
      [[-ro, top, -ro], [ro, top, -ro], [ri, bot, -ri], [-ri, bot, -ri]],
      [[ro, top, ro], [-ro, top, ro], [-ri, bot, ri], [ri, bot, ri]],
      [[ro, top, -ro], [ro, top, ro], [ri, bot, ri], [ri, bot, -ri]],
      [[-ro, top, ro], [-ro, top, -ro], [-ri, bot, -ri], [-ri, bot, ri]],
    ];
    for (const q of walls) { k.paint(plate4(q, 0.06, [0, 2, 0])); k.dark(plate4(q, 0.02, [0, -2, 0], 0.0).translate(0, 0, 0)); }
    // ribs on the outside of the funnel
    for (const s of [-1, 1]) for (const f of [-0.5, 0.5]) {
      k.dark(plate4([[f * ro, top - 0.05, s * ro], [f * ro + 0.06, top - 0.05, s * ro], [f * ri + 0.06, bot + 0.05, s * ri], [f * ri, bot + 0.05, s * ri]].map(([x, y, z]) => [x, y, z * 1.0]), 0.1, [0, 3, 0]));
    }
    // chute and valve
    k.dark(cbox(0.9, 0.4, 0.9, 0.06, [0, bot - 0.2, 0]));
    k.metal(cyl(0.3, 0.34, 0.3, 12, 'y', [0, bot - 0.55, 0]));
    k.trim(cyl(0.36, 0.36, 0.06, 12, 'y', [0, bot - 0.42, 0]));
    // intake grate across the top
    for (let i = -3; i <= 3; i++) k.metal(cbox(W - 0.45, 0.05, 0.05, 0.01, [0, top - 0.02, i * 0.36]));
    k.metal(cbox(0.06, 0.06, W - 0.45, 0.01, [0, top - 0.02, 0]));
    for (const s of [-1, 1]) {
      k.decal('hazard', 2.4, 0.18, [0, h - 0.1, s * h], [0, 0, s], [0, 1, 0], [0, 0.82]);
      k.decal('num' + (s > 0 ? 5 : 2), 0.34, 0.17, [s * h, h - 0.1, 0.6], [s, 0, 0], [0, 1, 0]);
    }
  },
});
