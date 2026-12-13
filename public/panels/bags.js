// Kills & soul bags: what each kill paid out, and who picked up whose souls after a death, with team totals
// and the largest kill and bag. Taken = an enemy's bag; saved = a teammate's bag, picked up so the enemy cannot have it.
import {esc, fmtClock, fmtK, fmtInt, TEAM, TEAM_NAME, panelHead} from '../core/util.js';
import {S, listen, playerBy, heroOf} from '../core/state.js';

const MAX_LINES = 60;
let totals, list;

export default {
  className: 'panel chart-panel',
  css: true,
  html: panelHead('Kills & soul bags', 'Souls each kill paid out, and the bags dropped on death')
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
  const shown = S.events.filter(ev => ev.type === 'bag' || ev.type === 'kill');
  const bags = shown.filter(ev => ev.type === 'bag');
  const zero = () => ({kills: 0, killSouls: 0, taken: 0, takenSouls: 0, saved: 0, savedSouls: 0});
  const sum = {2: zero(), 3: zero()};
  for (const ev of shown) {
    const s = sum[ev.team];
    if (!s) continue;
    if (ev.type === 'kill') { s.kills++; s.killSouls += ev.souls || 0; }
    else if (ev.own) { s.saved++; s.savedSouls += ev.souls || 0; } else { s.taken++; s.takenSouls += ev.souls || 0; }
  }
  const largest = evs => evs.reduce((a, ev) => (ev.souls || 0) > (a ? a.souls || 0 : 0) ? ev : a, null);
  const bag = largest(bags), kill = largest(shown.filter(ev => ev.type === 'kill'));
  const best = (label, ev, text) => `<span>${label} ${ev
    ? `<b class="num">${fmtInt(ev.souls)}</b> souls <span class="faint">· ${text(ev)} at ${fmtClock(ev.t)}</span>`
    : '<span class="faint">none yet</span>'}</span>`;
  totals.innerHTML = [2, 3].map(t => `<div class="${TEAM[t]}"><b style="color:var(--team)">${TEAM_NAME[t]}</b>
    <span>kills <b class="num">${sum[t].kills}</b> - <b class="num">${fmtK(sum[t].killSouls)}</b> souls</span>
    <span>took <b class="num">${sum[t].taken}</b> - <b class="num">${fmtK(sum[t].takenSouls)}</b> souls</span>
    <span class="faint">saved ${sum[t].saved} - ${fmtK(sum[t].savedSouls)} souls</span></div>`).join('')
    + `<div class="bag-big"><b>Largest</b>`
    + best('Kill', kill, ev => `${name(ev.entity).html} killed ${name(ev.victim).html}`)
    + best('Bag', bag, ev => `${name(ev.entity).html} ${ev.own ? 'saved' : 'took'} ${name(ev.victim).html}'s`)
    + '</div>';
  list.innerHTML = shown.slice(-MAX_LINES).reverse().map(ev => {
    const who = name(ev.entity), whose = name(ev.victim);
    const what = ev.type === 'kill' ? `${who.html} killed ${whose.html}`
      : `${who.html} ${ev.own ? 'saved' : 'took'} ${whose.html}'s bag`;
    return `<li class="ev-${ev.type}"><span class="t num">${fmtClock(ev.t)}</span>${who.icon ? `<img class="who" src="${esc(who.icon)}" alt="">` : '<span></span>'}`
      + `<span>${what} · <b class="num">${fmtInt(ev.souls || 0)}</b> souls</span></li>`;
  }).join('') || '<li class="faint">Kills and bags show up here as heroes die.</li>';
}
