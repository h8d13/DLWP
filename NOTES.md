# Technical notes

## CSS:

Use similar to https://hackathon.dlns.gg/

## Queries:

All live data comes from `GET /v1/matches/demo/live/query?broadcast_url=...&query=<SQL>` (SSE: `message` = one row, `status`, `error`, `end`). Schema: `GET /v1/matches/demo/schema?match_id=...`. The async `POST /v1/matches/demo/query` runs the same SQL on finished demos, handy for checking queries.

- Column names are case sensitive: double-quote them (`"m_iszPlayerName"`).
- **No `WHERE` on live queries**: filtered rows buffer for minutes before anything is sent; unfiltered rows stream right away. Thin rows in our server instead.
- `CCitadelPlayerController` emits a row **every tick** (64/s per player, ~1500 rows/s for the table). A new stream first replays a backlog faster than real time, then follows live in ~3 s fragments.
- `CCitadelGameRulesProxy` (`m_pGameRules__*`) only emits on change: never sample it. `CCitadelGameRules` has no rows.
- Binary columns come as little-endian hex strings: item/ability ids = first 4 bytes (`"5d8f94d800000000"` -> `0xd8948f5d`). Same for `m_unLobbyPlayerSlot`, `m_eGameState`.
- Items: `m_PlayerDataGlobal__m_vecUpgrades` -> ids matching `/v1/assets/items` `id`.
- Abilities: `..._m_vecAbilityUpgradeState__m_ItemID` + `..._m_nUpgradeInfo`; `info >> 16` is 1/3/7/15 = unlocked + 0/1/2/3 upgrades.
- Stacks: `m_PlayerDataGlobal__m_vecBonusCounterAbilities` + `..._m_vecBonusCounterValues` (items and abilities).
- Time: `tick` is the demo tick; `m_nTickBase` is the server tick (demo tick + ~4433). Server time = `m_nTickBase / 64`, the base for `m_flUltimateCooldownEnd`, `m_flRespawnTime`, `m_flGameStartTime`.
- Game clock = `(tick_base - m_nTotalPausedTicks) / 64 - m_flGameStartTime`.
- Structures: `CNPC_TrooperBoss` (guardians), `CNPC_Boss_Tier2` (walkers), `CNPC_BarrackBoss` (base guardians, two per lane), `CCitadel_Destroyable_Building` (shrines, no `m_lifeState`), `CNPC_Boss_Tier3` (patron). `UNION ALL` streams live. A new stream sends one `create` row per entity that still exists, once (finished demos repeat them every 3840 ticks); after that a quiet structure sends nothing. Dying = `m_iHealth` 0 and `m_lifeState` 1. `ObjectiveMaskEvent` / `BossKilledEvent` only fire on a kill, so they cannot give the state when joining mid-match.
- Damage taken: no running total exists (`m_iGuidedBotMatchDamageTaken` stays 0). `DamageEvent` has every hit (`damage`, `entindex_victim`, `entindex_attacker`; heroes by pawn index) and streams live; hero-to-hero sums match `m_iHeroDamage` within ~2%. Only from when the stream starts.
- Kills: `HeroKilledEvent` streams live; `killfeed_gold` is the souls the kill paid out, `entindex_scorer` / `entindex_victim` are pawn indexes (`entindex_attacker` can be a trooper or ability entity). Only from when the stream starts.
- Teams: 2 = Amber, 3 = Sapphire. Winner: `GameOverEvent.winning_team` or proxy `m_iWinningTeam`.
- Broadcast URL from your own client: with `-condebug`, Deadlock's `console.log` logs `Playing Broadcast (http://dist1-ord1.steamcontent.com/tv/<match_id>_<token>)` after `k_EMsgClientToGCSpectateLobby`. 
- `/v1/matches/live/urls` is free; `/v1/matches/{id}/live/url` spectates (6/h per IP without key, cached 1 h).

## Code layout

Server (`server.py` is the entry point, the rest is in `dlwp/`):

- `fields.py`: every per-player stat, declared once. The live SQL, the player dict the browser gets (`p.<key>`) and the history (`history=True`) are built from `PLAYER_FIELDS`.
- `events.py`: feed event detectors, `(before, after) -> (type, extra)`, listed in `DETECTORS`.
- `feed.py`: broadcast lookup and `QUERIES` (name, SQL, Room handler, row thinning).
- `room.py`: one match's state, snapshots, push loop, saving to `data/matches/<id>.json` (`SAVED`) and evicting idle rooms. `Room.marks` holds the last demo tick each query handled: a reconnect or restart replays a backlog, and rows up to the mark are skipped so damage, heat and events are not counted twice (structures excepted, see `REPLAYED_IN_FULL`). A registered (`pinned`) match is followed without viewers until it ends. `deadlock_api.py`: requests, decoding, `LiveQuery`. `assets.py`, `http.py`, `config.py`.

Browser (`public/`): `main.js` loads `panels/<id>.js` (+ `.css` with `css: true`) for each `<div data-panel="<id>">` in `index.html`.

- `core/util.js`: DOM, formatting, team constants, `panelHead`, `segHtml`/`segButtons`, `loadCss`
- `core/state.js`: shared state `S`, lookups (`players`, `heroOf`, `itemOf`, `teamSum`, `teamTotals`), clock, event bus (`listen`/`emit`: `match`, `tick`, `highlight`, `pin`). History rows are `{t, players: {entity: {net_worth, kills, ...}}}`.
- `core/chart.js`: SVG axes, crosshair, throttled redraw
- `components/`: hero card (opened from the HUD) and item/ability tooltip (`bindItemTips(container)`)

Recipes:

- New stat: one line in `dlwp/fields.py`, then use `p.<key>` in any panel (e.g. a `versusTile` in `panels/tiles.js`, a column in `panels/scoreboard.js`). Add `history=True` to chart it.
- New feed event: a detector in `dlwp/events.py` + a line in `EVENTS` in `panels/feed.js`.
- New display: `panels/<id>.js` + a slot in `index.html`. Remove one: delete its slot.
- Small lists where most tweaks go: `TILES`, `COLS`, `EVENTS`/`FILTERS`, `ROWS` (builds), `STAT_ROWS` (hero card).
