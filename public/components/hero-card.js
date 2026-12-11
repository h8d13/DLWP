// Hover / pinned card for one hero: headline stats, abilities with upgrades and stacks, items by slot.
// Opened by the HUD (showCard / togglePin); keeps itself up to date from the 'match' and 'tick' events.
import {$, esc, fmtK, fmtInt, TEAM, TEAM_NAME, SLOT_ORDER, loadCss} from '../core/util.js';
import {S, emit, listen, setHighlight, playerBy, heroOf, itemOf, gameMinutes, ultState} from '../core/state.js';
import {bindItemTips, hideItemTip} from './item-tip.js';

loadCss(new URL('./hero-card.css', import.meta.url).href);

const card = document.createElement('div');
card.className = 'card hidden';
card.setAttribute('role', 'tooltip');
document.body.appendChild(card);

// Rows of small stats under the card header: [label, value, attributes of the cell (optional)].
// Add or remove entries here.
const STAT_ROWS = [
  [
    ['K/D/A', p => `${p.kills}/${p.deaths}/${p.assists}`],
    ['LH / Den', p => `${p.last_hits}/${p.denies}`],
    ['Hero dmg', p => fmtK(p.hero_damage)],
    ['Souls/min', p => { const m = gameMinutes(); return m ? fmtInt(p.net_worth / m) : '–'; }],
  ],
  [
    ['Unspent', p => fmtInt(p.gold)],
    ['Health', p => p.alive ? `${fmtInt(p.health)}/${fmtInt(p.health_max)}` : 'Dead'],
    ['Streak', p => p.streak || 0],
    ['Statues', p => p.statues || 0, p => p.statues ? `data-statues="${p.entity}"` : ''],  // hover: the buffs and their worth
    ['Healing', p => fmtK(p.hero_healing)],
  ],
];

let overCard = false, hideTimer;

export function showCard(entity, anchor) {
  clearTimeout(hideTimer);
  S.hover = String(entity);
  render();
  card.classList.remove('hidden');
  card.classList.toggle('pinned', S.pinned === S.hover);
  const r = anchor.getBoundingClientRect();
  const w = card.offsetWidth, h = card.offsetHeight;
  const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8);
  let top = r.bottom + 8;
  if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 8);
  card.style.left = left + 'px';
  card.style.top = top + 'px';
  setHighlight(S.hover);
}

export function hideCard() {
  clearTimeout(hideTimer);
  hideItemTip();
  const wasPinned = S.pinned;
  S.hover = null; S.pinned = null;
  card.classList.add('hidden');
  if (wasPinned) emit('pin');
  setHighlight(null);
}

export function scheduleHide() {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { if (!overCard && !S.pinned) hideCard(); }, 180);
}

export function togglePin(entity, anchor) {
  entity = String(entity);
  S.pinned = S.pinned === entity ? null : entity;
  emit('pin');
  if (S.pinned) showCard(entity, anchor); else hideCard();
}

function abilitiesHtml(p) {
  const stacks = p.stacks || {};
  return (p.abilities || []).map(a => {
    const it = itemOf(a.id) || {name: 'Ability'};
    const st = stacks[a.id];
    return `<div class="ability ${a.unlocked ? '' : 'locked'}" data-tip="${a.id}" data-upg="${a.upgrades}" data-stack="${st || ''}">
      <div class="icon">${it.image ? `<img src="${esc(it.image)}" alt="">` : ''}${st ? `<span class="item stack num" style="position:absolute;right:-4px;bottom:-4px;width:auto;height:auto;padding:0 3px;background:var(--gold);color:var(--on-gold);font-size:10px;font-weight:700">${st}</span>` : ''}</div>
      <div class="name">${esc(it.name)}</div>
      <div class="pips">${[1, 2, 3].map(i => `<i class="${a.upgrades >= i ? 'on' : ''}"></i>`).join('')}</div>
    </div>`;
  }).join('');
}

function itemsHtml(p) {
  const stacks = p.stacks || {};
  const groups = {weapon: [], vitality: [], spirit: [], other: []};
  for (const id of p.items || []) {
    const it = itemOf(id);
    if (it && it.type === 'ability') continue;
    (groups[it && it.slot] || groups.other).push({id, it});
  }
  return [...SLOT_ORDER, 'other'].filter(s => groups[s].length).map(s => {
    const list = groups[s].sort((a, b) => ((b.it && b.it.tier) || 0) - ((a.it && a.it.tier) || 0));
    return `<div class="item-group"><span class="slot-label">${s}</span>${list.map(({id, it}) => {
      const st = stacks[id];
      return `<div class="item ${esc(s)}" data-tip="${id}" data-stack="${st || ''}">
        ${it && it.image ? `<img src="${esc(it.image)}" alt="${esc(it.name)}">` : '?'}
        ${it && it.tier ? `<span class="tier">${'I'.repeat(Math.min(it.tier, 4)).replace('IIII', 'IV')}</span>` : ''}
        ${st ? `<span class="stack num" title="Stacks">${st}</span>` : ''}
      </div>`;
    }).join('')}</div>`;
  }).join('') || '<span class="faint">No items yet</span>';
}

function render() {
  if (!S.hover || !S.match) return;
  const p = playerBy(S.hover);
  if (!p) return hideCard();
  const h = heroOf(p);
  card.style.setProperty('--team', `var(--${TEAM[p.team]})`);
  card.innerHTML = `
    <div class="card-head">
      ${h.icon ? `<img src="${esc(h.icon)}" alt="">` : ''}
      <div class="who"><div class="hero">${esc(h.name)}</div><div class="player">${esc(p.name)} · ${TEAM_NAME[p.team]}</div></div>
      <div class="big"><b class="num">${fmtInt(p.net_worth)}</b><span class="faint" style="font-size:11px">souls · lvl ${p.level}</span></div>
    </div>
    ${STAT_ROWS.map(row => `<div class="stat-row num">${row.map(([label, f, attrs]) => `<div ${attrs ? attrs(p) : ''}><small>${label}</small><b>${f(p)}</b></div>`).join('')}</div>`).join('')}
    <div class="faint ult-line" style="font-size:11px"></div>
    <h4>Abilities</h4><div class="abilities">${abilitiesHtml(p) || '<span class="faint">–</span>'}</div>
    <h4>Items · ${(p.items || []).length}</h4><div class="items">${itemsHtml(p)}</div>
    <div class="hint">${S.pinned === S.hover ? 'Pinned · click the hero again or press Esc to close' : 'Click to pin · hover items, abilities and statues for details'}</div>`;
  tick();
}

function tick() {
  if (!S.hover) return;
  const p = playerBy(S.hover), line = $('.ult-line', card);
  if (p && line) line.textContent = ultState(p).title;
}

bindItemTips(card);
card.addEventListener('mouseenter', () => { overCard = true; clearTimeout(hideTimer); });
card.addEventListener('mouseleave', () => { overCard = false; if (!S.pinned) scheduleHide(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') hideCard(); });
document.addEventListener('click', e => {
  if (S.pinned && !e.target.closest('.chip') && !card.contains(e.target)) hideCard();
});
listen('match', render);
listen('tick', tick);
