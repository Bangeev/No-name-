// Combat balance check: time-to-kill per weapon against each raider, and fight simulations.
// Run with: node scripts/balance.mjs   (exits non-zero if a balance requirement fails)
//
// The model is deliberately simple and deterministic. Weapons fire per shot with their real heat,
// energy-free (power is not the bottleneck here), damage goes through DAMAGE multipliers, shields
// and per-hit armor exactly like the game (combat/defs.js applyDamage). Hit chance and "duty"
// (the share of time a weapon is pointed at its target) are assumptions per role, listed below.
import { WEAPONS, DAMAGE, weaponDps, applyDamage } from '../src/combat/defs.js';
import { ROLES } from '../src/combat/enemy-designs.js';

// Player hit chance per raider role (how often a shot that is fired connects).
const HIT = {
  bolt: { interceptor: 0.35, gunship: 0.7, bomber: 0.6, missileboat: 0.55, carrier: 0.95 },
  hitscan: { interceptor: 0.45, gunship: 0.85, bomber: 0.75, missileboat: 0.7, carrier: 1 },
  missile: { interceptor: 0.75, gunship: 0.9, bomber: 0.9, missileboat: 0.85, carrier: 1 },
  flak: { interceptor: 0.6, gunship: 0.8, bomber: 0.8, missileboat: 0.8, carrier: 1 },
  beam: { interceptor: 0.35, gunship: 0.8, bomber: 0.65, missileboat: 0.6, carrier: 1 },
  nova: { interceptor: 0.9, gunship: 1, bomber: 1, missileboat: 1, carrier: 1 },
};
// Share of the fight the player's fixed guns are on target (turrets would be higher).
const DUTY = { interceptor: 0.55, gunship: 0.8, bomber: 0.7, missileboat: 0.6, carrier: 0.9 };
const duty = (w, role) => (w.kind === 'missile' || w.kind === 'nova') ? 1 : DUTY[role]; // guided ordnance does its own aiming
// Raider weapons against the player: duty x hit chance (bolts must be aligned; turrets track;
// missiles can be dodged).
const ENEMY_EFF = { bolt: 0.4 * 0.5, turret: 0.9 * 0.3, missile: 0.6, flak: 0.9 * 0.3 };

const STARTER = { hull: 100, shield: 40, shieldRegen: 10, armor: 0, weapons: [{ id: 'mining', dps: 22 }, { id: 'pulse' }] };

// Seconds for one weapon to destroy one raider at a given hit chance (Infinity if impossible).
function ttk(wid, role, hit = 1) {
  const w = WEAPONS[wid], S = ROLES[role].stats;
  let shield = S.shieldMax, hull = S.hullMax, t = 0, heat = 0, ammo = w.ammo ?? Infinity, acc = 0;
  const dt = 0.01;
  if (w.kind === 'beam') {
    for (; t < 600 && hull > 0; t += dt) {
      const r = applyDamage(w.dps * w.shipMul * hit * dt, w.type, shield, S.armor * 0); // beams are continuous: armor applies per second below
      shield -= r.shield; hull -= r.hull;
    }
    return t >= 600 ? Infinity : t;
  }
  const cycle = (w.charge || 0) + 1 / w.rate;
  let next = w.charge || 0, over = false;
  for (; t < 600 && hull > 0; t += dt) {
    heat = Math.max(0, heat - (w.cool || 0) * dt);
    if (over && heat < 0.35) over = false;
    if (t >= next && !over) {
      if (ammo <= 0) return Infinity;
      ammo--;
      next = t + cycle;
      heat += w.heat || 0;
      if (heat >= 1) over = true;
      acc += hit;
      while (acc >= 1) { // a whole hit lands
        acc -= 1;
        const r = applyDamage(w.damage, w.type, shield, S.armor);
        shield -= r.shield; hull -= r.hull;
      }
    }
  }
  return t >= 600 ? Infinity : t;
}

// A fight between the starter ship and a list of raiders. Returns { win, time, hullLeft, killed }.
function fight(player, roles) {
  const foes = roles.map(r => ({ role: r, S: ROLES[r].stats, shield: ROLES[r].stats.shieldMax, hull: ROLES[r].stats.hullMax, lastHit: -99 }));
  let shield = player.shield, hull = player.hull, lastHit = -99, t = 0;
  const dt = 0.05;
  const heat = {}, cd = {};
  for (; t < 300; t += dt) {
    const alive = foes.filter(f => f.hull > 0);
    if (!alive.length) return { win: true, time: t, hullLeft: hull, killed: foes.length };
    if (hull <= 0) return { win: false, time: t, hullLeft: 0, killed: foes.length - alive.length };
    // the player focuses the raider that is quickest to kill
    alive.sort((a, b) => (a.hull + a.shield) - (b.hull + b.shield));
    const f = alive[0];
    for (const pw of player.weapons) {
      const w = WEAPONS[pw.id];
      const k = HIT[w.kind][f.role] * duty(w, f.role);
      if (w.kind === 'beam') {
        // the beam only reaches 360 m: assume it is in reach half the time
        const r = applyDamage(pw.dps * w.shipMul * k * 0.5 * dt, w.type, f.shield, 0);
        f.shield -= r.shield; f.hull -= r.hull; f.lastHit = t;
        continue;
      }
      heat[pw.id] = Math.max(0, (heat[pw.id] || 0) - w.cool * dt);
      cd[pw.id] = (cd[pw.id] || 0) - dt;
      if (cd[pw.id] > 0 || heat[pw.id + 'o']) { if (heat[pw.id] < 0.35) heat[pw.id + 'o'] = false; continue; }
      cd[pw.id] = 1 / w.rate;
      heat[pw.id] += w.heat; if (heat[pw.id] >= 1) heat[pw.id + 'o'] = true;
      const r = applyDamage(w.damage * k, w.type, f.shield, f.S.armor * k);
      f.shield -= r.shield; f.hull -= r.hull; f.lastHit = t;
    }
    // raider shields recharge after 4 s untouched
    for (const o of alive) if (t - o.lastHit > 4) o.shield = Math.min(o.S.shieldMax, o.shield + o.S.shieldRegen * dt);
    // raiders shoot back
    let incoming = 0;
    for (const o of alive) for (const ew of ROLES[o.role].weapons) {
      const w = WEAPONS[ew.weapon];
      const eff = w.kind === 'missile' ? ENEMY_EFF.missile : ew.turret ? ENEMY_EFF.turret : ENEMY_EFF.bolt;
      incoming += ew.damage * ew.rate * eff * dt;
    }
    if (incoming > 0) {
      lastHit = t;
      const a = Math.min(shield, incoming); shield -= a; hull -= incoming - a;
    } else if (t - lastHit > 3.5) shield = Math.min(player.shield, shield + player.shieldRegen * dt);
  }
  return { win: false, time: t, hullLeft: hull, killed: 0 };
}

