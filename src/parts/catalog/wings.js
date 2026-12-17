// Wings and fins. Each wing is registered as a right-hand (+X, starboard, green nav light) part and
// its mirrored left twin (port, red light). The root sits on the -X face of the footprint (the face
// that joins the hull); the wing tapers in thickness toward the tip.
import { pair, part, faces, lamp, C, GLOW, cbox, cyl, lathe } from './util.js';
import { slab, warp, pipe } from '../kit.js';

const light = (pos) => ({ kind: 'light', pos, dir: [1, 0, 0], data: { nav: true, side: 1 } });

// spec: W, D (metres), t root thickness, main polygon, le leading-edge strip, flaps [], tip [x, z] for the lamp.
function wing(k, side, s) {
  const xr = -s.W / 2, span = s.W, taper = s.taper ?? 0.5;
  const thin = g => warp(g, v => { v.y *= 1 - taper * Math.min(1, Math.max(0, (v.x - xr) / span)); });
  const y0 = s.y ?? 0;
  k.paint(thin(slab(s.main, s.t, 0.035)).translate(0, y0, 0));
  if (s.le) k.metal(thin(slab(s.le, s.t * 0.82, 0.03)).translate(0, y0, 0));
  for (const f of s.flaps || []) k.dark(thin(slab(f, s.t * 0.55, 0.02)).translate(0, y0, 0));
  // root fairing: flush with the attach face
  const rc = s.root ?? [-s.D / 2 + 0.15, s.D / 2 - 0.15];
  k.dark(cbox(0.26, Math.min(s.t + 0.22, C - 0.02), rc[1] - rc[0], 0.05, [xr + 0.13, y0, (rc[0] + rc[1]) / 2]));
  k.metal(cbox(0.05, s.t + 0.08, (rc[1] - rc[0]) * 0.8, 0.015, [xr + 0.285, y0, (rc[0] + rc[1]) / 2]));
  if (s.tip) {
    const [tx, tz] = s.tip, th = s.t * (1 - taper) / 2;
    k.dark(cbox(0.14, th * 2 + 0.04, 0.32, 0.03, [tx - 0.07, y0, tz + 0.16]));
    lamp(k, [tx - 0.07, y0 + th + 0.02, tz + 0.08], [0, 1, 0], side > 0 ? GLOW.green : GLOW.red, 0.045);
    lamp(k, [tx - 0.07, y0 - th - 0.02, tz + 0.08], [0, -1, 0], side > 0 ? GLOW.green : GLOW.red, 0.045);
  }
  // decals on the upper skin follow its thickness taper (height and tilt)
  const slope = s.t / 2 * taper / span;
  for (const [name, w, h, pos, nrm, up, ur] of s.decals || []) {
    if (nrm[1] === 1) {
      const y = y0 + s.t / 2 * (1 - taper * Math.min(1, Math.max(0, (pos[0] - xr) / span)));
      k.decal(name, w, h, [pos[0], y, pos[2]], [slope, 1, 0], up, ur);
    } else k.decal(name, w, h, pos, nrm, up, ur);
  }
}
const top = () => 0; // decal heights on the main skin are computed in wing()

// Delta S --------------------------------------------------------------------------------------------
{
  const W = 2 * C, D = 2 * C, xr = -W / 2, t = 0.24;
  const spec = {
    W, D, t,
    main: [[xr, -1.3], [1.3, 0.7], [1.3, 1.08], [xr, 1.08]],
    le: [[xr, -1.46], [1.42, 0.62], [1.3, 0.72], [xr, -1.3]],
    flaps: [[[xr + 0.35, 1.13], [1.05, 1.13], [1.05, 1.46], [xr + 0.35, 1.46]]],
    tip: [1.46, 0.62],
    decals: [['chevrons', 0.9, 0.22, [0.25, top(t, 0.82), 0.6], [0, 1, 0], [-1, 0, 0], [0, 0.5]], ['noStep', 0.5, 0.125, [-0.85, top(t, 0.95), 0.4], [0, 1, 0], [0, 0, -1]]],
  };
  pair({
    category: 'wing', size: [2, 1, 2], tier: 1, mass: 1.1, hp: 60, cost: { iron: 8, plates: 2 },
    stats: { turn: 12 }, attach: faces([2, 1, 2], ['-x'], c => c[0] === 0), mounts: [light([1.39, 0, 0.7])], paintable: true, tags: ['wing'],
    desc: 'Compact delta for light fighters. Carries a nav light.',
    build: (k, side) => wing(k, side, spec),
  }, ['wing-delta-s-r', 'wing-delta-s-l'], ['Delta Wing S (R)', 'Delta Wing S (L)']);
}

