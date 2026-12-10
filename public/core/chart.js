// SVG line-chart helpers over game time (x in seconds, labelled like the game clock).
import {$, fmtClock} from './util.js';
import {chartHistory} from './state.js';

export const CH = {w: 560, h: 220, l: 44, r: 12, t: 10, b: 24};

export const chartWaiting = (msg = 'Waiting for game time to accumulate…') => `<div class="faint" style="padding:30px 0">${msg}</div>`;

export function niceTicks(min, max, n) {
  const span = max - min || 1;
  const step0 = span / n, mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0) || mag * 10;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}

// Pushes grid + tick labels into parts; returns scale functions. x domain is [x0, xMax].
export function axes(parts, x0, xMax, yMin, yMax, yFmt) {
  const {w, h, l, r, t, b} = CH;
  const span = (xMax - x0) || 1;
  const X = v => l + ((v - x0) / span) * (w - l - r);
  const Y = v => t + (1 - (v - yMin) / ((yMax - yMin) || 1)) * (h - t - b);
  const yt = niceTicks(yMin, yMax, 4);
  // x ticks on whole clock steps (seconds)
  const STEPS = [10, 15, 30, 60, 120, 300, 600, 900];
  const step = STEPS.find(s => (xMax - x0) / s <= 6) || 1800;
  const xt = [];
  for (let v = Math.ceil(x0 / step) * step; v <= xMax + 1e-6; v += step) xt.push(v);
  parts.push('<g class="grid">' + yt.map(v => `<line x1="${l}" x2="${w - r}" y1="${Y(v)}" y2="${Y(v)}"/>`).join('') + '</g>');
  parts.push(yt.map(v => `<text x="${l - 6}" y="${Y(v) + 3}" text-anchor="end">${yFmt(v)}</text>`).join(''));
  parts.push(xt.map(v => `<text x="${X(v)}" y="${h - 6}" text-anchor="middle">${fmtClock(v)}</text>`).join(''));
  return {X, Y};
}

export const crosshairLine = () => `<line class="xhair" y1="${CH.t}" y2="${CH.h - CH.b}" style="display:none"/>`;

// Hover tooltip + vertical line. onMove(t) returns {t, html} for the nearest point, or null.
export function attachCrosshair(el, x0, xMax, onMove) {
  const svg = $('svg', el);
  const tip = document.createElement('div');
  tip.className = 'tip hidden';
  el.appendChild(tip);
  const line = $('.xhair', svg);
  const plotW = CH.w - CH.l - CH.r, span = (xMax - x0) || 1;
  svg.addEventListener('pointermove', e => {
    const r = svg.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width * CH.w;
    const t = Math.max(x0, Math.min(xMax, x0 + (px - CH.l) / plotW * (xMax - x0)));
    const res = onMove(t);
    if (!res) return;
    const x = CH.l + (res.t - x0) / span * plotW;
    line.setAttribute('x1', x); line.setAttribute('x2', x); line.style.display = '';
    tip.innerHTML = res.html;
    tip.classList.remove('hidden');
    const tx = x / CH.w * r.width;
    tip.style.left = Math.min(Math.max(0, tx + 12), r.width - tip.offsetWidth) + 'px';
    tip.style.top = '4px';
  });
  svg.addEventListener('pointerleave', () => { tip.classList.add('hidden'); line.style.display = 'none'; });
}

// History row (of those the charts show) closest to game time t.
export function nearest(t) {
  let best = null;
  for (const row of chartHistory()) if (!best || Math.abs(row.t - t) < Math.abs(best.t - t)) best = row;
  return best;
}

// Redraw at most every `ms`, or right away on a full snapshot.
export function throttled(ms, draw) {
  let last = 0;
  return (m, force) => {
    if (force || (m && m.history_full) || Date.now() - last > ms) { last = Date.now(); draw(); }
  };
}
