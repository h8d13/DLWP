// Scoreboard: sortable table of every player. Hovering a row highlights that hero in the charts and map.
// Add a column to COLS: {key, label, title?, calc?(p, minutes), fmt?(value, p) -> text, bar?: true (draws a small bar under the value),
// attrs?(p) -> attributes of the cell}.
import {$, esc, fmtK, fmtInt, TEAM, panelHead} from '../core/util.js';
import {S, listen, setHighlight, players, heroOf, gameMinutes, teamSum} from '../core/state.js';
import {bindItemTips} from '../components/item-tip.js';

const COLS = [
  {key: 'hero', label: 'Player'},
  {key: 'level', label: 'Lvl'},
  {key: 'kills', label: 'K'}, {key: 'deaths', label: 'D'}, {key: 'assists', label: 'A'},
  // kill participation: kills + assists, and their share of the team's kills (sorted by the share)
  {key: 'kp', label: 'KP', title: "Kill participation: kills + assists, and their share of the team's kills",
   calc: p => { const team = teamSum(p.team, 'kills'); return team ? (p.kills + p.assists) / team * 100 : 0; },
   fmt: (v, p) => `${fmtInt(p.kills + p.assists)} · ${Math.round(v)}%`},
  {key: 'net_worth', label: 'Souls', bar: true},
  {key: 'gold', label: 'Unspent'},
  {key: 'statues', label: 'Statues', title: 'Permanent buffs from statues and Sinner\'s Sacrifice jackpots (the game records both the same way). Hover a value for the buffs and what they are worth',
   attrs: p => p.statues ? `data-statues="${p.entity}"` : ''},
  {key: 'spm', label: 'Souls/min', calc: (p, m) => m ? p.net_worth / m : 0},
  {key: 'last_hits', label: 'LH'}, {key: 'denies', label: 'Den'},
  {key: 'dpm', label: 'Dmg/min', calc: (p, m) => m ? p.hero_damage / m : 0},
  {key: 'dps', label: 'Dmg/souls', calc: p => p.net_worth ? p.hero_damage / p.net_worth : 0, fmt: v => v.toFixed(2)},
  {key: 'hero_damage', label: 'Hero dmg', bar: true},
  {key: 'hero_healing', label: 'Healing', bar: true},
  {key: 'obj_damage', label: 'Obj dmg', bar: true},
];
const DEFAULT_SORT = {key: 'net_worth', dir: -1};

let table, sort = DEFAULT_SORT;

export default {
  className: 'panel chart-panel',
  css: true,
  html: panelHead('Scoreboard', 'Click a column to sort')
    + '<div class="table-wrap"><table class="scoreboard"></table></div>',
  mount(el) {
    table = $('table', el);
    table.addEventListener('click', e => {
      const th = e.target.closest('th'); if (!th) return;
      const k = th.dataset.key;
      sort = sort.key === k ? {key: k, dir: -sort.dir} : {key: k, dir: k === 'hero' ? 1 : -1};
      render();
    });
    table.addEventListener('mouseover', e => {
      const tr = e.target.closest('tr[data-entity]');
      setHighlight(tr ? tr.dataset.entity : S.hover);
    });
    table.addEventListener('mouseleave', () => setHighlight(S.hover));
    bindItemTips(table);
    listen('match', render);
  },
};

function render() {
  const all = players();
  const mins = gameMinutes();
  const val = (p, c) => c.calc ? c.calc(p, mins) : c.key === 'hero' ? heroOf(p).name : p[c.key];
  const {key, dir} = sort;
  const col = COLS.find(c => c.key === key) || COLS.find(c => c.key === DEFAULT_SORT.key);
  const rows = [...all].sort((a, b) => {
    const x = val(a, col), y = val(b, col);
    return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir;
  });
  const max = {};
  for (const c of COLS) if (c.bar) max[c.key] = Math.max(1, ...all.map(p => val(p, c)));
  const head = '<tr>' + COLS.map(c => `<th data-key="${c.key}"${c.title ? ` title="${esc(c.title)}"` : ''} class="${c.key === key ? 'sorted' : ''}" aria-sort="${c.key === key ? (dir > 0 ? 'ascending' : 'descending') : 'none'}">${c.label}${c.key === key ? (dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('') + '</tr>';
  const body = rows.map(p => {
    const h = heroOf(p);
    return `<tr class="${TEAM[p.team]}" data-entity="${p.entity}">` + COLS.map(c => {
      if (c.key === 'hero') return `<td><div class="p">${h.icon ? `<img src="${esc(h.icon)}" alt="">` : ''}<div><div>${esc(h.name)}</div><div class="n faint">${esc(p.name)}</div></div></div></td>`;
      const v = val(p, c);
      const text = c.fmt ? c.fmt(v, p) : c.bar && !c.calc ? fmtK(v) : fmtInt(v);
      return c.bar ? `<td class="cell-bar num">${text}<span style="width:${Math.max(2, v / max[c.key] * 48)}px"></span></td>` : `<td class="num"${c.attrs ? ' ' + c.attrs(p) : ''}>${text}</td>`;
    }).join('') + '</tr>';
  }).join('');
  table.innerHTML = `<thead>${head}</thead><tbody>${body}</tbody>`;
}