// Delta L --------------------------------------------------------------------------------------------
{
  const W = 3 * C, D = 4 * C, xr = -W / 2, t = 0.32;
  const spec = {
    W, D, t,
    main: [[xr, -2.75], [2.05, 1.55], [2.05, 2.36], [xr, 2.36]],
    le: [[xr, -2.96], [2.2, 1.45], [2.05, 1.6], [xr, -2.75]],
    flaps: [[[xr + 0.4, 2.42], [0.3, 2.42], [0.3, 2.96], [xr + 0.4, 2.96]], [[0.38, 2.42], [1.85, 2.42], [1.85, 2.96], [0.38, 2.96]]],
    tip: [2.2, 1.45],
    decals: [['wing', 0.9, 0.9, [0.6, top(t, 0.7), 1.4], [0, 1, 0], [0, 0, -1]], ['chevrons', 1.4, 0.28, [-0.4, top(t, 0.88), 0.2], [0, 1, 0], [-1, 0, 0], [0, 0.7]],
      ['noStep', 0.6, 0.15, [-1.6, top(t, 0.97), 1.6], [0, 1, 0], [0, 0, -1]]],
  };
  pair({
    category: 'wing', size: [3, 1, 4], tier: 2, mass: 3.2, hp: 170, cost: { iron: 18, titanium: 6, plates: 6 },
    stats: { turn: 30 }, attach: faces([3, 1, 4], ['-x'], c => c[0] === 0), mounts: [light([2.13, 0, 1.53])], paintable: true, tags: ['wing'],
    desc: 'Large delta with split flaps and a wing fence. Strong and roomy.',
    build: (k, side) => {
      wing(k, side, spec);
      // wing fence
      k.paint(slab([[-0.2, -1.4], [0.15, -0.95], [0.15, 1.9], [-0.2, 1.9]], 0.05, 0.015).rotateZ(Math.PI / 2).translate(0.35, 0.12, 0.3));
    },
  }, ['wing-delta-l-r', 'wing-delta-l-l'], ['Delta Wing L (R)', 'Delta Wing L (L)']);
}

// Swept ----------------------------------------------------------------------------------------------
{
  const W = 3 * C, D = 2 * C, xr = -W / 2, t = 0.26;
  const spec = {
    W, D, t, root: [-1.3, 0.5],
    main: [[xr, -1.3], [2.1, 0.55], [2.1, 1.12], [0.4, 0.95], [xr, 0.5]],
    le: [[xr, -1.46], [2.22, 0.42], [2.1, 0.55], [xr, -1.3]],
    flaps: [[[0.45, 1.0], [2.0, 1.17], [2.0, 1.46], [0.45, 1.3]]],
    tip: [2.22, 0.42],
    decals: [['stripeWhite', 0.62, 0.1, [1.55, 0, 0.69], [0, 1, 0], [1, 0, 0]], ['chevrons', 0.9, 0.22, [-1.1, top(t, 0.95), -0.2], [0, 1, 0], [-1, 0, 0], [0, 0.45]]],
  };
  pair({
    category: 'wing', size: [3, 1, 2], tier: 1, mass: 1.6, hp: 90, cost: { iron: 12, plates: 3 },
    stats: { turn: 18 }, attach: faces([3, 1, 2], ['-x'], c => c[0] === 0), mounts: [light([2.15, 0, 0.5])], paintable: true, tags: ['wing'],
    desc: 'Swept-back wing with an outboard aileron.',
    build: (k, side) => wing(k, side, spec),
  }, ['wing-swept-r', 'wing-swept-l'], ['Swept Wing (R)', 'Swept Wing (L)']);
}

