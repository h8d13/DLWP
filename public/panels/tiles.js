// Stat tiles: one small team-vs-team number each. To add a tile, add a function to TILES that returns
// its HTML (or '' to hide it for now). versusTile covers the common shape.
import {fmtK, fmtInt} from '../core/util.js';
import {listen, players, teamSum} from '../core/state.js';

const TILES = [
  () => versusTile('Souls', 'net_worth'),
  () => versusTile('Kills', 'kills', fmtInt),
  () => versusTile('Hero damage', 'hero_damage'),
  () => versusTile('Objective damage', 'obj_damage'),
  () => versusTile('Healing', 'hero_healing'),
  () => versusTile('Unspent souls', 'gold'),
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
