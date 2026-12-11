// Soul bags: who picked up whose souls after a death, with team totals and the largest bag.
// Taken = an enemy's bag; saved = a teammate's bag, picked up so the enemy cannot have it.
import {esc, fmtClock, fmtK, fmtInt, TEAM, TEAM_NAME, panelHead} from '../core/util.js';
import {S, listen, playerBy, heroOf} from '../core/state.js';

const MAX_LINES = 60;
let totals, list;

export default {
  className: 'panel chart-panel',
  css: true,
  html: panelHead('Soul bags', 'Souls dropped on death and who picked them up · saved = a teammate took it first')
    + '<div class="bag-totals"></div><ol class="feed bag-list"></ol>',
  mount(el) {
    totals = el.querySelector('.bag-totals');
    list = el.querySelector('.bag-list');
    listen('match', render);
  },
};

function name(entity) {
  const p = entity != null && playerBy(entity);
  if (!p) return {html: 'someone', icon: ''};
  const h = heroOf(p);
  return {html: `<b class="${TEAM[p.team]}" style="color:var(--team)">${esc(h.name)}</b>`, icon: h.icon};
}

function render() {
  if (!S.match) return;
  const bags = S.events.filter(ev => ev.type === 'bag');
  const sum = {2: {taken: 0, takenSouls: 0, saved: 0, savedSouls: 0}, 3: {taken: 0, takenSouls: 0, saved: 0, savedSouls: 0}};
  for (const ev of bags) {
    const s = sum[ev.team];
    if (!s) continue;
    if (ev.own) { s.saved++; s.savedSouls += ev.souls || 0; } else { s.taken++; s.takenSouls += ev.souls || 0; }
  }
  const big = bags.reduce((a, ev) => (ev.souls || 0) > (a ? a.souls || 0 : 0) ? ev : a, null);
  totals.innerHTML = [2, 3].map(t => `<div class="${TEAM[t]}"><b style="color:var(--team)">${TEAM_NAME[t]}</b>
    <span>took <b class="num">${sum[t].taken}</b> - <b class="num">${fmtK(sum[t].takenSouls)}</b> souls</span>
    <span class="faint">saved ${sum[t].saved} - ${fmtK(sum[t].savedSouls)} souls</span></div>`).join('')
    + `<div class="bag-big"><b>Largest bag</b>${big
      ? `<span><b class="num">${fmtInt(big.souls)}</b> souls</span>
         <span class="faint">${name(big.entity).html} ${big.own ? 'saved' : 'took'} ${name(big.victim).html}'s at ${fmtClock(big.t)}</span>`
      : '<span class="faint">None yet</span>'}</div>`;
  list.innerHTML = bags.slice(-MAX_LINES).reverse().map(ev => {
    const who = name(ev.entity), whose = name(ev.victim);
    return `<li><span class="t num">${fmtClock(ev.t)}</span>${who.icon ? `<img class="who" src="${esc(who.icon)}" alt="">` : '<span></span>'}`
      + `<span>${who.html} ${ev.own ? 'saved' : 'took'} ${whose.html}'s bag · <b class="num">${fmtInt(ev.souls || 0)}</b> souls</span></li>`;
  }).join('') || '<li class="faint">Bags show up here as heroes die and their souls are picked up, from now on.</li>';
}
