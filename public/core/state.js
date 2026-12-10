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

// History rows are {t, players: {entity: {net_worth, kills, ...}}}: every field marked history=True in
// dlwp/fields.py, sampled every history_step game seconds.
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
// seconds since the last 1 Hz update, so clocks tick smoothly in between; capped if updates stall
const drift = () => running() ? Math.min(5, (Date.now() - S.receivedAt) / 1000) : 0;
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
function nameHistory(row, keys) {
  const players = {};
  for (const [e, v] of Object.entries(row.players)) {
    players[e] = Array.isArray(v) ? Object.fromEntries(keys.map((k, i) => [k, v[i]])) : v;
  }
  return {t: row.t, players};
}

export function applyMatch(m) {
  countStatues(m.players || [], m.game_time);
  S.match = m;
  if (S.startT == null && m.game_time != null && m.game_time >= 0) {
    const step = m.history_step || 10;
    S.startT = Math.floor(m.game_time / step) * step;
  }
  S.receivedAt = Date.now();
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
