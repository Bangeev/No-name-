// Cargo list in the HUD: grouped (ores / gas and exotic / components), materials you carry first,
// compact and scrollable. The DOM is rebuilt only when the set of carried materials changes; counts
// are written in place.
import { MATERIALS, MATERIAL_IDS } from '../parts/api.js';

export const GROUPS = [
  { id: 'ore', name: 'Ores', kinds: ['ore'] },
  { id: 'gas', name: 'Gas & exotic', kinds: ['gas', 'exotic'] },
  { id: 'comp', name: 'Components', kinds: ['component'] },
];
export const groupOf = k => GROUPS.find(g => g.kinds.includes(MATERIALS[k]?.kind)) || GROUPS[0];
export const swatch = k => `<i class="sw" style="background:${MATERIALS[k].color}"></i>`;

export function createCargoHud(ul) {
  let shape = null, showAll = false;
  const rows = new Map();
  ul.classList.add('cargo-list');
  ul.addEventListener('click', e => {
    if (e.target.closest('.cg-more')) { showAll = !showAll; shape = null; refresh(last); }
  });
  let last = null;
  function refresh(cargo, flash) {
    if (!cargo) return;
    last = cargo;
    const have = MATERIAL_IDS.filter(k => (cargo[k] | 0) > 0);
    const key = (showAll ? 'A' : '') + have.join(',');
    if (key !== shape) {
      shape = key; rows.clear();
      let html = '';
      for (const g of GROUPS) {
        const ids = MATERIAL_IDS.filter(k => groupOf(k) === g);
        const show = showAll ? [...ids.filter(k => have.includes(k)), ...ids.filter(k => !have.includes(k))] : ids.filter(k => have.includes(k));
        if (!show.length) continue;
        html += `<li class="cg-head">${g.name}</li>` + show.map(k =>
          `<li data-k="${k}" class="${have.includes(k) ? '' : 'zero'}">${swatch(k)}<span>${MATERIALS[k].name}</span><b></b></li>`).join('');
      }
      if (!have.length && !showAll) html += '<li class="cg-empty">Hold empty</li>';
      html += `<li class="cg-more" role="button" tabindex="0">${showAll ? 'Hide empty' : 'All materials'}</li>`;
      ul.innerHTML = html;
      for (const li of ul.querySelectorAll('li[data-k]')) rows.set(li.dataset.k, li);
    }
    for (const [k, li] of rows) {
      const b = li.lastChild, v = String(cargo[k] | 0);
      if (b.textContent !== v) b.textContent = v;
    }
    const li = flash && rows.get(flash);
    if (li) { li.classList.add('flash'); clearTimeout(li._t); li._t = setTimeout(() => li.classList.remove('flash'), 300); }
  }
  return { refresh };
}
