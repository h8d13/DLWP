// Purchases by category: team souls invested per item slot, and still unspent, as mirrored bars.
// Add a row to ROWS: [label (also the icon's tooltip), icon key in assets.icons, function(player) -> number].
import {$, esc, fmtK, fmtInt, panelHead} from '../core/util.js';
import {S, listen, players, itemOf, teamSum} from '../core/state.js';

const spentOn = slot => p => (p.items || []).reduce((acc, id) => {
  const it = itemOf(id);
  return acc + (it && it.type !== 'ability' && it.slot === slot ? it.cost || 0 : 0);
}, 0);

const ROWS = [
  ['Souls spent on weapon items', 'weapon', spentOn('weapon')],
  ['Souls spent on vitality items', 'vitality', spentOn('vitality')],
  ['Souls spent on spirit items', 'spirit', spentOn('spirit')],
  ['Unspent souls: held, not spent on items yet', 'souls', p => p.gold || 0],
];

let box;

export default {
  className: 'panel chart-panel',
  css: true,
  html: panelHead('Purchases by category', 'Team souls invested in items by category, and still unspent') + '<div class="versus"></div>',
  mount(el) {
    box = $('.versus', el);
    listen('match', render);
  },
};

function render() {
  if (!players().length) { box.innerHTML = ''; return; }
  const icons = S.assets.icons || {};
  const rows = ROWS.map(([label, icon, f]) => ({label, icon: icons[icon], a: teamSum(2, f), s: teamSum(3, f)}));
  const max = Math.max(1, ...rows.flatMap(r => [r.a, r.s]));
  box.innerHTML = rows.map(r => `<div class="vrow" title="${esc(r.label)} · Amber ${fmtInt(r.a)} · Sapphire ${fmtInt(r.s)}">
    <b class="num" style="color:var(--amber)">${fmtK(r.a)}</b>
    <span class="vbar a"><i style="width:${r.a / max * 100}%"></i></span>
    <span class="vlabel">${r.icon ? `<img src="${esc(r.icon)}" alt="${esc(r.label)}" title="${esc(r.label)}">` : esc(r.label)}</span>
    <span class="vbar s"><i style="width:${r.s / max * 100}%"></i></span>
    <b class="num" style="color:var(--sapphire)">${fmtK(r.s)}</b></div>`).join('');
}
