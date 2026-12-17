// Core part set: structural shapes (blocks, slopes, corners, rounds, plates, beams) and the minimal
// functional parts the game needs on its own. Richer parts come from the parts catalog.
import * as THREE from 'three';
import { registerPart, getPart, PAINT_GLOW } from './api.js';
import { H, solid, boxPlanes, wedgePlanes, cornerPlanes, innerPlanes, roundedSolid, cutThrough, tube, inward, half } from './shapes.js';

const glow = (hex, k) => new THREE.Color(hex).multiplyScalar(k);
const F = (face, at = [0, 0, 0]) => ({ at, face });
const faces = (list, at) => list.map(f => F(f, at));
// attach lists for multi-cell parts along local Z (k = 0 is the front cell)
const alongZ = (len, list) => { const o = []; for (let k = 0; k < len; k++) o.push(...faces(list, [0, 0, k])); return o; };
const reg = def => { if (!getPart(def.id)) registerPart(def); };

// ---------- structure ----------
const S = { category: 'structure', paintable: true, tier: 1 };
reg({ ...S, id: 'core-cube', name: 'Block', size: [1, 1, 1], mass: 1, hp: 24, cost: { iron: 2 }, solid: true,
  desc: 'Basic hull block. Every face joins.', build: b => b.add('paint', solid(boxPlanes([-H, -H, -H], [H, H, H]))) });
reg({ ...S, id: 'core-cube-2', name: 'Long block', size: [1, 1, 2], mass: 2, hp: 48, cost: { iron: 4 }, solid: true,
  desc: 'Two cells long, one clean panel.', build: b => b.add('paint', solid(boxPlanes([-H, -H, -2 * H], [H, H, 2 * H]))) });
reg({ ...S, id: 'core-slope', name: 'Slope', size: [1, 1, 1], mass: 0.7, hp: 24, cost: { iron: 2 }, attach: faces(['-y', '+z', '+x', '-x']),
  desc: 'Wedge for noses, ramps and swept edges.', build: b => b.add('paint', solid(wedgePlanes([1, 1, 1]))) });
reg({ ...S, id: 'core-slope-2', name: 'Long slope', size: [1, 1, 2], mass: 1.4, hp: 48, cost: { iron: 4 }, attach: [...alongZ(2, ['-y', '+x', '-x']), F('+z', [0, 0, 1])],
  desc: 'Gentle two-cell wedge for sleek noses.', build: b => b.add('paint', solid(wedgePlanes([1, 1, 2]))) });
reg({ ...S, id: 'core-slope-half', name: 'Low slope', size: [1, 1, 1], mass: 0.4, hp: 12, cost: { iron: 1 }, attach: faces(['-y', '+z', '+x', '-x']),
  desc: 'Half-height wedge for fairings and canopy rails.',
  build: b => b.add('paint', solid([...boxPlanes([-H, -H, -H], [H, 0, H]), cutThrough([0, 2 * H, -H], [0, 0, H])])) });
reg({ ...S, id: 'core-corner', name: 'Corner', size: [1, 1, 1], mass: 0.4, hp: 12, cost: { iron: 1 }, mirror: 'xy', attach: faces(['-x', '-y', '+z']),
  desc: 'Tetra corner that closes slopes at the edges.', build: b => b.add('paint', solid(cornerPlanes([1, 1, 1]))) });
reg({ ...S, id: 'core-corner-2', name: 'Long corner', size: [1, 1, 2], mass: 0.8, hp: 24, cost: { iron: 2 }, mirror: 'xy', attach: [...alongZ(2, ['-x', '-y']), F('+z', [0, 0, 1])],
  desc: 'Two-cell tetra corner to finish long slopes.', build: b => b.add('paint', solid(cornerPlanes([1, 1, 2]))) });
reg({ ...S, id: 'core-inner', name: 'Inner corner', size: [1, 1, 1], mass: 0.9, hp: 30, cost: { iron: 2 }, mirror: 'xy',
  desc: 'Block with one corner cut away, joins two slopes.', build: b => b.add('paint', solid(innerPlanes([1, 1, 1]))) });
reg({ ...S, id: 'core-inner-2', name: 'Long inner corner', size: [1, 1, 2], mass: 1.8, hp: 60, cost: { iron: 4 }, mirror: 'xy',
  desc: 'Two-cell inner corner for long slopes.', build: b => b.add('paint', solid(innerPlanes([1, 1, 2]))) });
