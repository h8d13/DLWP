// Damage taken: one table per team. Rows are that team's heroes, columns are who dealt the damage: each enemy
// hero, structures, and everything else (troopers, neutrals, self-inflicted). It is summed from the feed's
// damage events (S.match.damage_taken: {victim entity: {source: damage}}), so it counts from when the match
// was joined, unlike the scoreboard's match totals.
import {esc, fmtK, fmtInt, TEAM, TEAM_NAME, TEAMS, panelHead} from '../core/util.js';
import {S, listen, players, heroOf} from '../core/state.js';

const EXTRA = [
  {key: 'structures', label: 'Struct.', title: 'Guardians, walkers, base guardians, shrines and the patron'},
  {key: 'other', label: 'Other', title: 'Troopers, neutrals and anything else'},
];
let box;

export default {
  className: 'panel chart-panel',
  css: true,
  html: panelHead('Damage taken', 'Who dealt it, for each hero · counted since the match was joined, not from its start')
    + '<div class="dt-grid"></div>',
  mount(el) {
    box = el.querySelector('.dt-grid');
    listen('match', render);
  },
};

function render() {
  if (!S.match) return;
  const taken = S.match.damage_taken || {}, all = players();
  const of = p => taken[p.entity] || {};
  const total = p => Object.values(of(p)).reduce((a, b) => a + b, 0);
  if (!all.some(p => total(p) > 0)) {
    box.innerHTML = '<div class="faint">Damage shows up here as heroes get hit, from now on.</div>';
    return;
  }
  box.innerHTML = TEAMS.map(team => {
    const rows = all.filter(p => p.team === team).sort((a, b) => total(b) - total(a));
    const enemies = all.filter(p => p.team !== team && TEAMS.includes(p.team));
    const cols = [...enemies.map(e => ({key: String(e.entity), hero: heroOf(e)})), ...EXTRA];
    const max = Math.max(1, ...rows.flatMap(p => cols.map(c => of(p)[c.key] || 0)));
    const head = '<tr><th></th>' + cols.map(c => c.hero
      ? `<th title="${esc(c.hero.name || '')}">${c.hero.icon ? `<img src="${esc(c.hero.icon)}" alt="${esc(c.hero.name || '')}">` : esc((c.hero.name || '?').slice(0, 3))}</th>`
      : `<th title="${esc(c.title)}">${c.label}</th>`).join('') + '<th>Total</th></tr>';
    const body = rows.map(p => {
      const h = heroOf(p);
      return `<tr><td><div class="p">${h.icon ? `<img src="${esc(h.icon)}" alt="">` : ''}<span>${esc(h.name)}</span></div></td>`
        + cols.map(c => {
          const v = of(p)[c.key] || 0;  // shaded by its share of the table's biggest cell
          return `<td class="num${c.hero ? '' : ' x'}" style="--w:${(v / max * 100).toFixed(1)}%" title="${fmtInt(v)}">${v ? fmtK(v) : '<span class="faint">-</span>'}</td>`;
        }).join('') + `<td class="num tot">${fmtK(total(p))}</td></tr>`;
    }).join('');
    const sum = rows.reduce((a, p) => a + total(p), 0);
    return `<div class="${TEAM[team]}"><div class="dt-team"><b>${TEAM_NAME[team]}</b> took <b class="num">${fmtK(sum)}</b></div>
      <div class="table-wrap"><table class="dt"><thead>${head}</thead><tbody>${body}</tbody></table></div></div>`;
  }).join('');
}
