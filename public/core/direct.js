// Direct mode: the browser does server.py's job itself, so the page works on static hosting (GitHub Pages).
// It finds the match's broadcast, runs the live SQL queries against deadlock-api, decodes the rows and
// builds the same snapshots the server would push (see dlwp/room.py), so every panel works unchanged.
//
// The queries, per-player fields and constants come from data/live.json, written by
// `python3 -m dlwp.export` from dlwp/fields.py, dlwp/feed.py and dlwp/config.py. The decoders below are
// the browser's copy of the ones in dlwp/fields.py and dlwp/deadlock_api.py; keep them in step.
//
// Costs compared to the server: every viewer opens their own live queries (no sharing), receives every
// row before thinning (the API cannot filter live rows), and uses their own spectate quota (6/h per IP
// without a key).

const API = 'https://api.deadlock-api.com';
const HEAD_RE = /^\{"tick":(\d+),"entity_index":(\d+)/;
const STEAM_RE = /"steam_id":(\d+)/;

// ------------------------------------------------------------------ decoders (copy of dlwp/fields.py)
// Binary columns arrive as little-endian hex strings; take the first 4 bytes.
function u32(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  if (typeof v !== 'string' || v.length % 2 || !/^[0-9a-fA-F]*$/.test(v)) return null;
  let out = 0;
  for (let i = 0; i < 4; i++) out += (parseInt(v.substr(i * 2, 2), 16) || 0) * 2 ** (8 * i);
  return out;
}
const STATUE_STAT_TYPES = new Set([20, 33, 36, 46, 65, 70, 96, 104, 135, 138, 170]);
const num = (v, d = 0) => typeof v === 'number' ? v : d;
const popcount = n => n.toString(2).split('1').length - 1;

const DECODERS = {
  num, u32,
  flag: v => !!v,
  text: v => v || '',
  raw: v => v,
  // steam ids do not fit a JS number: read them from the raw row text as BigInt
  account_id: r => {
    if (!r.__steam) return 0;
    const steam = BigInt(r.__steam), base = BigInt(C.STEAM64_BASE);
    return Number(steam > base ? steam - base : steam);
  },
  items: r => (r.upgrades || []).map(u32).filter(Boolean),
  abilities: r => {
    const out = [], ids = r.ability_ids || [], info = r.ability_info || [];
    for (let i = 0; i < Math.min(ids.length, info.length); i++) {
      const id = u32(ids[i]);
      if (!id) continue;
      const bits = Math.floor((u32(info[i]) || 0) / 65536);  // upgrade bits: 1 unlocked, 3/7/15 = 1/2/3 points
      out.push({id, unlocked: bits > 0, upgrades: Math.max(0, popcount(bits) - 1)});
    }
    return out;
  },
  statbuffs: r => {
    const out = [], seen = new Set(), src = r.sb_src || [], typ = r.sb_type || [], val = r.sb_val || [];
    for (let i = 0; i < Math.min(src.length, typ.length, val.length); i++) {
      const sid = u32(src[i]), t = u32(typ[i]), v = val[i];
      if (seen.has(sid) || !STATUE_STAT_TYPES.has(t) || typeof v !== 'number' || v <= 0) continue;
      seen.add(sid);
      out.push([sid, t, Math.round(v * 10000) / 10000]);
    }
    return out;
  },
  stacks: r => {
    const out = {}, ids = r.stack_ids || [], vals = r.stack_values || [];
    for (let i = 0; i < Math.min(ids.length, vals.length); i++) { const id = u32(ids[i]); if (id) out[id] = vals[i]; }
    return out;
  },
};

let SPEC, C;

function parsePlayer(r) {
  const p = {entity: r.entity_index};
  for (const f of SPEC.fields) {
    const dec = DECODERS[f.decoder];
    p[f.key] = ['account_id', 'items', 'abilities', 'stacks', 'statbuffs'].includes(f.decoder) ? dec(r) : dec(r[f.aliases[0]]);
  }
  return p;
}

// ------------------------------------------------------------------ feed events (copy of dlwp/events.py)
function* detect(a, b) {
  const old = new Set(a.items), now = new Set(b.items);
  for (const i of b.items) if (!old.has(i)) yield ['buy', {item: i}];
  for (const i of a.items) if (!now.has(i)) yield ['sell', {item: i}];
}

// ------------------------------------------------------------------ one match (copy of dlwp/room.py)
class DirectRoom {
  constructor(matchId) {
    this.matchId = matchId;
    this.status = {phase: 'connecting', message: 'Looking for the live broadcast…'};
    this.players = {}; this.rules = {}; this.tick = 0; this.dirty = true;
    this.history = []; this.events = []; this.eventSeq = 0;
    this.pos = {}; this.pawnCtrl = {}; this.heat = {}; this.heatSamples = []; this.heatSeq = 0; this.heatPushed = 0;
    this.structs = null; this.structList = null; this.structTick = null;
    this.taken = {};
    this.winner = null;
  }

  setStatus(phase, message = '') {
    if (this.status.phase === 'ended') return;
    if (phase === 'waiting' && this.status.phase === 'live') return;
    this.status = {phase, message: String(message).replace(/\s+/g, ' ').trim().slice(0, 300)};
    this.dirty = true;
  }

  gameTime() {
    if (!Object.keys(this.rules).length || !this.tick) return null;
    return (this.tick - (this.rules.paused_ticks || 0)) / C.TICK_RATE - (this.rules.game_start || 0);
  }

  on_player_row(r) {
    const p = parsePlayer(r);
    if (!C.TEAMS.includes(p.team) || !p.hero_id) return;  // spectators / empty slots
    this.tick = Math.max(this.tick, r.tick_base || 0);
    const key = String(p.entity), prev = this.players[key];
    if (prev && prev.hero_id === p.hero_id) for (const [kind, extra] of detect(prev, p)) this.addEvent(kind, p, extra);
    this.players[key] = p;
    if (this.status.phase !== 'live') this.status = {phase: 'live', message: ''};
    this.recordHistory();
    this.dirty = true;
  }

  on_rules_row(r) {
    this.rules = {game_state: u32(r.game_state), game_start: num(r.game_start), paused_ticks: num(r.paused_ticks),
                  paused: !!r.paused};
    this.dirty = true;
    if (C.TEAMS.includes(r.winning_team)) this.declareWinner(r.winning_team);
  }

  on_pos_row(r) {
    if (typeof r.cx !== 'number' || typeof r.cy !== 'number') return;
    const x = (r.cx - C.CELL_CENTER) * C.CELL_UNITS + num(r.vx);
    const y = (r.cy - C.CELL_CENTER) * C.CELL_UNITS + num(r.vy);
    const ctrl = String((u32(r.controller) || 0) & 0x3FFF);
    const alive = num(r.life, 1) === 0;
    if (ctrl !== '16383') this.pawnCtrl[r.entity_index] = ctrl;
    if (!this.players[ctrl]) return;  // observers, or a body we cannot tie to a hero yet
    this.pos[ctrl] = [Math.round(x), Math.round(y), alive];
    const gt = this.gameTime();
    if (!alive || gt == null || gt < 0 || this.rules.paused) return;
    const R = C.MAP_RADIUS, G = C.HEAT_GRID;
    const gx = Math.floor((x + R) / (2 * R) * G), gy = Math.floor((y + R) / (2 * R) * G);
    if (gx < 0 || gx >= G || gy < 0 || gy >= G) return;
    const cell = gy * G + gx, grid = this.heat[ctrl] || (this.heat[ctrl] = {});
    grid[cell] = (grid[cell] || 0) + 1;
    this.heatSamples.push([++this.heatSeq, ctrl, cell]);
    if (this.heatSamples.length > 2000) this.heatSamples.splice(0, this.heatSamples.length - 2000);
    this.dirty = true;
  }

  on_bag_row(r) {
    const p = this.players[this.pawnCtrl[num(r.pickup_player) & 0x3FFF]];
    const v = this.players[this.pawnCtrl[num(r.victim_player) & 0x3FFF]];
    if (!p) return;
    this.addEvent('bag', p, {victim: v ? v.entity : null, souls: num(r.killfeed_gold), own: !!(v && v.team === p.team)});
    this.dirty = true;
  }

  on_kill_row(r) {
    const p = this.players[this.pawnCtrl[num(r.scorer) & 0x3FFF]];
    const v = this.players[this.pawnCtrl[num(r.victim) & 0x3FFF]];
    if (!p) return;
    this.addEvent('kill', p, {victim: v ? v.entity : null, souls: num(r.killfeed_gold)});
    this.dirty = true;
  }

  onStructOpen() { this.structList = {}; this.structTick = null; }

  // a new stream first lists the structures still standing, which replaces what we knew; later rows are changes
  on_struct_row(r) {
    const ent = r.entity_index, tick = num(r.tick);
    const up = ['create', 'update'].includes(r.delta_type) && num(r.hp) > 0 && num(r.life) === 0;
    let entry = null;
    if (up) {
      if (typeof r.cx !== 'number' || typeof r.cy !== 'number' || !C.TEAMS.includes(r.team)) return;
      entry = [r.team, r.kind, Math.round((r.cx - C.CELL_CENTER) * C.CELL_UNITS + num(r.vx)),
               Math.round((r.cy - C.CELL_CENTER) * C.CELL_UNITS + num(r.vy)), num(r.hp), num(r.maxhp)];
    }
    const opening = this.structList != null, known = opening ? this.structList : this.structs;
    if (!known) return;
    const changed = String(known[ent] || '') !== String(entry || '');
    if (entry) known[ent] = entry; else delete known[ent];
    if (opening) {
      if (this.structTick == null) this.structTick = tick;
      if (tick >= this.structTick + C.TICK_RATE) {  // a second in: the opening list is complete
        this.structs = this.structList; this.structList = null; this.dirty = true;
      }
    } else if (changed) this.dirty = true;
  }

  // damage taken per hero and source (an enemy's controller entity, 'structures' or 'other'), since we joined
  on_damage_row(r) {
    const dmg = num(r.damage);
    if (dmg <= 0) return;
    const victim = this.players[this.pawnCtrl[r.victim]];
    if (!victim) return;  // not a hero, or a body we cannot tie to a hero yet
    const by = this.players[this.pawnCtrl[r.attacker]];
    const isStruct = (this.structs && this.structs[r.attacker]) || (this.structList && this.structList[r.attacker]);
    const source = by && by.team !== victim.team ? String(by.entity) : !by && isStruct ? 'structures' : 'other';
    const row = this.taken[victim.entity] || (this.taken[victim.entity] = {});
    row[source] = (row[source] || 0) + dmg;
    this.dirty = true;
  }

  on_gameover_row(r) { if (C.TEAMS.includes(r.winning_team)) this.declareWinner(r.winning_team); }

  onBroadcastEnd() {
    this.status = {phase: 'ended', message: 'Broadcast finished'};
    this.dirty = true;
    if (this.winner == null) this.winnerFromMetadata();
  }

  async winnerFromMetadata() {
    for (const wait of [30, 120, 600]) {
      await sleep(wait * 1000);
      if (this.winner != null) return;
      try {
        const meta = await getJson(`/v1/matches/${this.matchId}/metadata`);
        const info = meta.match_info || meta;
        let w = info.winning_team;
        if (typeof w === 'string') w = {Team0: 2, Team1: 3, k_ECitadelLobbyTeam_Team0: 2, k_ECitadelLobbyTeam_Team1: 3}[w];
        else if (w === 0 || w === 1) w += 2;
        if (C.TEAMS.includes(w)) { this.declareWinner(w); return; }
      } catch { /* try again later */ }
    }
  }

  declareWinner(team) { if (this.winner == null) { this.winner = team; this.dirty = true; } }

  addEvent(type, p, extra) {
    const gt = this.gameTime();
    this.events.push({id: ++this.eventSeq, t: gt == null ? null : Math.round(gt * 10) / 10, type,
                      entity: p.entity, team: p.team, ...extra});
    if (this.events.length > C.MAX_EVENTS) this.events.splice(0, this.events.length - C.MAX_EVENTS);
  }

  recordHistory() {
    const gt = this.gameTime();
    if (gt == null || gt < 0 || this.rules.paused) return;
    const step = Math.floor(gt / C.HISTORY_STEP_S) * C.HISTORY_STEP_S;
    let last = this.history[this.history.length - 1];
    if (last && last.t >= step) { if (last.t !== step) return; }
    else { last = {t: step, players: {}}; this.history.push(last); }
    for (const [e, p] of Object.entries(this.players)) last.players[e] = SPEC.history_keys.map(k => p[k]);
  }

  snapshot(full) {
    if (!full) this.dirty = false;
    const snap = {
      match_id: this.matchId, status: this.status, tick: this.tick,
      server_time: this.tick ? this.tick / C.TICK_RATE : null,
      game_time: this.gameTime(), paused: !!this.rules.paused, winner: this.winner,
      players: Object.values(this.players).sort((a, b) => a.team - b.team || (a.slot || 0) - (b.slot || 0)),
      history: full ? this.history : this.history.slice(-2), history_full: full,
      history_fields: SPEC.history_keys, history_step: C.HISTORY_STEP_S,
      events: full ? this.events : this.events.slice(-30),
      pos: this.pos, structures: this.structs && Object.values(this.structs), damage_taken: this.taken, heat_grid: C.HEAT_GRID, map_radius: C.MAP_RADIUS,
    };
    if (full) { snap.heat = this.heat; snap.heat_seq = this.heatSeq; }
    else { snap.heat_add = this.heatSamples.filter(s => s[0] > this.heatPushed); this.heatPushed = this.heatSeq; }
    return structuredClone(snap);  // panels must not see later mutations
  }
}

// ------------------------------------------------------------------ surviving a reload
// Everything a room has accumulated lives in this page, so a reload used to start from nothing. It is kept
// in sessionStorage (this tab only, gone when the tab closes) and picked up again if it is recent. Positions
// and structures are not kept: the new streams send them again within seconds.
const KEEP = ['players', 'rules', 'tick', 'history', 'events', 'eventSeq', 'heat', 'heatSeq', 'taken', 'winner'];
const KEEP_MS = 60 * 60 * 1000;  // an hour: about as long as a long game
const roomKey = id => `dlwp.room.${id}`;
function saveRoom(room) {
  if (!Object.keys(room.players).length) return;
  try {
    sessionStorage.setItem(roomKey(room.matchId), JSON.stringify({at: Date.now(), ...Object.fromEntries(KEEP.map(k => [k, room[k]]))}));
  } catch { /* storage full or unavailable: the next reload starts fresh */ }
}
function restoreRoom(room) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(roomKey(room.matchId)));
    if (!saved || Date.now() - saved.at > KEEP_MS) return;
    for (const k of KEEP) if (saved[k] != null) room[k] = saved[k];
    room.heatPushed = room.heatSeq;
  } catch { /* ignore */ }
}

