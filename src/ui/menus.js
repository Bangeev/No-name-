// Menus: pause menu, audio settings, start-screen showcase, interface sounds.
//
//   const ui = initMenus({ sfx, getShip, onPause, onHelp, canFreeze, onQuit })
//     sfx          the Sfx instance (settings sliders, interface clicks)
//     getShip()    -> stats object (mass, maxSpeed, hull, cargo, blocks) for the start-screen showcase
//     onPause(on)  called when the pause menu opens or closes
//     onHelp()     opens the controls/settings card (main.js setHelp(true))
//     canFreeze()  true when pausing may stop the simulation (solo play); in a room the sector runs on
//     onQuit()     save and return to the title screen
//   ui.pause(on)   open/close the pause menu; ui.paused
//   ui.refreshShowcase()   re-read the ship stats on the start screen
import { hud } from './hud.js';

const $ = id => document.getElementById(id);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = matchMedia('(pointer: fine)');
const VOLS = [['master', 'Master'], ['music', 'Music'], ['sfx', 'Effects'], ['ui', 'Interface']];

export function initMenus({ sfx, getShip = () => null, onPause = () => {}, onHelp = () => {}, canFreeze = () => true, onQuit = () => location.reload() } = {}) {
  let paused = false, helpWasOpen = false;

  // ---------- audio settings, inside the controls card ----------
  const helpCard = document.querySelector('#help .card');
  if (helpCard && !$('sfSettings')) {
    const h2 = helpCard.querySelector('h2');
    if (h2 && h2.textContent.trim() === 'Controls') h2.textContent = 'Controls & settings';
    const sec = document.createElement('section');
    sec.id = 'sfSettings'; sec.className = 'sf-settings sf-sec';
    sec.innerHTML = '<h3>Sound</h3>' + VOLS.map(([k, label]) => `<label class="sf-vol"><span>${label}</span>
      <input class="sf-range" type="range" min="0" max="100" step="1" data-vol="${k}" aria-label="${label} volume"><output></output></label>`).join('');
    const keys = $('keys2');
    keys?.classList.add('sf-sec');
    const row = helpCard.querySelector(':scope > .row');
    helpCard.insertBefore(sec, row || null);
    const sync = v => sec.querySelectorAll('input').forEach(inp => {
      const n = Math.round(v[inp.dataset.vol] * 100);
      if (document.activeElement !== inp) inp.value = n;
      inp.style.setProperty('--v', n + '%');
      inp.nextElementSibling.textContent = n;
    });
    sync(sfx.volumes);
    sfx.onVolume(sync);
    sec.addEventListener('input', e => {
      const k = e.target.dataset.vol; if (!k) return;
      sfx.init();
      sfx.setVolume(k, e.target.value / 100);
    });
    sec.addEventListener('change', e => { if (e.target.dataset.vol === 'ui' || e.target.dataset.vol === 'sfx') sfx.ui('click'); });
  }

  // ---------- pause menu ----------
  document.body.insertAdjacentHTML('beforeend', `
    <div id="pause" class="sf-modal" hidden role="dialog" aria-modal="true" aria-labelledby="pauseTitle">
      <div class="sf-card">
        <h2 id="pauseTitle">Paused</h2>
        <p class="sf-sub" id="pauseSub"></p>
        <div class="sf-menu">
          <button class="primary" data-act="resume">Resume</button>
          <button data-act="help">Controls &amp; settings</button>
          <button class="ghost" data-act="quit">Save &amp; exit to title</button>
        </div>
      </div>
    </div>`);
  const pauseEl = $('pause');
  pauseEl.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) { if (e.target === pauseEl) pause(false); return; }
    if (b.dataset.act === 'resume') pause(false);
    else if (b.dataset.act === 'help') { pauseEl.hidden = true; helpWasOpen = true; onHelp(); }
    else if (b.dataset.act === 'quit') onQuit();
  });
  // when the controls card closes during a pause, come back to the pause menu
  const help = $('help');
  if (help) new MutationObserver(() => {
    if (help.hidden && paused && helpWasOpen) { helpWasOpen = false; pauseEl.hidden = false; focusFirst(); }
  }).observe(help, { attributes: true, attributeFilter: ['hidden'] });

  function focusFirst() { requestAnimationFrame(() => pauseEl.querySelector('button')?.focus({ preventScroll: true })); }
  function pause(on) {
    on = !!on;
    if (on === paused) return;
    paused = on;
    pauseEl.hidden = !on;
    document.body.classList.toggle('paused', on);
    $('pauseSub').textContent = canFreeze() ? 'The sector is on hold.' : 'Multiplayer: the sector keeps running around you.';
    if (on) { hud.lock(null); focusFirst(); }
    helpWasOpen = false;
    sfx.ui(on ? 'click' : 'confirm');
    onPause(on);
  }
  // a phone switching apps, or a desktop tab switch, pauses solo flight
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !paused && document.body.dataset.mode === 'flight' && canFreeze()) pause(true);
  });

  // ---------- interface sounds ----------
  document.addEventListener('click', e => {
    const b = e.target.closest?.('button');
    if (!b || b.disabled) return;
    sfx.init();
    sfx.ui('click');
  }, true);
  let lastHover = null;
  document.addEventListener('pointerover', e => {
    if (!finePointer.matches) return;
    const b = e.target.closest?.('button');
    if (b === lastHover) return;
    lastHover = b;
    if (b && !b.disabled) sfx.ui('hover');
  });

  // ---------- start screen ----------
  const start = $('start');
  const h1 = start?.querySelector('h1');
  if (h1 && !start.querySelector('.sf-kicker')) h1.insertAdjacentHTML('beforebegin', '<div class="sf-kicker">Open-sector space sandbox</div>');
  if (start && !start.querySelector('.sf-parallax')) {
    start.insertAdjacentHTML('afterbegin', '<div class="sf-parallax" aria-hidden="true"><i></i><i></i></div>');
    start.insertAdjacentHTML('beforeend', `<aside id="showcase" class="sf-glass" aria-label="Your ship"><span class="sf-label">Your ship</span><b>Current design</b><dl></dl></aside>`);
    const layers = [...start.querySelectorAll('.sf-parallax i')];
    let mx = 0, my = 0, sx = 0, sy = 0, raf = 0, t0 = performance.now();
    start.addEventListener('pointermove', e => { mx = e.clientX / innerWidth - 0.5; my = e.clientY / innerHeight - 0.5; });
    const tick = now => {
      if (start.hidden) { raf = 0; return; }
      raf = requestAnimationFrame(tick);
      if (reduced.matches) return;
      sx += (mx - sx) * 0.05; sy += (my - sy) * 0.05;
      const drift = ((now - t0) / 1000) * 3;
      layers.forEach((l, i) => {
        const k = (i + 1) * 14;
        l.style.transform = `translate3d(${(-sx * k - drift * (i + 1)) % 380}px,${(-sy * k) % 380}px,0)`;
      });
    };
    raf = requestAnimationFrame(tick);
    new MutationObserver(() => { if (!start.hidden && !raf) raf = requestAnimationFrame(tick); }).observe(start, { attributes: true, attributeFilter: ['hidden'] });
  }
  function refreshShowcase() {
    const dl = $('showcase')?.querySelector('dl');
    const s = getShip();
    if (!dl || !s) return;
    const cells = [['Mass', Math.round(s.mass) + ' t'], ['Speed', Math.round(s.maxSpeed) + ' m/s'], ['Hull', Math.round(s.hull)], ['Cargo', Math.round(s.cargo)]];
    dl.innerHTML = cells.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    const b = $('showcase').querySelector('b');
    b.textContent = s.blocks ? `${s.blocks} blocks` : 'Current design';
  }
  refreshShowcase();

  return { pause, get paused() { return paused; }, refreshShowcase };
}