// Forward swept --------------------------------------------------------------------------------------
{
  const W = 3 * C, D = 2 * C, xr = -W / 2, t = 0.26;
  const spec = {
    W, D, t, root: [-0.3, 1.35],
    main: [[xr, -0.1], [2.1, -1.2], [2.1, -0.4], [0.2, 0.95], [xr, 1.3]],
    le: [[xr, -0.28], [2.22, -1.46], [2.1, -1.2], [xr, -0.1]],
    flaps: [[[xr + 0.3, 1.38], [0.15, 1.05], [0.38, 1.2], [xr + 0.42, 1.46]]],
    tip: [2.22, -1.46],
    decals: [['stripeRed', 0.8, 0.1, [1.6, 0, -0.56], [0, 1, 0], [1, 0, 0]], ['warn', 0.3, 0.3, [-1.15, top(t, 0.96), 0.6], [0, 1, 0], [0, 0, -1]]],
  };
  pair({
    category: 'wing', size: [3, 1, 2], tier: 2, mass: 1.8, hp: 95, cost: { iron: 12, titanium: 4, plates: 3, circuits: 1 },
    stats: { turn: 26 }, attach: faces([3, 1, 2], ['-x'], c => c[0] === 0), mounts: [light([2.15, 0, -1.38])], paintable: true, tags: ['wing'],
    desc: 'Forward-swept wing: twitchy, agile, unmistakable.',
    build: (k, side) => wing(k, side, spec),
  }, ['wing-fwd-r', 'wing-fwd-l'], ['Forward-Swept Wing (R)', 'Forward-Swept Wing (L)']);
}

// Straight -------------------------------------------------------------------------------------------
{
  const W = 3 * C, D = C, xr = -W / 2, t = 0.22;
  const spec = {
    W, D, t, taper: 0.35, root: [-0.62, 0.62],
    main: [[xr, -0.58], [1.95, -0.48], [2.08, -0.36], [2.08, 0.32], [xr, 0.38]],
    le: [[xr, -0.74], [1.9, -0.62], [1.95, -0.48], [xr, -0.58]],
    flaps: [[[0.6, 0.42], [2.0, 0.37], [2.0, 0.72], [0.6, 0.72]], [[xr + 0.3, 0.43], [0.5, 0.43], [0.5, 0.72], [xr + 0.3, 0.72]]],
    tip: [2.2, -0.62],
    decals: [['hazard', 1.0, 0.1, [-1.4, 0, -0.05], [0, 1, 0], [1, 0, 0], [0, 0.34]], ['wing', 0.5, 0.5, [1.0, 0, -0.05], [0, 1, 0], [0, 0, -1]]],
  };
  pair({
    category: 'wing', size: [3, 1, 1], tier: 1, mass: 1.0, hp: 55, cost: { iron: 8, plates: 2 },
    stats: { turn: 10 }, attach: faces([3, 1, 1], ['-x'], c => c[0] === 0), mounts: [light([2.15, 0, -0.62])], paintable: true, tags: ['wing'],
    desc: 'Plain straight wing. Cheap, sturdy, easy to stack.',
    build: (k, side) => {
      // tip cap fairing for the straight wing (instead of the generic tip block)
      wing(k, side, { ...spec, tip: null });
      k.dark(cbox(0.14, t * 0.75, 1.3, 0.04, [2.18, 0, -0.04]));
      lamp(k, [2.18, t * 0.37 + 0.01, -0.5], [0, 1, 0], side > 0 ? GLOW.green : GLOW.red, 0.045);
      lamp(k, [2.18, t * 0.37 + 0.01, 0.5], [0, 1, 0], GLOW.white, 0.035);
    },
  }, ['wing-straight-r', 'wing-straight-l'], ['Straight Wing (R)', 'Straight Wing (L)']);
}

