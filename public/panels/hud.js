// HUD: one chip per hero (portrait, level, ult, respawn, health, souls, K/D/A), team kills, clock, souls lead.
// Hover or click a chip to open the hero card.
import {$, $$, fmtK, fmtInt, fmtClock, TEAM, TEAMS} from '../core/util.js';
import {S, listen, players, heroOf, teamSum, serverNow, gameNow, ultState} from '../core/state.js';
import {showCard, scheduleHide, hideCard, togglePin} from '../components/hero-card.js';

let root;

export default {
  className: 'hud',
  css: true,
  html: `
    <div class="hud-team amber" data-team="2"></div>
    <div class="hud-center"><div>
      <div class="hud-score"><i class="team-logo amber" title="Amber · the Hidden King"></i><span class="amber num" data-kills="2">0</span><span class="hud-clock num">--:--</span><span class="sapphire num" data-kills="3">0</span><i class="team-logo sapphire" title="Sapphire · the Archmother"></i></div>
      <div class="hud-lead num"></div>
    </div></div>
    <div class="hud-team sapphire" data-team="3"></div>`,
  mount(el) {
    root = el;
    root.setAttribute('aria-label', 'Heroes · hover for items and abilities');
    listen('match', render);
    listen('tick', tick);
    listen('pin', () => $$('.chip', root).forEach(c => c.classList.toggle('pinned', c.dataset.entity === S.pinned)));
  },
};

const LOW_HP = 0.3;       // health share under which a hero shows as low (red bar, critical portrait)
const GLOAT_STREAK = 3;  // kill streak for the gloat portrait: the game client's citadel_kill_streak_min

function makeChip(p) {
  const chip = document.createElement('div');
  chip.className = `chip ${TEAM[p.team]}`;
  chip.tabIndex = 0;
  chip.dataset.entity = p.entity;
  chip.innerHTML = `<div class="portrait"><img alt=""><span class="lvl num"></span><span class="ult num"></span><span class="dead num hidden"></span></div>
    <div class="hp" aria-hidden="true"><span></span></div>
    <div class="souls num"></div><div class="bank num"></div><div class="kda num"></div>`;
  const pinnedHere = () => S.pinned === String(p.entity);
  chip.addEventListener('mouseenter', () => showCard(p.entity, chip));
  chip.addEventListener('focus', () => showCard(p.entity, chip));
  chip.addEventListener('mouseleave', () => { if (!pinnedHere()) scheduleHide(); });
  chip.addEventListener('blur', () => { if (!pinnedHere()) hideCard(); });
  chip.addEventListener('click', () => togglePin(p.entity, chip));
  chip.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); togglePin(p.entity, chip); } });
  return chip;
}

function render() {
  const all = players();
  for (const team of TEAMS) {
    const box = $(`.hud-team[data-team="${team}"]`, root);
    const list = all.filter(p => p.team === team);
    // keep chip elements stable so hover/focus survives updates
    const want = list.map(p => String(p.entity));
    $$('.chip', box).forEach(c => { if (!want.includes(c.dataset.entity)) c.remove(); });
    list.forEach((p, i) => {
      const chip = $(`.chip[data-entity="${p.entity}"]`, box) || makeChip(p);
      if (box.children[i] !== chip) box.insertBefore(chip, box.children[i] || null);
      const h = heroOf(p);
      const img = $('img', chip);
      // in-game top bar portraits: the hero card, its "critical" version at low health, "gloat" on a kill streak
      const low = p.alive && p.health_max > 0 && p.health / p.health_max < LOW_HP;
      const gloat = p.alive && (p.streak || 0) >= GLOAT_STREAK;
      const src = (low && h.critical) || (gloat && h.gloat) || h.card || h.icon;
      if (src && img.getAttribute('src') !== src) img.src = src;
      img.alt = h.name;
      chip.setAttribute('aria-label', `${h.name}, ${p.name}`);
      $('.lvl', chip).textContent = p.level;
      $('.souls', chip).textContent = fmtK(p.net_worth);
      const bank = $('.bank', chip);
      bank.textContent = `${fmtK(p.gold || 0)} unspent`;
      bank.title = `${fmtInt(p.gold)} souls not spent yet`;
      $('.hp span', chip).style.width = (p.health_max ? Math.max(0, Math.min(1, p.health / p.health_max)) * 100 : 0) + '%';
      chip.classList.toggle('low-hp', low);
      chip.classList.toggle('streak', gloat);
      $('.kda', chip).textContent = `${p.kills}/${p.deaths}/${p.assists}`;
      chip.classList.toggle('pinned', S.pinned === String(p.entity));
    });
    $(`[data-kills="${team}"]`, root).textContent = teamSum(team, 'kills');
  }
  const amber = teamSum(2, 'net_worth'), sapphire = teamSum(3, 'net_worth'), lead = amber - sapphire;
  // percentage the way the game shows it: the gap as a share of the leading team's souls (5k vs 4k = 20%)
  const pct = Math.abs(lead) / Math.max(amber, sapphire, 1) * 100;
  // shown under the leading team's kill count (left = Amber, right = Sapphire)
  const side = t => all.length && lead !== 0 && (lead > 0) === (t === 2)
    ? `<b title="${fmtInt(Math.abs(lead))} more souls than the other team" style="color:var(--${t === 2 ? 'amber' : 'sapphire'})">+${pct.toFixed(1)}%</b>` : '';
  $('.hud-lead', root).innerHTML = `<span>${side(2)}</span><span>${side(3)}</span>`;
  tick();
}

// every 250 ms: clock, ult cooldowns, respawn timers
function tick() {
  $('.hud-clock', root).textContent = fmtClock(gameNow());
  const now = serverNow();
  for (const p of players()) {
    const chip = $(`.chip[data-entity="${p.entity}"]`, root);
    if (!chip) continue;
    const u = ultState(p, now);
    const ult = $('.ult', chip);
    ult.className = 'ult num ' + u.cls;
    ult.textContent = u.text;
    ult.title = u.title;
    const dead = $('.dead', chip);
    chip.classList.toggle('is-dead', !p.alive);
    dead.classList.toggle('hidden', p.alive);
    if (!p.alive) {
      const left = now != null && p.respawn_time ? Math.ceil(p.respawn_time - now) : null;
      dead.textContent = left != null && left > 0 ? left : '';
    }
  }
}
