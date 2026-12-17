// Power distribution panel (pips, presets, shield facing) with keyboard and touch controls.
// Keys: [ / Insert  engines pip    ] / Home  weapons pip    \ / PageUp  shields pip
//       ' / End      cycle preset (balanced, attack, defence, speed)
//       ; / PageDown cycle shield facing (all round, front, rear)
// Every control is also a button in the panel, so touch screens can use it.
import { power, CHANNELS, PIP_MAX, PRESETS } from './power.js';
import { shields, FACINGS } from './shields.js';
import './power-ui.css';

const LABEL = { engines: 'ENG', weapons: 'WPN', shields: 'SHD' };
const PRESET_NAME = { balanced: 'Balanced', attack: 'Attack', defence: 'Defence', speed: 'Speed' };
const FACING_NAME = { omni: 'All round', front: 'Front', rear: 'Rear' };
const KEYMAP = {
  BracketLeft: 'engines', Insert: 'engines', BracketRight: 'weapons', Home: 'weapons', Backslash: 'shields', PageUp: 'shields',
};
export const POWER_KEYS = [
  ['[ ] \\', 'Power pip to engines / weapons / shields (also Insert, Home, Page Up)'],
  ["'", 'Power preset: balanced, attack, defence, speed (also End)'],
  [';', 'Shield facing: all round, front, rear (also Page Down)'],
];

/**
 * @param {{ parent: HTMLElement, runtime: () => Object, active: () => boolean, sfx?: Object }} o
 */
export function createPowerUI(o) {
  const el = document.createElement('div');
  el.id = 'power';
  el.innerHTML = `
    <div class="pw-cols">${CHANNELS.map(c => `<button type="button" class="pw-col" data-ch="${c}" aria-label="Add power to ${c}">
      <span class="pw-pips">${Array.from({ length: PIP_MAX }, () => '<i></i>').join('')}</span><b>${LABEL[c]}</b></button>`).join('')}</div>
    <div class="pw-cap"><i></i></div>
    <div class="pw-row"><button type="button" class="pw-preset" aria-label="Power preset"></button><button type="button" class="pw-face" aria-label="Shield facing"></button></div>`;
  o.parent.appendChild(el);
  const cols = Object.fromEntries([...el.querySelectorAll('.pw-col')].map(b => [b.dataset.ch, b]));
  const capBar = el.querySelector('.pw-cap i'), presetBtn = el.querySelector('.pw-preset'), faceBtn = el.querySelector('.pw-face');
  const click = () => o.sfx?.blip?.(560, 0.05, 'square', 0.05);

  const addPip = ch => { if (power.pip(ch)) click(); };
  const cyclePreset = () => { power.cyclePreset(); click(); };
  const cycleFacing = () => { const rt = o.runtime(); if (rt) { shields.cycleFacing(rt); click(); } };
  for (const c of CHANNELS) cols[c].addEventListener('click', e => { e.currentTarget.blur(); addPip(c); });
  presetBtn.addEventListener('click', e => { e.currentTarget.blur(); cyclePreset(); });
  faceBtn.addEventListener('click', e => { e.currentTarget.blur(); cycleFacing(); });
  // keep taps on the panel from steering or firing
  el.addEventListener('pointerdown', e => e.stopPropagation());

  addEventListener('keydown', e => {
    if (e.repeat || !o.active() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const ch = KEYMAP[e.code];
    if (ch) { e.preventDefault(); addPip(ch); }
    else if (e.code === 'Quote' || e.code === 'End') { e.preventDefault(); cyclePreset(); }
    else if (e.code === 'Semicolon' || e.code === 'PageDown') { e.preventDefault(); cycleFacing(); }
  });

  let last = '';
  return {
    el,
    update() {
      const s = power.state(), rt = o.runtime(), sh = rt ? shields.state(rt) : null;
      const facing = sh?.facing || 'omni';
      const cap = s.capacity > 0 ? Math.round((s.stored / s.capacity) * 50) : 0;
      const key = CHANNELS.map(c => s.pips[c] + (s.brownout[c] ? 'b' : '')).join() + s.preset + facing + cap + s.overload;
      if (key === last) return;
      last = key;
      { // phones show preset and facing as touch pills in place of this panel
        const tp = document.getElementById('tPwr'), tf = document.getElementById('tFace');
        if (tp) tp.textContent = s.preset ? s.preset[0].toUpperCase() + s.preset.slice(1) : 'Custom';
        if (tf) tf.textContent = facing === 'omni' ? 'Shield ◯' : facing === 'front' ? 'Shield ▲' : 'Shield ▼';
      }
      for (const c of CHANNELS) {
        const pips = cols[c].querySelectorAll('i');
        pips.forEach((p, i) => p.classList.toggle('on', i < s.pips[c]));
        cols[c].classList.toggle('brown', !!s.brownout[c]);
      }
      capBar.style.width = cap * 2 + '%';
      el.classList.toggle('overload', s.overload);
      presetBtn.textContent = s.preset ? PRESET_NAME[s.preset] : 'Custom';
      faceBtn.textContent = 'Shield: ' + FACING_NAME[facing];
      faceBtn.classList.toggle('dir', facing !== 'omni');
    },
  };
}
export { PRESETS, FACINGS };
