// Match feed: kills, deaths, purchases, ultimates as they happen, with a filter.
// To show a new server event type, add it to EVENTS (and to a FILTERS kind if it should be filterable).
import {$, esc, fmtClock, TEAM, TEAM_NAME, panelHead, segHtml, segButtons} from '../core/util.js';
import {S, listen, playerBy, heroOf, itemOf} from '../core/state.js';
import {bindItemTips} from '../components/item-tip.js';

// type -> filter kind + line text. `who` is the hero name (HTML), `item` the item chip (HTML).
const EVENTS = {
  kill:  {kind: 'fight', text: (who, ev) => `${who} got ${ev.n > 1 ? `${ev.n} kills` : 'a kill'}${ev.streak > 2 ? ` · <span class="hot">${ev.streak} streak</span>` : ''}`},
  death: {kind: 'fight', text: who => `${who} died`},
  rejuv: {kind: 'fight', text: (who, ev) => `${who} secured the <b>Rejuvenator</b> for ${TEAM_NAME[ev.team]}`},
  buy:   {kind: 'items', text: (who, ev, item) => `${who} bought ${item}`},
  sell:  {kind: 'items', text: (who, ev, item) => `${who} sold ${item}`},
  upgrade: {kind: 'items', text: (who, ev, item) => `${who} upgraded ${chip(ev.from)} to ${item}`},
  ult:   {kind: 'ult',   text: who => `${who} used their ultimate`},
};
const FILTERS = [['all', 'All'], ['fight', 'Kills & deaths'], ['items', 'Items'], ['ult', 'Ultimates']];
const MAX_LINES = 80;

let list, filter = 'all';

export default {
  className: 'panel chart-panel',
  css: true,
  html: panelHead('Match feed', 'Kills, deaths, purchases and ultimates as they happen')
    + segHtml('Filter the feed', FILTERS, 'all') + '<ol class="feed"></ol>',
  mount(el) {
    list = $('.feed', el);
    segButtons($('.seg', el), v => { filter = v; render(); });
    bindItemTips(list);
    listen('match', render);
  },
};

function line(ev) {
  const p = playerBy(ev.entity);
  const h = p ? heroOf(p) : {name: 'Someone'};
  const who = `<b class="${TEAM[ev.team]}" style="color:var(--team)">${esc(h.name)}</b>`;
  const def = EVENTS[ev.type];
  const text = def ? def.text(who, ev, chip(ev.item)) : esc(ev.type);
  return `<li class="ev-${esc(ev.type)}"><span class="t num">${fmtClock(ev.t)}</span>${h.icon ? `<img class="who" src="${esc(h.icon)}" alt="">` : ''}<span>${text}</span></li>`;
}

function chip(id) {
  const it = id && itemOf(id);
  return it ? `<span class="feed-item ${esc(it.slot || '')}" data-tip="${id}">${it.image ? `<img src="${esc(it.image)}" alt="">` : ''}${esc(it.name)}</span>` : 'an item';
}

// A buy that consumed one of the item's components (same hero, same moment) is one upgrade, not a sale + a buy.
function mergeUpgrades(events) {
  const key = (ev, item) => `${ev.entity}|${ev.t}|${item}`;
  const sells = new Map(events.filter(ev => ev.type === 'sell').map(ev => [key(ev, ev.item), ev]));
  const used = new Set(), out = [];
  for (const ev of events) {
    if (ev.type === 'buy') {
      const from = ((itemOf(ev.item) || {}).components || []).map(c => sells.get(key(ev, c))).find(s => s && !used.has(s));
      if (from) { used.add(from); out.push({...ev, type: 'upgrade', from: from.item}); continue; }
    }
    out.push(ev);
  }
  return out.filter(ev => !used.has(ev));
}

function render() {
  if (!S.match) return;
  const shown = mergeUpgrades(S.events).filter(ev => filter === 'all' || (EVENTS[ev.type] && EVENTS[ev.type].kind === filter)).slice(-MAX_LINES).reverse();
  list.innerHTML = shown.map(line).join('') || '<li class="faint">Events show up here as they happen from now on.</li>';
}