// ------------------------------------------------------------------ talking to deadlock-api
const sleep = ms => new Promise(res => setTimeout(res, ms));
let apiKey = '';
const withKey = url => apiKey ? `${url}${url.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(apiKey)}` : url;

class HttpError extends Error {
  constructor(status, body) { super(`HTTP ${status}: ${body.slice(0, 200)}`); this.status = status; this.body = body; }
}
async function getJson(path) {
  const r = await fetch(withKey(API + path));
  const body = await r.text();
  if (!r.ok) throw new HttpError(r.status, body);
  return JSON.parse(body);
}

async function resolveBroadcast(matchId) {
  try {  // free: broadcasts the API already relays
    for (const item of await getJson('/v1/matches/live/urls')) {
      if (Number(item.match_id) === matchId && item.broadcast_url) return item.broadcast_url;
    }
  } catch { /* fall through to spectate */ }
  const data = await getJson(`/v1/matches/${matchId}/live/url`);  // spectate
  return data.broadcast_url;
}

// A found broadcast URL is kept per match (and put in the address bar as &b=), so reloads, coming back
// and shared links never spend a spectate request again.
const CACHE_MS = 4 * 3600 * 1000;
const cacheKey = id => `dlwp.broadcast.${id}`;
function cachedBroadcast(matchId) {
  try {
    const c = JSON.parse(localStorage.getItem(cacheKey(matchId)));
    if (c && c.url && Date.now() - c.at < CACHE_MS) return c.url;
  } catch { /* ignore */ }
  return null;
}
function rememberBroadcast(matchId, url) {
  try { localStorage.setItem(cacheKey(matchId), JSON.stringify({url, at: Date.now()})); } catch { /* ignore */ }
  const q = new URLSearchParams(location.search);
  if (q.get('b') !== url) { q.set('b', url); history.replaceState(null, '', `?${q}`); }
}