reg({ ...S, id: 'core-round', name: 'Rounded edge', size: [1, 1, 1], mass: 0.8, hp: 24, cost: { iron: 2 }, attach: faces(['-y', '+z', '+x', '-x']),
  desc: 'Quarter-round for smooth leading edges.', build: b => b.add('paint', roundedSolid([1, 1, 1])) });
reg({ ...S, id: 'core-round-2', name: 'Long rounded edge', size: [1, 1, 2], mass: 1.6, hp: 48, cost: { iron: 4 }, attach: [...alongZ(2, ['-y', '+x', '-x']), F('+z', [0, 0, 1])],
  desc: 'Two-cell rounded nose or edge.', build: b => b.add('paint', roundedSolid([1, 1, 2], 10)) });
reg({ ...S, id: 'core-half', name: 'Half block', size: [1, 1, 1], mass: 0.5, hp: 18, cost: { iron: 1 },
  desc: 'Half-height block for steps and decks.', build: b => b.add('paint', solid(boxPlanes([-H, -H, -H], [H, 0, H]))) });
reg({ ...S, id: 'core-plate', name: 'Plate', size: [1, 1, 1], mass: 0.25, hp: 6, cost: { iron: 1 },
  desc: 'Thin mid-cell plate. Wing skins and decks; lines up with fins.', build: b => b.add('paint', solid(boxPlanes([-H, -0.11, -H], [H, 0.11, H]), { bevel: 0.035 })) });
reg({ ...S, id: 'core-plate-2', name: 'Wide plate', size: [2, 1, 2], mass: 1, hp: 24, cost: { iron: 3 },
  desc: 'Two by two thin plate for big wing skins.', build: b => b.add('paint', solid(boxPlanes([-2 * H, -0.11, -2 * H], [2 * H, 0.11, 2 * H]), { bevel: 0.035 })) });
const beam = len => b => {
  const r = 0.26;
  b.add('paint', solid(boxPlanes([-r, -r, -len * H + 0.12], [r, r, len * H - 0.12]), { bevel: 0.05 }));
  for (const s of [-1, 1]) b.add('dark', solid(boxPlanes([-r - 0.05, -r - 0.05, s > 0 ? len * H - 0.14 : -len * H], [r + 0.05, r + 0.05, s > 0 ? len * H : -len * H + 0.14]), { bevel: 0.03 }));
};
reg({ ...S, id: 'core-beam', name: 'Strut', size: [1, 1, 1], mass: 0.3, hp: 12, cost: { iron: 1 },
  desc: 'Light structural strut. Joins on every face.', build: beam(1) });
reg({ ...S, id: 'core-beam-2', name: 'Long strut', size: [1, 1, 2], mass: 0.6, hp: 24, cost: { iron: 2 },
  desc: 'Two-cell strut for frames and booms.', build: beam(2) });
const armorBox = (planes) => b => {
  b.add('paint', solid(planes, { bevel: 0.15 }), '#b9bfc8');
};
reg({ ...S, id: 'core-armor', name: 'Armor block', size: [1, 1, 1], mass: 2.5, hp: 120, cost: { iron: 2, titanium: 2 }, solid: true, stats: { armor: 6 },
  desc: 'Heavy plating: three times the hits, shrugs off small arms.', build: armorBox(boxPlanes([-H, -H, -H], [H, H, H])) });
reg({ ...S, id: 'core-armor-slope', name: 'Armor slope', size: [1, 1, 1], mass: 1.8, hp: 90, cost: { iron: 2, titanium: 1 }, stats: { armor: 5 }, attach: faces(['-y', '+z', '+x', '-x']),
  desc: 'Sloped heavy plating for armoured prows.', build: armorBox(wedgePlanes([1, 1, 1])) });

// ---------- functional core ----------
reg({ id: 'core-cockpit', name: 'Cockpit', category: 'cockpit', size: [1, 1, 1], mass: 3, hp: 180, tier: 1, unique: true, paintable: true,
  cost: { iron: 4, ice: 3, crystal: 1 }, stats: { power: 26, sensor: 400 },
  mounts: [{ kind: 'seat', pos: [0, 0.42, 0.1], dir: [0, 0, -1] }],
  desc: 'Single-seat command pod. Exactly one per ship; losing it loses the ship.',
  build: b => {
    // armoured tub with a sloped nose, bubble canopy, side light strips
    b.add('paint', solid([...boxPlanes([-H, -H, -H], [H, 0.12, H]), cutThrough([0, 1, -0.9], [0, 0.12, -0.25]), cutThrough([0, -1, -1.4], [0, -H, -0.35])]));
    const canopy = new THREE.SphereGeometry(1, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.5, 0.52, 0.68).translate(0, 0.1, -0.02);
    b.add('glass', canopy);
    b.add('dark', solid(boxPlanes([-0.56, 0.06, -0.3], [0.56, 0.16, 0.72]), { bevel: 0.03 }));
    for (const s of [-1, 1]) b.add('glow', new THREE.BoxGeometry(0.05, 0.05, 0.9).translate(s * (H + 0.005), -0.3, 0.1), glow('#7fd8ff', 2.4));
    b.add('trim', solid(boxPlanes([-0.2, 0.12, 0.52], [0.2, 0.3, H]), { bevel: 0.04 }));
  } });
