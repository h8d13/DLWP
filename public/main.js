/* DLWP live match stats. Data comes from server.py over SSE, or on a static host from deadlock-api
   directly (core/direct.js); ?m=<id> picks the match, &b=<url> gives a known broadcast URL.
   All paths are relative so the page also works from a sub-folder.

   Every display is a module in panels/, loaded from its slot in index.html:
     <div data-panel="feed"></div>   ->   panels/feed.js (+ panels/feed.css if the module sets css: true)
   A panel module's default export: {className?, html?, css?, mount(el)}
     - html:  markup put inside the slot
     - mount: grab elements from el, then listen('match' | 'tick' | 'highlight' | 'pin', fn) (see core/state.js) */
import {$, $$, TEAM, TEAM_NAME, TEAMS, esc, fmtClock, toast, loadCss} from './core/util.js';
import {S, emit, applyMatch} from './core/state.js';

// Load and mount the panel for every slot on the page. One broken panel does not stop the others.
async function mountPanels() {
  await Promise.all($$('[data-panel]').map(async el => {
    const id = el.dataset.panel;
    try {
      const panel = (await import(`./panels/${id}.js`)).default;
      if (panel.className) el.classList.add(...panel.className.split(/\s+/));
      if (panel.html) el.innerHTML = panel.html;
      const css = panel.css ? loadCss(new URL(`./panels/${id}.css`, import.meta.url).href) : null;
      panel.mount(el);
      await css;
    } catch (e) {
      console.error(`panel "${id}" failed to load`, e);
      toast(`Could not load the ${id} panel`);
    }
  }));
}

const PHASE_LABEL = {live: 'Live', waiting: 'Waiting', connecting: 'Connecting', reconnecting: 'Reconnecting',
                     error: 'Error', ended: 'Ended', idle: 'Idle'};
function renderStatus() {
  const m = S.match;
  const st = (m && m.status) || {phase: 'connecting', message: ''};
  $('#statusPill').className = 'pill ' + st.phase;
  $('#statusText').textContent = m && m.winner ? `${TEAM_NAME[m.winner]} won` : PHASE_LABEL[st.phase] || st.phase;
  $('#statusMsg').textContent = st.phase === 'live' ? '' : st.message || '';
  const delay = (m && m.delay) || 0;
  $('#delayTag').classList.toggle('hidden', !delay);
  $('#delayTag').textContent = delay ? `Delayed ${fmtClock(delay)}` : '';
}

function onMatch(m) {
  applyMatch(m);
  renderStatus();
  emit('match', m);
}

const KEY_STORE = 'dlwp.apiKey';

async function connect(id, direct) {
  $('#matchLabel').textContent = `Match ${id}`;
  document.title = `DLWP · Match ${id}`;
  $('#statusPill').classList.remove('hidden');
  renderStatus();
  await mountPanels();
  $('#match').classList.remove('hidden');
  if (direct) {
    const {startDirect} = await import('./core/direct.js');
    startDirect(id, {onSnapshot: onMatch, key: localStorage.getItem(KEY_STORE) || '',
                     broadcastUrl: new URLSearchParams(location.search).get('b')});
    return;
  }
  const es = new EventSource(`api/rooms/${id}/events`);
  es.addEventListener('match', e => onMatch(JSON.parse(e.data)));
  es.onerror = () => {
    if (!S.match) return;
    S.match.status = {phase: 'reconnecting', message: 'Lost connection to the server, retrying…'};
    renderStatus();
  };
}

$('#matchForm').addEventListener('submit', e => {
  e.preventDefault();
  const id = Number($('#matchInput').value.trim());
  if (id > 0) location.href = `?m=${id}`;
});

// optional deadlock-api key for direct mode, kept in this browser only
const keyInput = $('#apiKey');
keyInput.value = localStorage.getItem(KEY_STORE) || '';
keyInput.addEventListener('change', () => {
  const v = keyInput.value.trim();
  if (v) localStorage.setItem(KEY_STORE, v); else localStorage.removeItem(KEY_STORE);
  toast(v ? 'API key saved in this browser' : 'API key removed');
});

// Landing: the matches this server follows right now (GET api/rooms). A static host has no list.
const PLAYING_REFRESH_MS = 15000;
async function showPlaying(direct) {
  const el = $('#playing');
  if (direct) {
    el.innerHTML = '<p class="faint">Matches followed by a DLWP server show up here.</p>';
    return;
  }
  const rooms = await fetch('api/rooms').then(r => r.ok ? r.json() : null).catch(() => null);
  if (!rooms) el.innerHTML = '<p class="faint">Could not load the list of matches.</p>';
  else if (!rooms.length) el.innerHTML = '<p class="faint">No match is being followed right now. Open one with its ID.</p>';
  else el.innerHTML = rooms.map(r => `
    <a class="playing-card" href="?m=${r.match_id}">
      <div class="head">
        <span class="pill ${esc(r.phase)}"><span class="dot"></span>${esc(PHASE_LABEL[r.phase] || r.phase)}</span>
        <b class="num">Match ${r.match_id}</b><span class="spacer"></span>
        <span class="num">${fmtClock(r.game_time)}</span>
        <span class="faint">${r.viewers} watching</span>
      </div>
      ${TEAMS.map(t => `<div class="lineup ${TEAM[t]}" title="${TEAM_NAME[t]}">${(r.heroes[t] || []).map(id => {
        const h = S.assets.heroes[id];
        return h && h.icon ? `<img src="${esc(h.icon)}" alt="${esc(h.name)}" title="${esc(h.name)}">` : '';
      }).join('')}</div>`).join('')}
    </a>`).join('');
  setTimeout(() => showPlaying(direct), PLAYING_REFRESH_MS);
}

async function boot() {
  // server.py answers api/assets; a static host does not, so the page talks to deadlock-api itself
  let assets = await fetch('api/assets').then(r => r.ok ? r.json() : null).catch(() => null);
  const direct = !assets;
  if (direct) assets = await fetch('data/assets.json').then(r => r.ok ? r.json() : null).catch(() => null);
  if (assets) { S.assets = assets; if (S.match) emit('match', S.match); }
  else toast('Could not load hero/item names');
  $('#keyRow').classList.toggle('hidden', !direct);
  const matchId = Number(new URLSearchParams(location.search).get('m')) || null;
  if (matchId) connect(matchId, direct);
  else {
    $('#landing').classList.remove('hidden');
    showPlaying(direct);
  }
}
boot();
setInterval(() => emit('tick'), 250);
