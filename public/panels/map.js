// Minimap: time-spent heatmap (both teams, one team, or one hero picked below the map / hovered elsewhere) and objectives.
import {$, esc, TEAM, cssVar, teamColor, panelHead, segHtml, segButtons} from '../core/util.js';
import {S, listen, players, playerBy, teamOf, heroOf} from '../core/state.js';

let root, canvas, heroRow, heatTeam = 'both', mapHero = null;
const images = {};

export default {
  className: 'panel chart-panel',
  css: true,
  html: panelHead('Map', 'Where each team has spent its time since we joined · pick a hero below the map to see just them')
    + segHtml('Heatmap team', [['both', 'Both teams'], ['2', 'Amber'], ['3', 'Sapphire']], 'both')
    + `<div class="map-wrap"><canvas width="720" height="720" role="img" aria-label="Minimap with position heatmap"></canvas>
         <div class="map-empty faint">Positions appear once the live broadcast is flowing.</div></div>
       <div class="map-heroes" role="group" aria-label="Show one hero's heatmap"></div>`,
  mount(el) {
    root = el;
    canvas = $('canvas', el);
    segButtons($('.seg', el), v => { heatTeam = v; mapHero = null; render(); });
    heroRow = $('.map-heroes', el);
    heroRow.addEventListener('click', e => {
      const b = e.target.closest('button[data-entity]');
      if (!b) return;
      mapHero = mapHero === b.dataset.entity ? null : b.dataset.entity;
      render();
    });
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
  const W = canvas.width, H = canvas.height;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  const img = image(S.assets.map && S.assets.map.image);
  if (img) { ctx.globalAlpha = .55; ctx.drawImage(img, 0, 0, W, H); ctx.globalAlpha = 1; }
  $('.map-empty', root).classList.toggle('hidden', Object.keys(m.pos || {}).length > 0);
  renderHeroes();
  drawHeat(ctx, W, H, m.heat_grid || 64);
  drawObjectives(ctx, W, H);
}

// hero buttons under the map: click to keep one hero's heatmap, click again (or a team button) for all
function renderHeroes() {
  const list = players();
  const key = list.map(p => `${p.entity}:${p.hero_id}`).join() + `|${mapHero}|${!!S.assets.heroes}`;
  if (heroRow.dataset.key === key) return;
  heroRow.dataset.key = key;
  heroRow.innerHTML = list.map(p => {
    const h = heroOf(p), on = String(p.entity) === mapHero;
    return `<button type="button" class="${TEAM[p.team]}" data-entity="${p.entity}" aria-pressed="${on}" title="${esc(h.name || '')}">`
      + (h.icon ? `<img src="${esc(h.icon)}" alt="${esc(h.name || '')}">` : esc((h.name || '?').slice(0, 2))) + '</button>';
  }).join('');
}

function focusHero() { return mapHero || (S.highlight != null ? String(S.highlight) : null); }

// heat: one hero (highlighted), one team, or both; sqrt scale so a few hot cells do not wash out the rest
function drawHeat(ctx, W, H, G) {
  const focus = focusHero();
  const pick = c => focus ? String(c) === focus
                  : heatTeam === 'both' || String(teamOf(c)) === heatTeam;
  const sum = {};
  let max = 0;
  for (const [c, grid] of Object.entries(S.heat)) {
    if (!pick(c)) continue;
    for (const [cell, n] of Object.entries(grid)) max = Math.max(max, sum[cell] = (sum[cell] || 0) + n);
  }
  if (!max) return;
  const hp = focus && playerBy(focus);
  const color = hp ? teamColor(hp.team) : heatTeam === 'both' ? cssVar('--ink') : teamColor(Number(heatTeam));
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

// Structures still standing come live (S.match.structures: [team, kind, x, y] in world units), so a destroyed
// one disappears. The map asset's markers are used for the cores, and for everything until that list arrives:
// it gives each marker's top-left corner; the structure sits at its centre (cores 30% x 8%, rest 10% x 10%).
const DOT = {patron: 7, walker: 5, guardian: 5, base: 4, shrine: 4};  // half side, in canvas px
function drawObjectives(ctx, W, H) {
  const live = S.match.structures, R = S.match.map_radius || (S.assets.map && S.assets.map.radius) || 10752;
  const dot = (x, y, r, color) => {
    ctx.fillStyle = color; ctx.strokeStyle = '#021a1e'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.rect(x - r, y - r, 2 * r, 2 * r); ctx.fill(); ctx.stroke();
  };
  const objs = (S.assets.map && S.assets.map.objectives) || {};
  for (const [name, o] of Object.entries(objs)) {
    const core = name.endsWith('_core');
    if (live && !core) continue;
    const [mw, mh] = core ? [.3, .08] : [.1, .1];
    dot((o.left_relative + mw / 2) * W, (o.top_relative + mh / 2) * H, /core|titan/.test(name) ? 7 : 5,
        name.startsWith('team0') ? cssVar('--amber') : cssVar('--sapphire'));
  }
  for (const [team, kind, x, y] of live || []) {
    dot((x / (2 * R) + .5) * W, (.5 - y / (2 * R)) * H, DOT[kind] || 4, teamColor(team));
  }
}
