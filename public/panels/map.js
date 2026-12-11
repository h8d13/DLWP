// Minimap: time-spent heatmap (both teams, one team, or one hero picked below the map / hovered elsewhere) and objectives.
import {$, esc, TEAM, TEAM_NAME, cssVar, teamColor, fmtInt, panelHead, segHtml, segButtons} from '../core/util.js';
import {S, listen, players, playerBy, teamOf, heroOf} from '../core/state.js';

let root, canvas, heroRow, tip, heatTeam = 'both', mapHero = null;
let dots = [], pointer = null;  // structures drawn (canvas px) and where the mouse is, for the health tooltip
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
    tip = document.createElement('div');
    tip.className = 'map-tip hidden';
    tip.setAttribute('role', 'tooltip');
    document.body.appendChild(tip);
    canvas.addEventListener('mousemove', e => { pointer = e; showTip(); });
    canvas.addEventListener('mouseleave', () => { pointer = null; showTip(); });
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
  showTip();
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

// Structures still standing come live (S.match.structures: [team, kind, x, y, hp, max hp], world units), so a destroyed
// one disappears. Until that list arrives the map asset's markers are shown: it gives each marker's top-left
// corner and the structure sits at the centre of a 10% x 10% box. Its "core" markers are the spawns: not drawn.
const DOT = {patron: 7, walker: 5, guardian: 5, base: 4, shrine: 4};  // half side, in canvas px
function drawObjectives(ctx, W, H) {
  dots = [];
  const live = S.match.structures, R = S.match.map_radius || (S.assets.map && S.assets.map.radius) || 10752;
  const dot = (x, y, r, color) => {
    ctx.fillStyle = color; ctx.strokeStyle = '#021a1e'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.rect(x - r, y - r, 2 * r, 2 * r); ctx.fill(); ctx.stroke();
  };
  const objs = (S.assets.map && S.assets.map.objectives) || {};
  for (const [name, o] of Object.entries(objs)) {
    if (live || name.endsWith('_core')) continue;
    dot((o.left_relative + .05) * W, (o.top_relative + .05) * H, name.endsWith('_titan') ? 7 : 5,
        name.startsWith('team0') ? cssVar('--amber') : cssVar('--sapphire'));
  }
  for (const [team, kind, x, y, hp, max] of live || []) {
    const d = {x: (x / (2 * R) + .5) * W, y: (.5 - y / (2 * R)) * H, r: DOT[kind] || 4, team, kind, hp, max};
    dot(d.x, d.y, d.r, teamColor(team));
    dots.push(d);
  }
}

// health of the structure under the mouse; refreshed with every update while the mouse stays on it
const STRUCTURE = {
  guardian: ['Lane Guardian', 'The first objective of the lane. Laser, melee and an area slam.'],
  walker: ['Walker', 'The second objective of the lane. The team that destroys it gains an extra slot.'],
  base: ['Base Guardian', 'Two guard each base entrance. Once both are down, the attackers\' zipline in that lane gets much faster.'],
  shrine: ['Shrine', 'Both must be destroyed to weaken the Patron.'],
  patron: ['Patron', 'Weakened once both Shrines are down. Killing it wins the game.'],
};
function showTip() {
  let d = null;
  if (pointer) {
    const b = canvas.getBoundingClientRect(), k = canvas.width / b.width;
    const px = (pointer.clientX - b.left) * k, py = (pointer.clientY - b.top) * k;
    let best = Infinity;
    for (const c of dots) {  // nearest dot within a few px of its edge
      const dist = Math.max(Math.abs(c.x - px), Math.abs(c.y - py));
      if (dist <= c.r + 5 && dist < best) { best = dist; d = c; }
    }
  }
  tip.classList.toggle('hidden', !d);
  canvas.style.cursor = d ? 'help' : '';
  if (!d) return;
  const [name, text] = STRUCTURE[d.kind] || [d.kind, ''];
  const pct = d.max > 0 ? Math.max(0, Math.min(100, d.hp / d.max * 100)) : null;
  tip.className = `map-tip ${TEAM[d.team]}`;
  tip.innerHTML = `<b>${esc(name)}</b> <span class="faint">${esc(TEAM_NAME[d.team] || '')}</span>`
    + (d.hp == null ? '' : `<div class="num">${fmtInt(d.hp)}${d.max > 0 ? ` / ${fmtInt(d.max)} HP · ${Math.round(pct)}%` : ' HP'}</div>`)
    + (pct == null ? '' : `<div class="map-hp"><i style="width:${pct}%"></i></div>`)
    + (text ? `<p>${esc(text)}</p>` : '');
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let left = pointer.clientX + 14;
  if (left + w > innerWidth - 8) left = pointer.clientX - w - 14;
  tip.style.left = Math.max(8, left) + 'px';
  tip.style.top = Math.min(Math.max(8, pointer.clientY + 14), innerHeight - h - 8) + 'px';
}