// Strut with tip pod ---------------------------------------------------------------------------------
{
  const W = 3 * C, D = 2 * C, xr = -W / 2, t = 0.2;
  pair({
    category: 'wing', size: [3, 1, 2], tier: 2, mass: 2.0, hp: 110, cost: { iron: 10, titanium: 4, plates: 3, circuits: 2 },
    stats: { turn: 22, sensor: 300 }, attach: faces([3, 1, 2], ['-x'], c => c[0] === 0),
    mounts: [light([1.75, 0.45, -1.2]), { kind: 'sensor', pos: [1.75, 0, -1.45], dir: [0, 0, -1], data: { range: 300 } }],
    paintable: true, tags: ['wing'],
    desc: 'Slim strut carrying a sensor pod. Pod can host a hardpoint later.',
    build: (k, side) => {
      wing(k, side, { W, D, t, taper: 0.2, root: [-0.62, 0.62], main: [[xr, -0.5], [1.4, -0.38], [1.4, 0.42], [xr, 0.55]], flaps: [], tip: null });
      // pod
      k.paint(lathe([[0, -1.45], [0.16, -1.36], [0.34, -1.05], [0.4, -0.6], [0.4, 0.8], [0.34, 1.2]], 14, { smooth: true, axis: 'y' }).rotateX(Math.PI / 2).translate(1.75, 0, 0));
      k.dark(lathe([[0.34, 1.2], [0.3, 1.32], [0.22, 1.42]], 14, { axis: 'y' }).rotateX(Math.PI / 2).translate(1.75, 0, 0));
      k.glow(lathe([[0.22, 1.43], [0, 1.43]], 14, { axis: 'y' }).rotateX(Math.PI / 2).translate(1.75, 0, 0), GLOW.engine);
      k.metal(lathe([[0.402, -0.3], [0.402, -0.18]], 14, { axis: 'y' }).rotateX(Math.PI / 2).translate(1.75, 0, 0));
      k.glass(cbox(0.2, 0.12, 0.3, 0.04, [1.75, 0.28, -0.75]));
      k.dark(cbox(0.6, 0.06, 0.8, 0.02, [1.6, -0.03, 0.0]));
      lamp(k, [1.75, 0.4, -0.1], [0, 1, 0], side > 0 ? GLOW.green : GLOW.red, 0.045);
      k.decal('stripeWhite', 0.2, 1.2, [1.75, 0.405, 0.4], [0, 1, 0], [0, 0, -1]);
      k.decal('stencil', 0.6, 0.3, [0.2, t / 2 * (1 - 0.2 * 1.7 / W), 0.05], [0.004, 1, 0], [0, 0, -1]);
    },
  }, ['wing-strut-r', 'wing-strut-l'], ['Strut Wing w/ Pod (R)', 'Strut Wing w/ Pod (L)']);
}