reg({ id: 'core-thruster', name: 'Thruster', category: 'engine', size: [1, 1, 1], mass: 1.5, hp: 36, tier: 1,
  cost: { iron: 2, copper: 3 }, stats: { thrust: 1690 }, attach: faces(['-z', '+x', '-x', '+y', '-y']),
  mounts: [{ kind: 'thruster', pos: [0, 0, H], dir: [0, 0, 1], data: { size: 1 } }],
  desc: 'Main engine. Fires backwards out of its nozzle; keep the space behind it clear.',
  build: b => {
    b.add('dark', solid(boxPlanes([-H, -H, -H], [H, H, 0.05]), { bevel: 0.08 }));
    b.add('metal', solid(boxPlanes([-0.6, -0.6, 0.05], [0.6, 0.6, 0.25]), { bevel: 0.05 }));
    b.add('metal', tube(0.6, 0.45, 0.5, 20, true).translate(0, 0, 0.5));
    b.add('dark', inward(tube(0.56, 0.41, 0.48, 20, true).translate(0, 0, 0.5)));
    b.add('trim', new THREE.TorusGeometry(0.6, 0.045, 6, 24).translate(0, 0, H - 0.03));
    b.add('glow', new THREE.CircleGeometry(0.44, 20).translate(0, 0, 0.3), glow('#9fe6ff', 1.6));
    for (const s of [-1, 1]) b.add('glow', new THREE.BoxGeometry(0.04, 0.5, 0.04).translate(s * (H + 0.005), 0, -0.35), glow('#ffae3a', 2));
  } });
reg({ id: 'core-mining-laser', name: 'Mining laser', category: 'weapon', size: [1, 1, 1], mass: 1, hp: 24, tier: 1,
  cost: { copper: 3, crystal: 1 }, stats: { mining: 22, power: -3 }, attach: faces(['+z', '+x', '-x', '+y', '-y']),
  mounts: [{ kind: 'weapon', pos: [0, 0, -H], dir: [0, 0, -1], data: { weapon: 'mining' } }],
  desc: 'Cuts ore from asteroids and burns raiders. Needs a clear line in front.',
  build: b => {
    b.add('dark', solid(boxPlanes([-0.55, -0.55, -0.05], [0.55, 0.55, H]), { bevel: 0.08 }));
    b.add('metal', solid(boxPlanes([-H, -H, 0.25], [H, H, H]), { bevel: 0.06 }));
    b.add('metal', tube(0.3, 0.17, 0.75, 14).translate(0, 0, -0.4));
    for (const z of [-0.2, -0.45]) b.add('trim', new THREE.TorusGeometry(0.26 + z * 0.2, 0.04, 6, 18).translate(0, 0, z));
    b.add('glow', new THREE.OctahedronGeometry(0.15).translate(0, 0, -H + 0.02), glow('#7fe8ff', 3));
    for (const s of [-1, 1]) b.add('glow', new THREE.BoxGeometry(0.4, 0.04, 0.04).translate(0, s * 0.56, 0.1), glow('#7fe8ff', 1.6));
  } });
reg({ id: 'core-cargo', name: 'Cargo pod', category: 'cargo', size: [1, 1, 1], mass: 1.2, hp: 24, tier: 1, solid: true,
  cost: { iron: 3, ice: 2, titanium: 1 }, stats: { cargo: 10 },
  desc: 'Holds 10 units of ore or goods.',
  build: b => {
    b.add('metal', solid(boxPlanes([-H, -H, -H], [H, H, H]), { bevel: 0.1 }), '#e8e2d2');
    for (const z of [-0.45, 0, 0.45]) b.add('dark', solid(boxPlanes([-H - 0.02, -H - 0.02, z - 0.06], [H + 0.02, H + 0.02, z + 0.06]), { bevel: 0.02 }));
    for (const s of [-1, 1]) b.add('trim', solid(boxPlanes([s > 0 ? H - 0.02 : -H - 0.03, -0.18, -0.36], [s > 0 ? H + 0.03 : -H + 0.02, 0.18, 0.36]), { bevel: 0.02 }));
  } });
