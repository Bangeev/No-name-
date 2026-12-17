// Touch controls for phones and tablets. Feeds the same input structures the keyboard
// and mouse use (the `keys` Set, the `mouse` object), so main.js keeps a single control path.
// Layout: a floating thrust/strafe stick on the left, a floating steer stick on the right
// (the flight model is rate-based, so stick offset maps 1:1 onto turn rate, like the mouse
// cursor's offset from centre), hold buttons for laser/boost/rise/sink/roll on the edges.
import * as THREE from 'three';
import { quality } from './quality.js';
import './touch.css';

// Shared with main.js: `on` gates the touch path, `steer` (-1..1, y up) is the right stick,
// `axis` holds analog values for movement key codes (left stick).
export const touch = { on: false, steer: { x: 0, y: 0 }, axis: { KeyW: 0, KeyS: 0, KeyA: 0, KeyD: 0 }, update() {} };

const STICK_R = 56;          // px a stick travels to reach full deflection
const TAP_MS = 260, TAP_PX = 14;
const HTML = `
<div id="tz"></div>
<div class="stick" id="stL"><i></i></div>
<div class="stick" id="stR"><i></i></div>
<div class="tb round" id="tFire" data-hold="fire" data-steer><b>Fire</b></div>
<div class="tb round sm" id="tAlt" data-hold="fire2" data-steer><b>Mine</b></div>
<div class="tb round sm" id="tBoost" data-hold="ShiftLeft"><b>Boost</b></div>
<div class="tb sq" id="tRollL" data-hold="KeyQ" aria-label="Roll left"><svg viewBox="0 0 24 24"><path d="M8 5 3 9l5 4M3.5 9H14a6 6 0 0 1 0 12h-3"/></svg></div>
<div class="tb sq" id="tRollR" data-hold="KeyE" aria-label="Roll right"><svg viewBox="0 0 24 24"><path d="m16 5 5 4-5 4M20.5 9H10a6 6 0 0 0 0 12h3"/></svg></div>
<div class="tb sq" id="tUp" data-hold="Space" aria-label="Rise"><svg viewBox="0 0 24 24"><path d="m5 15 7-7 7 7"/></svg></div>
<div class="tb sq" id="tDown" data-hold="KeyC" aria-label="Sink"><svg viewBox="0 0 24 24"><path d="m5 9 7 7 7-7"/></svg></div>
<div id="tSys">
  <div class="tb pill" id="tBuild" data-tap="KeyB">Build</div>
  <div class="tb pill" id="tCam" data-tap="KeyV">Cam</div>
  <div class="tb pill" id="tPwr" data-tap="End" aria-label="Power preset">Power</div>
  <div class="tb pill" id="tFace" data-tap="PageDown" aria-label="Shield facing">Shield</div>
  <div class="tb pill" id="tMenu" data-tap="KeyH" aria-label="Menu"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></div>
</div>
<div class="tb pill wide" id="tDock" data-tap="KeyF" hidden></div>
<div id="tBuildBar" hidden>
  <div id="tBlock"></div>
  <div class="tb pill" id="tRemove">Remove</div>
  <div class="tb sq" id="tNear" aria-label="Closer"><b>−</b></div>
  <div id="tDist"></div>
  <div class="tb sq" id="tFar" aria-label="Further"><b>+</b></div>
</div>`;
const TOUCH_KEYS = [
  ['Left stick', 'Thrust and strafe'], ['Right side', 'Drag to steer'], ['Fire', 'Hold for the laser, drag it to aim; it locks gently onto targets near the reticle'],
  ['Boost', 'Afterburner'], ['▲ ▼', 'Rise / sink'], ['⟲ ⟳', 'Roll'], ['Dock', 'Appears near a station'],
  ['Build', 'Tap to place at the reticle, Remove to delete, − / + distance, tap a block to pick it'],
  ['Cam', 'Chase or cockpit camera'], ['☰', 'This menu'],
];

