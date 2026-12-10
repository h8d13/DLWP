// Small helpers shared by every display: DOM, escaping, number/clock formatting, team constants.

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
export const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

export const TEAMS = [2, 3];
export const TEAM = {2: 'amber', 3: 'sapphire'};
export const TEAM_NAME = {2: 'Amber', 3: 'Sapphire'};
export const teamColor = t => cssVar(`--${TEAM[t]}`);
export const SLOT_ORDER = ['weapon', 'vitality', 'spirit'];
export const ROMAN = ['', 'I', 'II', 'III', 'IV'];

export const fmtK = n => {
  const a = Math.abs(n), sign = n < 0 ? '-' : '';
  if (a >= 10000) return sign + (a / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
  if (a >= 1000) return sign + (a / 1000).toFixed(1) + 'k';
  return sign + Math.round(a);
};
export const fmtInt = n => Math.round(n).toLocaleString('en-US');
export const fmtClock = s => {
  if (s == null || !isFinite(s)) return '--:--';
  const neg = s < 0; s = Math.abs(Math.floor(s));
  return (neg ? '-' : '') + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
};

// Standard panel heading: <h3> + grey subtitle.
export const panelHead = (title, sub) => `<h3>${esc(title)}</h3>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}`;

// Segmented button group. Calls onPick(value) and keeps aria-pressed in sync.
export function segButtons(el, onPick) {
  const buttons = $$('button[data-value]', el);
  buttons.forEach(b => b.addEventListener('click', () => {
    buttons.forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    onPick(b.dataset.value);
  }));
}
export const segHtml = (label, options, selected, extra = '') =>
  `<div class="seg" role="group" aria-label="${esc(label)}">` +
  options.map(([value, text]) => `<button type="button" data-value="${esc(value)}" aria-pressed="${value === selected}">${esc(text)}</button>`).join('') +
  extra + `</div>`;

export function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}

// Add a stylesheet once; resolves when it has loaded (or failed, so a missing file never blocks the page).
const loaded = {};
export function loadCss(href) {
  return loaded[href] || (loaded[href] = new Promise(res => {
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = href;
    l.onload = l.onerror = res;
    document.head.appendChild(l);
  }));
}