// Bytes received per query, logged every 10 s (direct mode receives every row before thinning).
const traffic = {};
setInterval(() => {
  const parts = Object.entries(traffic).filter(([, n]) => n).map(([k, n]) => `${k} ${(n / 10240).toFixed(0)} KB/s`);
  if (parts.length) console.info(`[direct] ${parts.join(' · ')}`);
  for (const k in traffic) traffic[k] = 0;
}, 10000);

// One live SQL stream, read with fetch so HTTP errors (429, ...) are visible and the end is final.
async function runQuery(room, feed, q) {
  const lastTick = {};
  let backoff = 5;
  traffic[q.name] = 0;
  while (!feed.stopped) {
    const url = withKey(`${API}/v1/matches/demo/live/query?` +
      new URLSearchParams({query: q.sql, broadcast_url: feed.broadcastUrl}));
    try {
      const res = await fetch(url, {headers: {Accept: 'text/event-stream'}, signal: feed.abort.signal});
      if (!res.ok) {
        const body = await res.text();
        room.setStatus('error', `${q.name}: HTTP ${res.status} ${body.slice(0, 200)}`);
        if (res.status === 429) backoff = Math.max(backoff, 30);
      } else {
        backoff = 5;
        if (q.name === 'structures') room.onStructOpen();
        if (await consume(res, room, q, lastTick)) { if (q.name === 'players') room.onBroadcastEnd(); return; }
      }
    } catch (e) {
      if (feed.stopped) return;
      room.setStatus('reconnecting', `${q.name}: ${e.message}`);
    }
    await sleep(backoff * 1000);
    backoff = Math.min(backoff * 2, 60);
  }
}

