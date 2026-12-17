// Dev-only HUD harness. Nothing in the game imports this file, so it never ships.
// In the dev server:  const m = await import('/src/ui/demo.js'); m.start(); ... m.stop();
//                     await m.icons()   shows every material icon and some part renders
import * as THREE from 'three';
import { hud } from './hud.js';
import { materialIcon, partIcon } from './icons.js';
import { MATERIAL_IDS, MATERIALS, registerPart, getPart } from '../parts/api.js';

let raf = 0, origRadar = null;
export function start({ lockAt = 0.6, brown = false } = {}) {
  stop();
  // own the scanner while the demo runs: the game's feed is muted
  if (!origRadar) { origRadar = hud.radar; hud.radar = () => {}; }
  const g = window.__game;
  const cam = g.camera;
  const t0 = performance.now();
  const tpos = new THREE.Vector3();
  const contacts = [];
  const rnd = (a, b) => a + Math.random() * (b - a);
  const kinds = ['rock', 'rock', 'rock', 'raider', 'ship', 'wreck', 'pod'];
  for (let i = 0; i < 26; i++) contacts.push({ off: new THREE.Vector3(rnd(-2600, 2600), rnd(-500, 500), rnd(-2600, 2600)), kind: kinds[i % kinds.length], hostile: kinds[i % kinds.length] === 'raider' });
  for (const s of g.stations) contacts.push({ pos: s.position, kind: 'station' });
  contacts.forEach(c => { if (c.off) c.pos = new THREE.Vector3(); });
  const loop = () => {
    raf = requestAnimationFrame(loop);
    const t = (performance.now() - t0) / 1000;
    hud.weapons([
      { key: '1', name: 'Autocannons', ammo: 240 - Math.floor(t * 3) % 240, heat: 0.35 + 0.3 * Math.sin(t), ready: 1, active: true },
      { key: '2', name: 'Rail driver', heat: 0.1, ready: (t * 0.4) % 1, active: true },
      { key: '3', name: 'Missiles', ammo: 6, heat: 0, ready: 1, active: false },
      { key: '4', name: 'Nova lance', heat: 1, ready: 0.2, active: false },
    ]);
    hud.energy({ gen: brown ? 9 : 14, use: brown ? 13.5 : 9.4 + Math.sin(t) * 2, stored: brown ? 4 : 62, capacity: 100, alloc: { engines: 1, weapons: 1.5, shields: 0.5 } });
    // a target 120 m in front of the camera, a little right
    tpos.set(18, 6, -120).applyQuaternion(cam.quaternion).add(cam.position);
    hud.target({ name: 'Rustfang Marauder', kind: 'raider', hostile: true, hull: 0.62, shield: 0.35, distance: 412, pos: tpos, radius: 7 });
    hud.lock(lockAt == null ? null : lockAt === 'anim' ? (t * 0.5) % 1.3 : lockAt);
    for (const c of contacts) if (c.off) c.pos.copy(g.ship.pos).add(c.off);
    origRadar(contacts, g.ship.pos, g.ship.quat);
    hud.frame(1 / 60);
  };
  loop();
  hud.notice('Sold 12 Iron for 48 credits', 'gold');
  hud.notice('+3 Circuits salvaged from wreck', 'gold');
  hud.notice('Raider wing inbound!', 'warn');
  hud.notice('Docking clamps engaged');
  hud.notice('Docking clamps engaged');
  [[0, 0, -1], [1, 0, 0.2], [-0.3, -0.2, 1]].forEach(d => hud.damageFrom(new THREE.Vector3(...d)));
  return 'started';
}
export function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; if (origRadar) { hud.radar = origRadar; origRadar = null; } }
// freeze=true holds the arc at its brightest so a slow headless screenshot can catch it
export function hit(x, y, z, freeze = false) {
  hud.damageFrom(new THREE.Vector3(x, y, z));
  if (freeze) document.querySelectorAll('#hudDmg path').forEach(p => p.getAnimations().forEach(a => { a.pause(); a.currentTime = 200; }));
}