// Folding (gull) wing --------------------------------------------------------------------------------
{
  const W = 3 * C, D = 2 * C, xr = -W / 2, t = 0.24, a = 0.32, hx = 0.0, hy = -0.12;
  pair({
    category: 'wing', size: [3, 1, 2], tier: 2, mass: 2.2, hp: 120, cost: { iron: 12, titanium: 6, plates: 4, circuits: 2 },
    stats: { turn: 24 }, attach: faces([3, 1, 2], ['-x'], c => c[0] === 0), mounts: [light([2.0, 0.6, 0.35])], paintable: true, tags: ['wing'],
    desc: 'Cranked wing with an armoured hinge knuckle and upturned outer panel.',
    build: (k, side) => {
      // inner panel
      wing(k, side, { W, D, t, taper: 0, y: hy, root: [-1.3, 1.3], main: [[xr, -1.3], [hx, -0.95], [hx, 1.05], [xr, 1.2]], le: [[xr, -1.46], [hx, -1.1], [hx, -0.95], [xr, -1.3]], flaps: [[[xr + 0.3, 1.25], [hx - 0.1, 1.1], [hx - 0.1, 1.42], [xr + 0.3, 1.46]]] });
      // outer panel, rotated about the hinge axis (z)
      const outer = g => g.translate(-hx, -hy, 0).rotateZ(a).translate(hx, hy, 0);
      const L = 2.05;
      const thinO = g => warp(g, v => { v.y *= 1 - 0.5 * Math.min(1, Math.max(0, (v.x - hx) / L)); });
      k.paint(outer(thinO(slab([[hx + 0.08, -0.9], [hx + L, -0.15], [hx + L, 0.45], [hx + 0.08, 1.0]], t * 0.9, 0.03))));
      k.metal(outer(thinO(slab([[hx + 0.08, -1.06], [hx + L + 0.08, -0.3], [hx + L, -0.15], [hx + 0.08, -0.9]], t * 0.75, 0.025))));
      k.dark(outer(thinO(slab([[hx + 0.4, 1.0], [hx + L - 0.1, 0.5], [hx + L - 0.1, 0.8], [hx + 0.4, 1.3]], t * 0.5, 0.02))));
      k.dark(outer(cbox(0.12, t * 0.55, 0.5, 0.03, [hx + L + 0.02, 0, 0.2])));
      // hinge knuckle
      k.metal(cyl(0.16, 0.16, 2.0, 12, 'z', [hx, hy, 0.02]));
      k.trim(cyl(0.18, 0.18, 0.14, 12, 'z', [hx, hy, -0.85]));
      k.trim(cyl(0.18, 0.18, 0.14, 12, 'z', [hx, hy, 0.85]));
      k.dark(pipe([[hx - 0.6, hy + 0.16, -0.4], [hx + 0.35, hy + 0.35, -0.4]], 0.05, 0.05, 6));
      const tip = [hx + (L + 0.02) * Math.cos(a), hy + (L + 0.02) * Math.sin(a)];
      lamp(k, [tip[0] - 0.03, tip[1] + 0.09, 0.35], [0, 1, 0], side > 0 ? GLOW.green : GLOW.red, 0.045);
      k.decal('chevrons', 0.8, 0.2, [-1.0, hy + t / 2, 0.0], [0, 1, 0], [-1, 0, 0], [0, 0.4]);
    },
  }, ['wing-fold-r', 'wing-fold-l'], ['Gull Wing (R)', 'Gull Wing (L)']);
}

// Tail fin (symmetric) -------------------------------------------------------------------------------
part({
  id: 'wing-fin', name: 'Tail Fin', category: 'wing', size: [1, 2, 2], tier: 1,
  mass: 0.9, hp: 50, cost: { iron: 6, plates: 2 },
  stats: { turn: 14 }, attach: faces([1, 2, 2], ['-y'], c => c[1] === 0),
  mounts: [{ kind: 'light', pos: [0, 1.45, 1.1], dir: [0, 1, 0], data: { color: GLOW.white, blink: 1.0 } }],
  paintable: true, tags: ['wing'],
  desc: 'Swept vertical stabiliser with a strobe on top.',
  build(k) {
    // planform in (height h, z): build in XZ then stand it up (x -> y)
    const up = g => g.rotateZ(Math.PI / 2);
    const H = 2 * C, t = 0.22, yb = -H / 2;
    const thin = g => warp(g, v => { v.x *= 1 - 0.5 * Math.min(1, Math.max(0, (v.y - yb) / H)); });
    k.paint(thin(up(slab([[yb, -1.25], [1.25, 0.55], [1.25, 1.2], [yb, 1.2]], t, 0.035))));
    k.metal(thin(up(slab([[yb, -1.46], [1.36, 0.42], [1.25, 0.55], [yb, -1.25]], t * 0.8, 0.03))));
    k.dark(thin(up(slab([[yb + 0.6, 1.25], [1.1, 1.25], [1.1, 1.46], [yb + 0.6, 1.46]], t * 0.5, 0.02))));
    k.dark(cbox(0.36, 0.24, 2.6, 0.05, [0, yb + 0.12, 0]));
    k.dark(cbox(t * 0.6, 0.12, 0.5, 0.03, [0, 1.3, 0.95]));
    lamp(k, [0, 1.36, 1.1], [0, 1, 0], GLOW.white, 0.045);
    for (const s of [-1, 1]) {
      const at = y => t / 2 * (1 - 0.5 * (y - yb) / H), sl = t / 2 * 0.5 / H;
      k.decal('wing', 0.6, 0.6, [s * at(0.25), 0.25, 0.55], [s, sl, 0], [0, 1, 0]);
      k.decal('num0', 0.5, 0.25, [s * at(-0.55), -0.55, 0.4], [s, sl, 0], [0, 1, 0]);
    }
  },
});