// Reads SSE from a fetch response. Returns true when the API says the broadcast ended.
async function consume(res, room, q, lastTick) {
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = '', event = 'message', data = [];
  for (;;) {
    const {value, done} = await reader.read();
    if (done) return false;
    traffic[q.name] += value.byteLength;
    buf += dec.decode(value, {stream: true});
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, '');
      buf = buf.slice(nl + 1);
      if (line === '') {
        if (data.length) {
          const payload = data.join('\n');
          if (event === 'message') handleRow(room, q, lastTick, payload);
          else if (event === 'status') room.setStatus('waiting', message(payload));
          else if (event === 'error') room.setStatus('error', `${q.name}: ${message(payload)}`);
          else if (event === 'end') { reader.cancel().catch(() => {}); return true; }
        }
        event = 'message'; data = [];
      } else if (line.startsWith(':')) continue;
      else if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
  }
}

function handleRow(room, q, lastTick, payload) {
  if (q.min_ticks) {  // drop rows closer than min_ticks to the last kept one, before parsing
    const m = HEAD_RE.exec(payload);
    if (m) {
      const tick = Number(m[1]), last = lastTick[m[2]];
      if (last != null && tick - last >= 0 && tick - last < q.min_ticks) return;
      lastTick[m[2]] = tick;
    }
  }
  try {
    const row = JSON.parse(payload);
    const steam = STEAM_RE.exec(payload);
    if (steam) row.__steam = steam[1];
    room[q.handler](row);
  } catch (e) {
    console.error(`[direct] ${q.name} row`, e);
  }
}