reg({ id: 'core-shield', name: 'Shield emitter', category: 'shield', size: [1, 1, 1], mass: 1.5, hp: 24, tier: 1,
  cost: { copper: 2, ice: 2, crystal: 1 }, stats: { shield: 10, power: -2 }, attach: faces(['-y', '+x', '-x', '+z', '-z']),
  mounts: [{ kind: 'shield', pos: [0, 0.4, 0], dir: [0, 1, 0], data: { radius: 6 } }],
  desc: 'Adds 10 shield and faster recharge.',
  build: b => {
    b.add('dark', solid(boxPlanes([-H, -H, -H], [H, -0.1, H]), { bevel: 0.08 }));
    b.add('metal', tube(0.42, 0.55, 0.3, 20).rotateX(-Math.PI / 2).translate(0, 0.02, 0));
    b.add('glow', new THREE.SphereGeometry(0.34, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.16, 0), glow('#4f9cff', 1.3));
    b.add('glow', new THREE.TorusGeometry(0.5, 0.035, 6, 28).rotateX(Math.PI / 2).translate(0, 0.2, 0), glow('#8fd0ff', 1.4));
  } });
reg({ id: 'core-generator', name: 'Fusion cell', category: 'power', size: [1, 1, 1], mass: 2, hp: 36, tier: 1, solid: true,
  cost: { copper: 2, titanium: 1, crystal: 1 }, stats: { power: 18 },
  desc: 'Compact reactor: +18 MW for shields and weapons.',
  build: b => {
    b.add('dark', solid(boxPlanes([-H, -H, -H], [H, H, H]), { bevel: 0.1 }));
    for (const s of [-1, 1]) b.add('metal', solid(boxPlanes([-H - 0.01, -0.5, s > 0 ? 0.32 : -0.62], [H + 0.01, 0.5, s > 0 ? 0.62 : -0.32]), { bevel: 0.04 }));
    for (const s of [-1, 1]) b.add('glow', new THREE.BoxGeometry(0.06, 0.56, 0.36).translate(s * (H + 0.02), 0, 0), glow('#ffd27a', 2.2));
    b.add('glow', new THREE.BoxGeometry(0.56, 0.06, 0.36).translate(0, H + 0.02, 0), glow('#ffd27a', 2.2));
    b.add('glow', new THREE.BoxGeometry(0.56, 0.06, 0.36).translate(0, -H - 0.02, 0), glow('#ffd27a', 2.2));
  } });
reg({ id: 'core-fin', name: 'Fin', category: 'wing', size: [1, 1, 1], mass: 0.4, hp: 12, tier: 1, paintable: true, mirror: 'y',
  cost: { iron: 1, copper: 1 }, stats: { turn: 12 },
  desc: 'Swept fin. Sharper turning. Rotate it upright for a tail.',
  build: b => {
    const t = 0.11;
    // root along -x full chord, outboard edge swept back to the rear half
    b.add('paint', solid([...boxPlanes([-H, -t, -H], [H, t, H]), cutThrough([1, 0, -2], [-H, 0, -H])], { bevel: 0.035 }));
    b.add('glow', new THREE.BoxGeometry(0.05, 0.05, 0.55).translate(H - 0.04, 0, H - 0.34), PAINT_GLOW);
  } });
reg({ id: 'core-light', name: 'Running light', category: 'cosmetic', size: [1, 1, 1], mass: 0.1, hp: 12, tier: 1, paintable: true,
  cost: { copper: 1, ice: 1 }, attach: faces(['-y']),
  mounts: [{ kind: 'light', pos: [0, -0.3, 0], dir: [0, 1, 0] }],
  desc: 'Glows in your paint’s accent colour.',
  build: b => {
    b.add('metal', tube(0.26, 0.32, 0.16, 14).rotateX(-Math.PI / 2).translate(0, -H + 0.08, 0));
    b.add('glow', new THREE.SphereGeometry(0.2, 14, 8).translate(0, -H + 0.26, 0), PAINT_GLOW);
  } });

export const CORE_IDS = ['core-cube', 'core-cube-2', 'core-slope', 'core-slope-2', 'core-slope-half', 'core-corner', 'core-corner-2', 'core-inner', 'core-inner-2',
  'core-round', 'core-round-2', 'core-half', 'core-plate', 'core-plate-2', 'core-beam', 'core-beam-2', 'core-armor', 'core-armor-slope',
  'core-cockpit', 'core-thruster', 'core-mining-laser', 'core-cargo', 'core-shield', 'core-generator', 'core-fin', 'core-light'];
export { half };
