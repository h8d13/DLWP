// Player souls chart: net worth per player over game time; the highlighted hero is drawn on top.
// FIELD can be any history field (see dlwp/fields.py, history=True).
import {$, esc, fmtK, fmtInt, fmtClock, teamColor, panelHead} from '../core/util.js';
import {S, listen, players, heroOf, chartHistory} from '../core/state.js';
import {CH, axes, attachCrosshair, crosshairLine, nearest, throttled, chartWaiting} from '../core/chart.js';

const FIELD = 'net_worth';
let chart;

export default {
  className: 'panel chart-panel',
  html: panelHead('Player souls', 'Net worth per player · hover a line or a hero to highlight') + '<div class="chart"></div>',
  mount(el) {
    chart = $('.chart', el);
    listen('match', throttled(5000, render));
    listen('highlight', render);
  },
};

function render() {
  const hist = chartHistory(), all = players();
  if (hist.length < 2 || !all.length) { chart.innerHTML = chartWaiting(); return; }
  const x0 = hist[0].t, xMax = hist[hist.length - 1].t;
  let yMax = 1000;
  for (const r of hist) for (const v of Object.values(r.players)) yMax = Math.max(yMax, v[FIELD] || 0);
  const parts = [];
  const {X, Y} = axes(parts, x0, xMax, 0, yMax * 1.05, fmtK);
  const color = {2: teamColor(2), 3: teamColor(3)};
  const hl = S.highlight;
  const ordered = [...all].sort((a, b) => (String(a.entity) === hl) - (String(b.entity) === hl));
  for (const p of ordered) {
    const e = String(p.entity);
    const d = hist.filter(r => r.players[e]).map((r, i) => `${i ? 'L' : 'M'}${X(r.t).toFixed(1)},${Y(r.players[e][FIELD]).toFixed(1)}`).join('');
    const lit = !hl || hl === e;
    parts.push(`<path d="${d}" fill="none" stroke="${color[p.team]}" stroke-width="${hl === e ? 3 : 2}" stroke-opacity="${lit ? 1 : .18}" stroke-linejoin="round" stroke-linecap="round" data-entity="${e}"/>`);
    if (hl === e) {
      const last = hist[hist.length - 1].players[e];
      if (last) parts.push(`<text x="${X(xMax) - 4}" y="${Y(last[FIELD]) - 6}" text-anchor="end" style="fill:var(--ink)">${esc(heroOf(p).name)}</text>`);
    }
  }
  parts.push(crosshairLine());
  chart.innerHTML = `<svg viewBox="0 0 ${CH.w} ${CH.h}" role="img" aria-label="Net worth per player over time">${parts.join('')}</svg>
    <div class="legend"><span><i style="background:${color[2]}"></i>Amber players</span><span><i style="background:${color[3]}"></i>Sapphire players</span></div>`;
  attachCrosshair(chart, x0, xMax, t => {
    const row = nearest(t); if (!row) return null;
    const rows = all.filter(p => row.players[p.entity]).map(p => ({p, v: row.players[p.entity][FIELD]})).sort((a, b) => b.v - a.v);
    return {t: row.t, html: `<b>${fmtClock(row.t)}</b><br>` + rows.map(({p, v}) =>
      `<span class="sw" style="background:${color[p.team]}"></span>${esc(heroOf(p).name)} <span class="num" style="float:right;margin-left:12px">${fmtInt(v)}</span>`).join('<br>')};
  });
}
