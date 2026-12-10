// Souls lead chart: team net worth difference over game time.
import {$, fmtK, fmtInt, fmtClock, cssVar, panelHead} from '../core/util.js';
import {S, listen, teamTotals, chartHistory} from '../core/state.js';
import {CH, axes, attachCrosshair, crosshairLine, nearest, throttled, chartWaiting} from '../core/chart.js';

let chart;

export default {
  className: 'panel chart-panel',
  html: panelHead('Souls lead', 'Team net worth difference over game time') + '<div class="chart"></div>',
  mount(el) {
    chart = $('.chart', el);
    listen('match', throttled(5000, render));
  },
};

function render() {
  const hist = chartHistory();
  if (hist.length < 2) { chart.innerHTML = chartWaiting(); return; }
  const pts = hist.map(r => { const {a, s} = teamTotals(r); return {t: r.t, v: a - s}; });
  const x0 = pts[0].t, xMax = pts[pts.length - 1].t;
  const ext = Math.max(1000, ...pts.map(p => Math.abs(p.v)));
  const parts = [];
  const {X, Y} = axes(parts, x0, xMax, -ext, ext, v => (v > 0 ? '+' : '') + fmtK(v));
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join('');
  const area = `${line}L${X(xMax)},${Y(0)}L${X(x0)},${Y(0)}Z`;
  const amber = cssVar('--amber'), sapphire = cssVar('--sapphire');
  const z = Y(0);
  parts.push(`<defs>
      <clipPath id="clipA"><rect x="0" y="0" width="${CH.w}" height="${z}"/></clipPath>
      <clipPath id="clipS"><rect x="0" y="${z}" width="${CH.w}" height="${CH.h - z}"/></clipPath></defs>
    <path d="${area}" fill="${amber}" fill-opacity=".35" clip-path="url(#clipA)"/>
    <path d="${area}" fill="${sapphire}" fill-opacity=".35" clip-path="url(#clipS)"/>
    <line class="zero" x1="${CH.l}" x2="${CH.w - CH.r}" y1="${z}" y2="${z}"/>
    <path d="${line}" fill="none" stroke="${cssVar('--ink')}" stroke-opacity=".85" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <text x="${CH.l + 6}" y="${CH.t + 12}" style="fill:var(--muted)">▲ Amber ahead</text>
    <text x="${CH.l + 6}" y="${CH.h - CH.b - 6}" style="fill:var(--muted)">▼ Sapphire ahead</text>
    ${crosshairLine()}`);
  chart.innerHTML = `<svg viewBox="0 0 ${CH.w} ${CH.h}" role="img" aria-label="Souls lead over time">${parts.join('')}</svg>
    <div class="legend"><span><i style="background:${amber}"></i>Amber lead</span><span><i style="background:${sapphire}"></i>Sapphire lead</span></div>`;
  attachCrosshair(chart, x0, xMax, t => {
    const row = nearest(t); if (!row) return null;
    const {a, s} = teamTotals(row), v = a - s;
    return {t: row.t, html: `<b>${fmtClock(row.t)}</b> · ${v === 0 ? 'even' : `${v > 0 ? 'Amber' : 'Sapphire'} +${fmtInt(Math.abs(v))}`}<br>
      <span class="sw" style="background:${amber}"></span>Amber ${fmtInt(a)}<br><span class="sw" style="background:${sapphire}"></span>Sapphire ${fmtInt(s)}`};
  });
}
