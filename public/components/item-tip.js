// Item / ability tooltip. Any element with data-tip="<item id>" inside a bound container shows it on hover.
// Optional data-stack (stack count) and data-upg (ability upgrades 0-3) add detail.
// data-statues="<entity>" shows that player's statue buffs and their estimated worth instead.
import {esc, fmtInt, ROMAN, loadCss} from '../core/util.js';
import {S, itemOf, playerBy} from '../core/state.js';
import {statueWorth} from '../core/statues.js';

loadCss(new URL('./item-tip.css', import.meta.url).href);

const tip = document.createElement('div');
tip.className = 'itip hidden';
tip.setAttribute('role', 'tooltip');
document.body.appendChild(tip);

export function hideItemTip() { tip.classList.add('hidden'); }

function itemHtml(el) {
  const it = itemOf(el.dataset.tip);
  if (!it) return null;
  const stack = el.dataset.stack, upg = el.dataset.upg != null ? Number(el.dataset.upg) : null;
  const sub = it.type === 'ability'
    ? `Ability${upg != null ? ` · ${upg}/3 upgrades` : ''}`
    : [it.slot && it.slot[0].toUpperCase() + it.slot.slice(1), it.tier && `Tier ${ROMAN[it.tier] || it.tier}`,
       it.cost && `${fmtInt(it.cost)} souls`, it.active && 'Active'].filter(Boolean).join(' · ');
  const stats = (it.stats || []).map(([k, v]) => `<div><span>${esc(k)}</span><b class="num">${esc(v)}</b></div>`).join('');
  const tiers = (it.tiers || []).map((t, i) => t ? `<li class="${upg != null && upg > i ? 'on' : ''}"><b>${i + 1}</b> ${esc(t)}</li>` : '').join('');
  return {
    cls: it.type === 'ability' ? '' : esc(it.slot || ''),  // no 'ability' class: hero-card.css styles .ability
    html: `
    <div class="itip-head">${it.image ? `<img src="${esc(it.image)}" alt="">` : ''}
      <div><div class="itip-name">${esc(it.name)}</div><div class="itip-sub">${esc(sub)}</div></div></div>
    ${stack ? `<div class="itip-stack">Stacks: <b class="num">${esc(stack)}</b></div>` : ''}
    ${it.desc ? `<p class="itip-desc">${esc(it.desc).replace(/\n/g, '<br>')}</p>` : ''}
    ${stats ? `<div class="itip-stats">${stats}</div>` : ''}
    ${tiers ? `<ol class="itip-tiers">${tiers}</ol>` : ''}`,
  };
}

// Statue buffs of one player (data-statues="<entity>"): what was picked up and what it would cost in the shop.
function statuesHtml(el) {
  const p = playerBy(el.dataset.statues);
  const {souls, rows} = p ? statueWorth(p, S.assets.items) : {rows: []};
  if (!rows.length) return null;
  const n = rows.reduce((acc, r) => acc + r.n, 0);
  const share = p.net_worth ? ` · ${(souls / p.net_worth * 100).toFixed(1)}% of net worth` : '';
  return {
    cls: '',
    html: `
    <div class="itip-head"><div><div class="itip-name">Statue buffs</div>
      <div class="itip-sub">${n} picked up · ≈ ${fmtInt(souls)} souls${share}</div></div></div>
    <div class="itip-stats itip-worth">${rows.map(r => `<div><span>${esc(r.label)} <i>×${r.n}</i>${r.item ? `<small>${esc(r.item)}</small>` : ''}</span>
      <b class="num">${esc(r.amount)}</b><b class="num">${r.souls == null ? '–' : fmtInt(r.souls)}</b></div>`).join('')}
      <div class="total"><span>Total</span><b></b><b class="num">≈ ${fmtInt(souls)}</b></div></div>
    <p class="itip-desc">Souls the same stats cost in the shop, at the cheapest tier I–II item for each (named under the stat). Diminishing returns are ignored.</p>`,
  };
}

export function showItemTip(el) {
  const t = el.dataset.statues != null ? statuesHtml(el) : itemHtml(el);
  if (!t) return hideItemTip();
  tip.className = `itip ${t.cls}`;
  tip.innerHTML = t.html;
  const r = el.getBoundingClientRect();
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let left = r.right + 10;
  if (left + w > innerWidth - 8) left = r.left - w - 10;
  const top = Math.min(Math.max(8, r.top - 10), innerHeight - h - 8);
  tip.style.left = Math.max(8, left) + 'px';
  tip.style.top = top + 'px';
}

const TIPPED = '[data-tip], [data-statues]';

// Wire up a container whose children carry data-tip or data-statues.
export function bindItemTips(container) {
  container.addEventListener('mouseover', e => {
    const el = e.target.closest(TIPPED);
    if (el) showItemTip(el); else hideItemTip();
  });
  container.addEventListener('focusin', e => { const el = e.target.closest(TIPPED); if (el) showItemTip(el); });
  container.addEventListener('mouseleave', hideItemTip);
}
