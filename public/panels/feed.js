// Item feed: purchases, sales and upgrades as they happen. Kills and ultimates are left to the stream.
// To show a new server event type, add it to EVENTS.
import {$, esc, fmtClock, TEAM, panelHead} from '../core/util.js';
import {S, listen, playerBy, heroOf, itemOf} from '../core/state.js';
import {bindItemTips} from '../components/item-tip.js';

// type -> line text. `who` is the hero name (HTML), `item` the item chip (HTML).
const EVENTS = {
  buy:     {text: (who, ev, item) => `${who} bought ${item}`},
  sell:    {text: (who, ev, item) => `${who} sold ${item}`},
  upgrade: {text: (who, ev, item) => `${who} upgraded ${chip(ev.from)} to ${item}`},
};
const MAX_LINES = 80;

let list;

export default {
  className: 'panel chart-panel',
  css: true,
  html: panelHead('Item feed', 'Purchases, sales and upgrades as they happen') + '<div class="feed-scroll"><ol class="feed"></ol></div>',
  mount(el) {
    list = $('.feed', el);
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
  const shown = mergeUpgrades(S.events).filter(ev => EVENTS[ev.type]).slice(-MAX_LINES).reverse();
  list.innerHTML = shown.map(line).join('') || '<li class="faint">Item purchases show up here as they happen from now on.</li>';
}