function message(payload) {
  try { const d = JSON.parse(payload); return d.message || d.error || payload; } catch { return payload; }
}

// ------------------------------------------------------------------ entry point
// onSnapshot(m) gets the same objects server.py pushes: full first, then about once a second.
export async function startDirect(matchId, {onSnapshot, key = '', broadcastUrl = null, specUrl = 'data/live.json'}) {
  apiKey = key.trim();
  SPEC = await (await fetch(specUrl)).json();
  C = SPEC.constants;
  const room = new DirectRoom(matchId);
  restoreRoom(room);
  const save = () => saveRoom(room);
  addEventListener('pagehide', save);
  const saving = setInterval(save, 15000);  // also now and then, in case the tab is killed
  const feed = {stopped: false, abort: new AbortController(), broadcastUrl: broadcastUrl || cachedBroadcast(matchId)};
  let sentFull = false;
  const push = setInterval(() => {
    if (!sentFull) { sentFull = true; onSnapshot(room.snapshot(true)); }
    else if (room.dirty) onSnapshot(room.snapshot(false));
  }, 1000);

  (async () => {
    // failed spectate attempts count against the quota too: retry slowly
    let delay = 60;
    while (!feed.broadcastUrl && !feed.stopped) {
      try {
        feed.broadcastUrl = await resolveBroadcast(matchId);
        if (!feed.broadcastUrl) room.setStatus('waiting', `No broadcast for this match yet. Retrying in ${delay}s`);
      } catch (e) {
        if (e.status === 429) {  // quota used up: wait exactly as told
          try { delay = Math.max(15, Number(JSON.parse(e.body).error.next_request_in) + 5) || 600; } catch { delay = 600; }
          room.setStatus('waiting', `deadlock-api's spectate limit for your network is used up (6 per hour without an API key). Next try in ${delay}s`);
        } else if (e.status === 400 || e.status === 404) {  // finished, not started or wrong ID: retrying will not help
          room.setStatus('error', `This match is not live (${message(e.body)}). Check the ID, or pick a match that is being played right now.`);
          return;
        } else {
          room.setStatus('waiting', `Could not get the broadcast (${e.status ? message(e.body) : e.message}). Retrying in ${delay}s`);
        }
      }
      if (feed.broadcastUrl) break;
      await sleep(delay * 1000);
      delay = Math.min(delay * 2, 600);
    }
    if (feed.stopped) return;
    rememberBroadcast(matchId, feed.broadcastUrl);
    room.setStatus('connecting', 'Connecting to the live broadcast…');
    for (const q of SPEC.queries) runQuery(room, feed, q);
  })();

  return () => {
    feed.stopped = true; feed.abort.abort(); clearInterval(push); clearInterval(saving);
    removeEventListener('pagehide', save);
  };
}
