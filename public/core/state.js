// Shared match state, game-data lookups and a tiny event bus.
//
// Events every display can listen to:
//   'match'     (m)  a server update was merged into S (m is the raw update)
//   'tick'           every 250 ms, for clocks and cooldowns
//   'highlight'      S.highlight changed (a hero is hovered in the HUD or the scoreboard)
//   'pin'            S.pinned changed (a hero card was pinned or closed)

import {countStatues} from './statues.js';

export const S = {
  assets: {heroes: {}, items: {}},
  match: null, receivedAt: 0,
  history: [], events: [],
  heat: {}, heatSeq: 0,
  startT: null,     // game time (history step) at which this viewer started watching
  hover: null,      // entity whose hero card is open
  pinned: null,     // entity whose hero card is pinned
  highlight: null,  // entity to emphasise in charts and the map
};

const handlers = {};
export const listen = (evt, fn) => { (handlers[evt] ||= []).push(fn); };
export const emit = (evt, ...args) => { for (const fn of handlers[evt] || []) fn(...args); };

export function setHighlight(entity) {
  entity = entity == null ? null : String(entity);
  if (entity === S.highlight) return;
  S.highlight = entity;
  emit('highlight');
}

export const players = () => (S.match && S.match.players) || [];
export const playerBy = entity => players().find(p => String(p.entity) === String(entity));
export const teamOf = entity => { const p = playerBy(entity); return p ? p.team : null; };
export const heroOf = p => S.assets.heroes[p.hero_id] || {name: `Hero ${p.hero_id}`};
export const itemOf = id => S.assets.items[id];
export const teamSum = (team, f) => players().filter(p => p.team === team)
  .reduce((acc, p) => acc + (typeof f === 'function' ? f(p) : p[f]), 0);

// Team totals of one field in one history row.
export function teamTotals(row, key = 'net_worth') {
  let a = 0, s = 0;
  for (const [e, v] of Object.entries(row.players)) {
    const tm = teamOf(e);
    if (tm === 2) a += v[key] || 0; else if (tm === 3) s += v[key] || 0;
  }
  return {a, s};
}

// History the charts show: from the moment this viewer started watching, not from whenever the server
// joined the match (that made the first minutes of a chart look flat).
export const chartHistory = () => S.startT == null ? [] : S.history.filter(r => r.t >= S.startT);

export function running() {
  const m = S.match;
  return m && m.status && m.status.phase === 'live' && !m.paused && m.winner == null;
}
// Clocks run on the browser's clock between updates. The broadcast arrives in bursts of a few seconds, so an
// update's times are often behind what the clock already shows (taken halfway through a burst, or a late
// burst): following each update made the clock jump back, then forward. So the clock keeps its lead over an
// update that is behind, and only resyncs to one that is ahead or more than RESYNC_S behind (rewind, new stream).
const RESYNC_S = 6;
let lead = 0;  // seconds the clock was ahead of the current update when it arrived
function syncClock(m, prev, prevReceivedAt) {
  const prevLead = lead;
  lead = 0;
  const live = x => x.status && x.status.phase === 'live' && !x.paused && x.winner == null && x.server_time != null;
  if (!prev || !live(prev) || !live(m)) return;
  const shown = prev.server_time + prevLead + Math.min(5, (Date.now() - prevReceivedAt) / 1000);  // on the clock right now
  const ahead = shown - m.server_time;
  if (ahead > 0 && ahead <= RESYNC_S) lead = ahead;
}
// seconds to add to the current update's times; stops advancing 5 s after the last update if they stall
const drift = () => running() ? lead + Math.min(5, (Date.now() - S.receivedAt) / 1000) : 0;
export function serverNow() {
  const m = S.match;
  return !m || m.server_time == null ? null : m.server_time + drift();
}
export function gameNow() {
  const m = S.match;
  return !m || m.game_time == null ? null : m.game_time + drift();
}
// game minutes for per-minute rates, 0 in the first minute
export const gameMinutes = () => { const gt = gameNow(); return gt && gt > 60 ? gt / 60 : 0; };

export function ultState(p, now = serverNow()) {
  if (!p.ult_trained) return {cls: 'locked', text: '', title: 'Ultimate not unlocked'};
  const left = now == null ? 0 : p.ult_cd_end - now;
  if (left > 0.5) return {cls: 'cd', text: Math.ceil(left), title: `Ultimate ready in ${Math.ceil(left)}s`};
  return {cls: 'ready', text: '', title: 'Ultimate ready'};
}

// The server sends history values as arrays in the order of m.history_fields; name them once here.
// Rows become {t, players: {entity: {net_worth, kills, ...}}}: the history=True fields of dlwp/fields.py.
function nameHistory(row, keys) {
  const players = {};
  for (const [e, v] of Object.entries(row.players)) {
    players[e] = Array.isArray(v) ? Object.fromEntries(keys.map((k, i) => [k, v[i]])) : v;
  }
  return {t: row.t, players};
}

export function applyMatch(m) {
  countStatues(m.players || [], m.game_time);
  const prev = S.match, prevReceivedAt = S.receivedAt;
  S.match = m;
  syncClock(m, prev, prevReceivedAt);
  S.receivedAt = Date.now();
  if (S.startT == null && m.game_time != null && m.game_time >= 0) {
    const step = m.history_step || 10, key = `dlwp.start.${m.match_id}`;
    let kept = null;  // kept per tab, so a reload does not move the start of the charts
    try { kept = JSON.parse(sessionStorage.getItem(key)); } catch { /* ignore */ }
    S.startT = typeof kept === 'number' ? kept : Math.floor(m.game_time / step) * step;
    try { sessionStorage.setItem(key, JSON.stringify(S.startT)); } catch { /* ignore */ }
  }
  const history = (m.history || []).map(row => nameHistory(row, m.history_fields || []));
  if (m.history_full) S.history = history;
  else for (const row of history) {
    const i = S.history.findIndex(r => r.t === row.t);
    if (i >= 0) S.history[i] = row; else S.history.push(row);
  }
  if (m.history_full) S.events = m.events || [];
  else for (const ev of m.events || []) if (!S.events.length || ev.id > S.events[S.events.length - 1].id) S.events.push(ev);
  if (m.heat) { S.heat = m.heat; S.heatSeq = m.heat_seq || 0; }
  for (const [seq, ctrl, cell] of m.heat_add || []) {
    if (seq <= S.heatSeq) continue;
    const g = S.heat[ctrl] || (S.heat[ctrl] = {});
    g[cell] = (g[cell] || 0) + 1;
    S.heatSeq = seq;
  }
}
