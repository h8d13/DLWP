// Stat tiles: one small team-vs-team number each. To add a tile, add a function to TILES that returns
// its HTML (or '' to hide it for now). versusTile / countTile cover the common shapes.
import {fmtK, fmtInt, TEAM, TEAM_NAME} from '../core/util.js';
import {S, listen, players, teamSum, teamTotals, ultState} from '../core/state.js';

const TILES = [
  () => versusTile('Souls', 'net_worth'),
  () => versusTile('Kills', 'kills', fmtInt),
  () => versusTile('Hero damage', 'hero_damage'),
  () => versusTile('Objective damage', 'obj_damage'),
  () => versusTile('Healing', 'hero_healing'),
  () => versusTile('Unspent souls', 'gold'),
  () => countTile('Heroes alive', p => p.alive, 6),
  () => countTile('Ultimates ready', p => ultState(p).cls === 'ready', 6),
  rejuvTile,
  swingTile,
];

let root;

export default {
  className: 'tiles',
  css: true,
  mount(el) {
    root = el;
    listen('match', render);
  },
};

function render() {
  root.innerHTML = players().length
    ? TILES.map(f => f()).join('')
    : '<div class="faint">Stats appear once the live broadcast is flowing.</div>';
}

// Team totals of a player field (or function), with a split bar.
function versusTile(label, field, fmt = fmtK) {
  const a = teamSum(2, field), s = teamSum(3, field), tot = a + s || 1;
  return `<div class="tile"><small>${label}</small>
    <div class="vs num"><b class="amber" style="color:var(--amber)">${fmt(a)}</b><b class="sapphire" style="color:var(--sapphire)">${fmt(s)}</b></div>
    <div class="bar" title="Amber ${fmtInt(a)} · Sapphire ${fmtInt(s)}"><span class="a" style="width:${a / tot * 100}%"></span><span class="s" style="width:${s / tot * 100}%"></span></div></div>`;
}

// How many heroes per team pass test(p), out of `of`, as pips.
function countTile(label, test, of) {
  const n = t => players().filter(p => p.team === t && test(p)).length;
  const a = n(2), s = n(3);
  const pips = k => Array.from({length: of}, (_, i) => `<i class="${i < k ? 'on' : ''}"></i>`).join('');
  return `<div class="tile"><small>${label}</small>
    <div class="vs num"><b style="color:var(--amber)">${a}</b><b style="color:var(--sapphire)">${s}</b></div>
    <div class="pipbar"><span class="amber">${pips(a)}</span><span class="sapphire">${pips(s)}</span></div></div>`;
}

// m_bHasRejuvenator is set on every player of a team at once, so it is shown per team, not per hero
function rejuvTile() {
  const teams = [...new Set(players().filter(p => p.rejuv).map(p => p.team))].sort();
  if (!teams.length) return '';
  return `<div class="tile"><small>Rejuvenator</small>
    <div class="vs">${teams.map(t => `<b style="color:var(--${TEAM[t]})">${TEAM_NAME[t]}</b>`).join('')}</div></div>`;
}

// Change in souls lead over the last 3 minutes of history.
function swingTile() {
  const hist = S.history;
  if (hist.length < 2) return '';
  const last = hist[hist.length - 1];
  const prev = hist.slice().reverse().find(x => x.t <= last.t - 180) || hist[0];
  const lead = row => { const {a, s} = teamTotals(row); return a - s; };
  const v = lead(last) - lead(prev), span = last.t - prev.t;
  return `<div class="tile"><small>Souls swing · last ${Math.round(span / 60)} min</small>
    <div class="vs num"><b style="color:var(--${v >= 0 ? 'amber' : 'sapphire'})">${v >= 0 ? 'Amber' : 'Sapphire'}</b><b>+${fmtK(Math.abs(v))}</b></div></div>`;
}