// Material sprites plus part renders of a few stand-in parts (real parts come from the parts module).
export async function icons() {
  if (!getPart('demo-wing')) {
    const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
    registerPart({ id: 'demo-wing', name: 'Swept wing', category: 'wing', size: [3, 1, 2], mass: 1, hp: 20, cost: {},
      build(b) {
        const s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(4.2, 1.6); s.lineTo(4.2, 2.3); s.lineTo(0, 2.9); s.closePath();
        const g = new THREE.ExtrudeGeometry(s, { depth: 0.18, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 1 });
        g.rotateX(Math.PI / 2); g.translate(-2, 0, -1.4);
        b.add('paint', g); b.add('trim', box(0.3, 0.12, 0.6).translate(2.1, 0, 0.3)); b.add('glow', box(0.15, 0.1, 0.15).translate(2.2, 0, 0.6), '#ff4060');
      } });
    registerPart({ id: 'demo-gun', name: 'Autocannon turret', category: 'weapon', size: [1, 1, 2], mass: 1, hp: 20, cost: {},
      build(b) {
        b.add('dark', new THREE.CylinderGeometry(0.6, 0.7, 0.4, 20));
        b.add('paint', new THREE.SphereGeometry(0.5, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.2, 0));
        for (const x of [-0.18, 0.18]) b.add('metal', new THREE.CylinderGeometry(0.07, 0.08, 1.8, 12).rotateX(Math.PI / 2).translate(x, 0.35, -1));
        b.add('glow', new THREE.CylinderGeometry(0.05, 0.05, 0.05, 8).rotateX(Math.PI / 2).translate(0, 0.55, -0.35), '#7fd8ff');
      } });
    registerPart({ id: 'demo-seat', name: 'Cockpit', category: 'cockpit', size: [2, 1, 2], mass: 1, hp: 20, cost: {},
      build(b) {
        b.add('paint', new THREE.CapsuleGeometry(0.8, 1.6, 6, 16).rotateX(Math.PI / 2).scale(1, 0.7, 1));
        b.add('glass', new THREE.SphereGeometry(0.62, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.8, 1.6).translate(0, 0.3, -0.5));
        b.add('trim', new THREE.TorusGeometry(0.62, 0.05, 6, 24).rotateX(Math.PI / 2).scale(1, 1, 1.6).translate(0, 0.3, -0.5));
      } });
  }
  let el = document.getElementById('iconDemo');
  if (!el) { el = document.createElement('div'); el.id = 'iconDemo'; document.body.appendChild(el); }
  el.style.cssText = 'position:fixed;inset:40px;z-index:99;background:rgba(6,9,20,.96);border:1px solid #334;border-radius:14px;padding:20px;display:flex;flex-wrap:wrap;gap:14px;align-content:flex-start;color:#eaf2ff;font:12px Inter';
  el.innerHTML = MATERIAL_IDS.map(id => `<figure style="margin:0;width:96px;text-align:center"><img src="${materialIcon(id)}" width="64" height="64"><figcaption>${MATERIALS[id].name}</figcaption><img src="${materialIcon(id)}" width="20" height="20"> <img src="${materialIcon(id)}" width="32" height="32"></figure>`).join('');
  const t = performance.now();
  const urls = await Promise.all(['demo-wing', 'demo-gun', 'demo-seat'].map(id => partIcon(id, { size: 128 })));
  const ms = Math.round(performance.now() - t);
  el.insertAdjacentHTML('beforeend', urls.map((u, i) => `<figure style="margin:0;text-align:center;background:radial-gradient(#1a2440,#0a0f1e);border-radius:10px;padding:6px"><img src="${u}" width="128" height="128"><figcaption>${['demo-wing', 'demo-gun', 'demo-seat'][i]}</figcaption></figure>`).join(''));
  const again = performance.now();
  await partIcon('demo-gun', { size: 128 });
  return { renderMs: ms, cachedMs: Math.round(performance.now() - again), lengths: urls.map(u => u.length) };
}