export function initTouch(api) {
  const { keys, mouse, camera, ship, pirates, sfx } = api;
  const $ = id => document.getElementById(id);
  let ui = null, fire = false, fire2 = false, removeMode = false, desktopKeys = null;
  const sticks = {};
  const _v = new THREE.Vector3(), aim = new THREE.Vector2(), aimGoal = new THREE.Vector2();
  let aimTarget = null;

  // Stop zooming, scrolling, pull-to-refresh and long-press menus while touch is in use.
  for (const ev of ['gesturestart', 'gesturechange', 'dblclick']) document.addEventListener(ev, e => { if (touch.on && e.cancelable) e.preventDefault(); }, { passive: false });
  document.addEventListener('touchmove', e => { if (touch.on && e.cancelable && !e.target.closest('.card')) e.preventDefault(); }, { passive: false });
  document.addEventListener('contextmenu', e => { if (touch.on && e.cancelable) e.preventDefault(); });
  // main.js drops keys and the laser on blur; drop the held touch state with them.
  addEventListener('blur', () => release());
  // Turn touch on with the first touch, off again if a real mouse starts moving (hybrid laptops).
  addEventListener('touchstart', () => { sfx.init(); if (!touch.on) enable(true); }, { capture: true, passive: true });
  addEventListener('touchend', () => sfx.init(), { capture: true, passive: true });
  addEventListener('pointermove', e => { if (touch.on && e.pointerType === 'mouse' && (e.movementX || e.movementY)) enable(false); }, true);

  // Pause cleanly when the tab or app goes to the background.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { keys.clear(); mouse.lmb = mouse.rmb = false; release(); sfx.laser?.(false); sfx.ctx?.suspend?.(); if (api.mode() !== 'menu') api.save(); }
    else if (api.mode() !== 'menu') sfx.init();
  });

  // Fullscreen (and landscape lock where allowed) must start inside the Launch click.
  $('launch').addEventListener('click', () => {
    if (!touch.on) return;
    const el = document.documentElement, rq = el.requestFullscreen || el.webkitRequestFullscreen;
    const lock = () => screen.orientation?.lock?.('landscape')?.catch?.(() => {});
    try { const p = rq?.call(el, { navigationUI: 'hide' }); if (p?.then) p.then(lock, () => {}); } catch {}
  });

  function build() {
    ui = document.createElement('div');
    ui.id = 'touchui'; ui.innerHTML = HTML;
    $('c').after(ui);
    const rot = document.createElement('div');
    rot.id = 'rotate'; rot.innerHTML = '<div><svg viewBox="0 0 48 48"><rect x="15" y="6" width="18" height="32" rx="3"/><path d="M38 30a14 14 0 0 1-10 12m0 0 4 1m-4-1 1-4"/></svg><b>Rotate your device</b><span>Starforge flies in landscape</span></div>';
    document.body.append(rot);
    for (const id of ['stL', 'stR']) sticks[id] = { el: $(id), knob: $(id).firstChild, id: null, ox: 0, oy: 0, x: 0, y: 0, t0: 0, moved: 0 };
    // Cancelling touchstart stops the browser's compatibility click, which would otherwise land on
    // whatever appears under the finger (e.g. the Dock tap hitting the station's Undock button).
    for (const el of [ui, $('hotbar')]) el.addEventListener('touchstart', e => { if (touch.on && e.cancelable) e.preventDefault(); }, { passive: false });
    const zone = $('tz');
    zone.addEventListener('pointerdown', e => {
      e.preventDefault();
      const s = sticks[e.clientX < innerWidth * 0.42 ? 'stL' : 'stR'];
      if (s.id !== null) return;
      startStick(s, e, true);
      zone.setPointerCapture?.(e.pointerId);
    });
    zone.addEventListener('pointermove', e => { for (const s of Object.values(sticks)) if (s.id === e.pointerId) moveStick(s, e); });
    const up = e => {
      for (const s of Object.values(sticks)) if (s.id === e.pointerId) {
        const tap = e.type === 'pointerup' && e.timeStamp - s.t0 < TAP_MS && s.moved < TAP_PX;
        endStick(s);
        if (tap && api.mode() === 'build') removeMode ? api.removeBlock() : api.placeBlock();
      }
    };
    zone.addEventListener('pointerup', up); zone.addEventListener('pointercancel', up);

    // Buttons: hold buttons press keys while held, tap buttons send a one-shot key like a keyboard would.
    ui.querySelectorAll('.tb').forEach(b => {
      b.addEventListener('pointerdown', e => {
        e.preventDefault(); e.stopPropagation();
        b.setPointerCapture?.(e.pointerId);
        b.classList.add('on'); sfx.init();
        const h = b.dataset.hold, t = b.dataset.tap;
        if (h === 'fire') fire = true; else if (h === 'fire2') fire2 = true; else if (h) keys.add(h);
        if (t) tapKey(t);
        // Fire doubles as a steer stick, so one thumb can aim and shoot while the other thrusts.
        if (b.dataset.steer !== undefined && sticks.stR.id === null) startStick(sticks.stR, e, false);
      });
      if (b.dataset.steer !== undefined) b.addEventListener('pointermove', e => { if (sticks.stR.id === e.pointerId) moveStick(sticks.stR, e); });
      const off = e => {
        if (sticks.stR.id === e.pointerId) endStick(sticks.stR);
        b.classList.remove('on');
        const h = b.dataset.hold;
        if (h === 'fire') fire = false; else if (h === 'fire2') fire2 = false; else if (h) keys.delete(h);
      };
      b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('lostpointercapture', off);
    });
    $('tRemove').addEventListener('pointerdown', () => { removeMode = !removeMode; syncBuild(); });
    $('tNear').addEventListener('pointerdown', () => wheel(-1));
    $('tFar').addEventListener('pointerdown', () => wheel(1));
    // The existing hotbar becomes tappable.
    $('hotbar').addEventListener('pointerdown', e => {
      const sl = e.target.closest('.slot'); if (!sl || !touch.on) return;
      e.preventDefault(); tapKey('Digit' + (+sl.id.slice(5) + 1));
    });
    // Station screen: the F hint means nothing on touch.
    $('undock').dataset.label = $('undock').textContent;
    // Sound toggle in the menu (M on the keyboard).
    const mute = document.createElement('button');
    mute.className = 'ghost touch-only'; mute.id = 'tMute';
    mute.onclick = () => { tapKey('KeyM'); mute.textContent = sfx.muted ? 'Sound on' : 'Sound off'; };
    mute.textContent = 'Sound off';
    $('closeHelp').parentElement.append(mute);
  }

  function startStick(s, e, show) {
    s.id = e.pointerId; s.t0 = e.timeStamp; s.moved = 0; // input time, not handler time: taps still register on a janky frame
    // Floating stick: centred where the thumb lands, kept fully on screen.
    s.ox = THREE.MathUtils.clamp(e.clientX, STICK_R + 8, innerWidth - STICK_R - 8);
    s.oy = THREE.MathUtils.clamp(e.clientY, STICK_R + 8, innerHeight - STICK_R - 8);
    s.sx = e.clientX; s.sy = e.clientY;
    s.el.classList.toggle('on', show); s.el.classList.toggle('fire', !show);
    s.el.style.left = s.ox + 'px'; s.el.style.top = s.oy + 'px';
    moveStick(s, e);
  }
  function moveStick(s, e) {
    s.moved = Math.max(s.moved, Math.hypot(e.clientX - s.sx, e.clientY - s.sy));
    let dx = (e.clientX - s.ox) / STICK_R, dy = (e.clientY - s.oy) / STICK_R;
    const m = Math.hypot(dx, dy);
    if (m > 1) { dx /= m; dy /= m; }
    s.x = dx; s.y = dy;
    s.knob.style.transform = `translate(${dx * STICK_R}px,${dy * STICK_R}px)`;
  }
  function endStick(s) {
    s.id = null; s.x = s.y = 0;
    s.el.classList.remove('on', 'fire'); s.el.style.left = s.el.style.top = '';
    s.knob.style.transform = '';
  }
  function release() {
    fire = fire2 = false;
    Object.values(sticks).forEach(endStick);
    ui?.querySelectorAll('.tb.on').forEach(b => { b.classList.remove('on'); if (b.dataset.hold && !b.dataset.hold.startsWith('fire')) keys.delete(b.dataset.hold); });
    touch.steer.x = touch.steer.y = 0;
    for (const k in touch.axis) touch.axis[k] = 0;
  }
  function tapKey(code) {
    dispatchEvent(new KeyboardEvent('keydown', { code, key: code }));
    dispatchEvent(new KeyboardEvent('keyup', { code, key: code }));
  }
  function wheel(dir) { $('c').dispatchEvent(new WheelEvent('wheel', { deltaY: dir, cancelable: true })); }
  function syncBuild() {
    $('tRemove').classList.toggle('sel', removeMode);
    document.body.classList.toggle('rm', removeMode && api.mode() === 'build');
  }

  function enable(v) {
    if (v === touch.on) return;
    touch.on = v;
    if (v && !ui) build();
    document.body.classList.toggle('touch', v);
    if (!v) { release(); mouse.lmb = mouse.rmb = false; }
    // Swap the controls list and start-screen hint between touch and keyboard versions.
    desktopKeys ??= [$('keys1').innerHTML, document.querySelector('#start .small').textContent];
    const list = v ? TOUCH_KEYS.map(([k, d]) => `<kbd>${k}</kbd><span>${d}</span>`).join('') : desktopKeys[0];
    $('keys1').innerHTML = $('keys2').innerHTML = list;
    document.querySelector('#start .small').textContent = v ? 'Touch controls ready. Play in landscape. Progress saves in this browser.' : desktopKeys[1];
    $('undock').textContent = v ? 'Undock' : $('undock').dataset.label || $('undock').textContent;
  }

  // Analog response: small dead zone, then a soft curve for fine control near centre.
  const curve = (v, dz = 0.12) => { const a = Math.abs(v); return a < dz ? 0 : Math.sign(v) * Math.pow((a - dz) / (1 - dz), 1.4); };

  // Gentle aim assist: if a rock or raider sits just off the reticle, bend the aim point
  // the smallest amount that puts it on target. Steering is never touched.
  function findTarget(W, H) {
    const range = api.laserRange(), field = api.field();
    const k = (H / 2) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const cone = 0.11 * Math.min(W, H);
    let best = null, bs = Infinity;
    const consider = (pos, r, bias, ref) => {
      const d = pos.distanceTo(ship.pos);
      if (d > range + r) return;
      _v.copy(pos).project(camera);
      if (_v.z > 1 || _v.z < -1) return;
      const x = _v.x * W / 2, y = _v.y * H / 2;
      const pr = r * k / Math.max(1, pos.distanceTo(camera.position));
      const score = Math.hypot(x, y) - pr - bias - (ref === aimTarget ? 18 : 0);
      if (score < cone && score < bs) { bs = score; best = { ref, x, y, pr }; }
    };
    for (const p of pirates.list) consider(p.pos, 10, 20, p);
    if (field) for (const ch of field.chunks.values()) {
      if (ch.center.distanceTo(ship.pos) > range + 960) continue;
      for (const it of ch.items) if (!it.dead) consider(it.pos, it.r * (0.35 + 0.65 * it.hp / it.maxHp) * 0.7, 0, it);
    }
    return best;
  }

  touch.update = dt => {
    const mode = api.mode();
    document.body.classList.toggle('building', mode === 'build');
    const L = sticks.stL, R = sticks.stR;
    touch.axis.KeyW = Math.max(0, curve(-L.y)); touch.axis.KeyS = Math.max(0, curve(L.y));
    touch.axis.KeyD = Math.max(0, curve(L.x)); touch.axis.KeyA = Math.max(0, curve(-L.x));
    touch.steer.x = curve(R.x); touch.steer.y = curve(-R.y);
    const W = innerWidth, H = innerHeight;
    // Aim from the reticle (there is no cursor on touch).
    if (mode === 'flight') {
      const t = findTarget(W, H);
      // While the laser is held, stay on the current target if it is still near the reticle.
      if (t && (!(fire || fire2) || !aimTarget || t.ref === aimTarget || aimTarget.dead || aimTarget.hp <= 0)) aimTarget = t.ref;
      if (t && t.ref === aimTarget) {
        const d = Math.hypot(t.x, t.y), keep = Math.min(d, t.pr * 0.55);
        aimGoal.set(t.x, t.y).multiplyScalar(d > 0 ? 1 - keep / d : 0);
      } else { aimGoal.set(0, 0); if (!t) aimTarget = null; }
    } else { aimGoal.set(0, 0); aimTarget = null; }
    aim.lerp(aimGoal, 1 - Math.exp(-10 * dt));
    mouse.inside = false;
    mouse.nx = aim.x / (W / 2); mouse.ny = aim.y / (H / 2);
    mouse.x = W / 2 + aim.x; mouse.y = H / 2 - aim.y;
    mouse.lmb = fire && mode === 'flight';
    mouse.rmb = fire2 && mode === 'flight'; // [combat] right trigger group (mining beam by default)
    $('cursor').classList.toggle('lock', !!aimTarget);
    // Contextual buttons mirror the keyboard prompt logic.
    const { st, d } = api.nearestStation();
    const dock = $('tDock'), canDock = mode === 'flight' && d < st.dockR;
    dock.hidden = !canDock;
    if (canDock && dock.textContent !== 'Dock · ' + st.name) dock.textContent = 'Dock · ' + st.name;
    $('tBuild').textContent = mode === 'build' ? 'Fly' : 'Build';
    $('tBuildBar').hidden = mode !== 'build';
    if (mode === 'build') {
      const s = api.placeDist() + ' m'; if ($('tDist').textContent !== s) $('tDist').textContent = s;
      // The compact hotbar drops cost lines; show the selected block's cost here instead.
      const sel = document.querySelector('#hotbar .slot.sel'), b = sel ? `${sel.querySelector('b').textContent} · ${sel.lastChild.textContent}` : '';
      if ($('tBlock').textContent !== b) $('tBlock').textContent = b;
      $('tBlock').classList.toggle('no', !!sel?.classList.contains('no'));
    }
    syncBuild();
  };

  if (quality.isTouch) enable(true);
}
