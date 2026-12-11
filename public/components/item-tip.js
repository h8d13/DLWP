// Item / ability tooltip. Any element with data-tip="<item id>" inside a bound container shows it on hover.
// Optional data-stack (stack count) and data-upg (ability upgrades 0-3) add detail.
import {esc, fmtInt, ROMAN, loadCss} from '../core/util.js';
import {itemOf} from '../core/state.js';

loadCss(new URL('./item-tip.css', import.meta.url).href);

const tip = document.createElement('div');
tip.className = 'itip hidden';
tip.setAttribute('role', 'tooltip');
document.body.appendChild(tip);

export function hideItemTip() { tip.classList.add('hidden'); }

export function showItemTip(el) {
  const it = itemOf(el.dataset.tip);
  if (!it) return hideItemTip();
  const stack = el.dataset.stack, upg = el.dataset.upg != null ? Number(el.dataset.upg) : null;
  const sub = it.type === 'ability'
    ? `Ability${upg != null ? ` · ${upg}/3 upgrades` : ''}`
    : [it.slot && it.slot[0].toUpperCase() + it.slot.slice(1), it.tier && `Tier ${ROMAN[it.tier] || it.tier}`,
       it.cost && `${fmtInt(it.cost)} souls`, it.active && 'Active'].filter(Boolean).join(' · ');
  const stats = (it.stats || []).map(([k, v]) => `<div><span>${esc(k)}</span><b class="num">${esc(v)}</b></div>`).join('');
  const tiers = (it.tiers || []).map((t, i) => t ? `<li class="${upg != null && upg > i ? 'on' : ''}"><b>${i + 1}</b> ${esc(t)}</li>` : '').join('');
  tip.className = `itip ${it.type === 'ability' ? '' : esc(it.slot || '')}`;  // no 'ability' class: hero-card.css styles .ability
  tip.innerHTML = `
    <div class="itip-head">${it.image ? `<img src="${esc(it.image)}" alt="">` : ''}
      <div><div class="itip-name">${esc(it.name)}</div><div class="itip-sub">${esc(sub)}</div></div></div>
    ${stack ? `<div class="itip-stack">Stacks: <b class="num">${esc(stack)}</b></div>` : ''}
    ${it.desc ? `<p class="itip-desc">${esc(it.desc).replace(/\n/g, '<br>')}</p>` : ''}
    ${stats ? `<div class="itip-stats">${stats}</div>` : ''}
    ${tiers ? `<ol class="itip-tiers">${tiers}</ol>` : ''}`;
  const r = el.getBoundingClientRect();
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let left = r.right + 10;
  if (left + w > innerWidth - 8) left = r.left - w - 10;
  const top = Math.min(Math.max(8, r.top - 10), innerHeight - h - 8);
  tip.style.left = Math.max(8, left) + 'px';
  tip.style.top = top + 'px';
}

// Wire up a container whose children carry data-tip.
export function bindItemTips(container) {
  container.addEventListener('mouseover', e => {
    const el = e.target.closest('[data-tip]');
    if (el) showItemTip(el); else hideItemTip();
  });
  container.addEventListener('focusin', e => { const el = e.target.closest('[data-tip]'); if (el) showItemTip(el); });
  container.addEventListener('mouseleave', hideItemTip);
}
