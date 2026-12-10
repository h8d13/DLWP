// Minimap: time-spent heatmap (both teams, one team, or the highlighted hero), objectives, live hero positions.
import {$, TEAM, cssVar, teamColor, panelHead, segHtml, segButtons} from '../core/util.js';
import {S, listen, playerBy, teamOf, heroOf} from '../core/state.js';

let root, canvas, heatTeam = 'both';
const images = {};

export default {
  className: 'panel chart-panel',
  css: true,
  html: panelHead('Map', 'Where each team has spent its time since we joined · hover a hero to see just them')
    + segHtml('Heatmap team', [['both', 'Both teams'], ['2', 'Amber'], ['3', 'Sapphire']], 'both',
              '<label class="seg-check"><input type="checkbox" class="show-live" checked> Live positions</label>')
    + `<div class="map-wrap"><canvas width="720" height="720" role="img" aria-label="Minimap with position heatmap"></canvas>
         <div class="map-empty faint">Positions appear once the live broadcast is flowing.</div></div>`,
  mount(el) {
    root = el;
    canvas = $('canvas', el);
    segButtons($('.seg', el), v => { heatTeam = v; render(); });
    $('.show-live', el).addEventListener('change', render);
    listen('match', render);
    listen('highlight', render);
  },
};

// images load lazily and trigger a redraw when ready
function image(url) {
  if (!url) return null;
  let img = images[url];
  if (!img) { img = images[url] = new Image(); img.onload = render; img.src = url; }
  return img.complete && img.naturalWidth ? img : null;
}

function render() {
  const m = S.match;
  if (!canvas || !m) return;
  const R = (S.assets.map && S.assets.map.radius) || m.map_radius || 10752;
  const W = canvas.width, H = canvas.height;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  const img = image(S.assets.map && S.assets.map.image);
  if (img) { ctx.globalAlpha = .55; ctx.drawImage(img, 0, 0, W, H); ctx.globalAlpha = 1; }
  $('.map-empty', root).classList.toggle('hidden', Object.keys(m.pos || {}).length > 0);
  drawHeat(ctx, W, H, m.heat_grid || 64);
  drawObjectives(ctx, W, H);
  if ($('.show-live', root).checked) drawHeroes(ctx, W, H, R, m.pos || {});
}

// heat: one hero (highlighted), one team, or both; sqrt scale so a few hot cells do not wash out the rest
function drawHeat(ctx, W, H, G) {
  const pick = c => S.highlight ? String(c) === String(S.highlight)
                  : heatTeam === 'both' || String(teamOf(c)) === heatTeam;
  const sum = {};
  let max = 0;
  for (const [c, grid] of Object.entries(S.heat)) {
    if (!pick(c)) continue;
    for (const [cell, n] of Object.entries(grid)) max = Math.max(max, sum[cell] = (sum[cell] || 0) + n);
  }
  if (!max) return;
  const hp = S.highlight && playerBy(S.highlight);
  const color = hp ? teamColor(hp.team) : heatTeam === 'both' ? cssVar('--gold') : teamColor(Number(heatTeam));
  const off = document.createElement('canvas');
  off.width = W; off.height = H;
  const o = off.getContext('2d');
  o.fillStyle = color;
  const cw = W / G, chh = H / G;
  for (const [cell, n] of Object.entries(sum)) {
    const gx = cell % G, gy = Math.floor(cell / G);
    o.globalAlpha = Math.min(1, .12 + .88 * Math.sqrt(n / max));
    o.fillRect(gx * cw, (G - 1 - gy) * chh, cw + .5, chh + .5);
  }
  ctx.save();
  ctx.filter = 'blur(6px)';
  ctx.globalAlpha = .85;
  ctx.drawImage(off, 0, 0);
  ctx.restore();
}

// objectives come from the map asset, positioned relative to the image
function drawObjectives(ctx, W, H) {
  const objs = (S.assets.map && S.assets.map.objectives) || {};
  for (const [name, o] of Object.entries(objs)) {
    const x = o.left_relative * W, y = o.top_relative * H;
    const r = /core|titan/.test(name) ? 7 : 5;
    ctx.fillStyle = name.startsWith('team0') ? cssVar('--amber') : cssVar('--sapphire');
    ctx.strokeStyle = '#021a1e'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.rect(x - r, y - r, 2 * r, 2 * r); ctx.fill(); ctx.stroke();
  }
}

function drawHeroes(ctx, W, H, R, pos) {
  const toX = x => (x + R) / (2 * R) * W;
  const toY = y => (1 - (y + R) / (2 * R)) * H;
  for (const [c, [x, y, alive]] of Object.entries(pos)) {
    if (!alive) continue;
    const p = playerBy(c);
    if (!p) continue;
    const px = toX(x), py = toY(y), r = S.highlight && String(S.highlight) === String(c) ? 17 : 13;
    ctx.save();
    ctx.beginPath(); ctx.arc(px, py, r + 2, 0, Math.PI * 2);
    ctx.fillStyle = cssVar(`--${TEAM[p.team]}`); ctx.fill();
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.clip();
    const icon = image(heroOf(p).icon);
    if (icon) ctx.drawImage(icon, px - r, py - r, 2 * r, 2 * r);
    else { ctx.fillStyle = '#032126'; ctx.fill(); }
    ctx.restore();
  }
}