// ---------- report ----------
const roles = Object.keys(ROLES);
const pad = (s, n) => String(s).padEnd(n);
const fmt = v => v === Infinity ? '  —  ' : v.toFixed(1).padStart(5);
console.log('\nWeapon stats');
console.log(pad('weapon', 14), pad('kind', 8), pad('type', 9), 'dmg/hit  rate/s  dps(sust)  energy/shot  heat/shot  range');
for (const [id, w] of Object.entries(WEAPONS)) {
  console.log(pad(id, 14), pad(w.kind, 8), pad(w.type, 9), String(w.damage ?? w.dps + '/s').padStart(7), String(w.rate ?? '-').toString().slice(0, 5).padStart(7),
    weaponDps(w).toFixed(1).padStart(10), String(w.energy).padStart(12), String(w.heat ?? 0).padStart(10), String(w.range).padStart(6));
}
console.log('\nRaider stats');
for (const r of roles) {
  const R = ROLES[r], S = R.stats;
  const dps = R.weapons.reduce((a, w) => a + w.damage * w.rate, 0);
  console.log(pad(r, 12), `hull ${S.hullMax}, shield ${S.shieldMax} (+${S.shieldRegen}/s), armor ${S.armor}, speed ${S.speed}, raw dps ${dps.toFixed(1)}`);
}
console.log('\nTime to kill, seconds: one weapon, every shot hits / at the expected hit chance');
console.log(pad('weapon', 14), roles.map(r => pad(r, 15)).join(''));
for (const id of Object.keys(WEAPONS)) {
  const w = WEAPONS[id];
  console.log(pad(id, 14), roles.map(r => pad(`${fmt(ttk(id, r))} /${fmt(ttk(id, r, HIT[w.kind][r] * duty(w, r)))}`, 15)).join(''));
}
console.log('\nFights: starter ship (mining beam + 1 pulse laser, hull 100, shield 40)');
const cases = [
  ['single interceptor', ['interceptor'], true],
  ['two interceptors', ['interceptor', 'interceptor'], null],
  ['missile boat', ['missileboat'], null],
  ['single gunship', ['gunship'], null],
  ['gunship wing (gunship + interceptor)', ['gunship', 'interceptor'], false],
  ['gunship wing (2 gunships + interceptor)', ['gunship', 'gunship', 'interceptor'], false],
  ['bomber wing', ['bomber', 'bomber', 'interceptor'], null],
];
let ok = true;
for (const [name, list, want] of cases) {
  const r = fight(STARTER, list);
  const verdict = r.win ? `wins in ${r.time.toFixed(1)} s with ${Math.round(r.hullLeft)} hull left` : `loses after ${r.time.toFixed(1)} s (${r.killed}/${list.length} raiders killed)`;
  const check = want === null ? '' : (r.win === want ? '  OK' : '  FAIL');
  if (want !== null && r.win !== want) ok = false;
  console.log(pad(name, 42), verdict + check);
}
console.log('\nUpgraded ship (2 autocannons + missile pod + pulse turret, hull 220, shield 90):');
const MID = { hull: 220, shield: 90, shieldRegen: 14, armor: 2, weapons: [{ id: 'autocannon' }, { id: 'autocannon' }, { id: 'missile' }, { id: 'pulse' }] };
for (const [name, list] of [['gunship wing (2 gunships + interceptor)', ['gunship', 'gunship', 'interceptor']], ['bomber wing', ['bomber', 'bomber', 'interceptor']], ['carrier group', ['carrier', 'interceptor', 'interceptor']]]) {
  const r = fight(MID, list);
  console.log(pad(name, 42), r.win ? `wins in ${r.time.toFixed(1)} s with ${Math.round(r.hullLeft)} hull left` : `loses after ${r.time.toFixed(1)} s (${r.killed}/${list.length} raiders killed)`);
}
console.log(ok ? '\nBalance requirements met.' : '\nBalance requirements FAILED.');
process.exit(ok ? 0 : 1);
