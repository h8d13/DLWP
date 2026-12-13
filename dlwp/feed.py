"""MatchFeed: finds a match's broadcast URL, then runs one LiveQuery per entry in QUERIES."""

import collections
import contextlib
import json
import threading
import time
import traceback
import urllib.error

from .deadlock_api import LiveQuery, http_json
from .fields import players_sql

# The proxy only emits a row when something changes: do not sample it.
RULES_SQL = """SELECT tick,
 "m_pGameRules__m_eGameState" AS game_state,
 "m_pGameRules__m_flGameStartTime" AS game_start,
 "m_pGameRules__m_nTotalPausedTicks" AS paused_ticks,
 "m_pGameRules__m_bGamePaused" AS paused,
 "m_pGameRules__m_iWinningTeam" AS winning_team
FROM CCitadelGameRulesProxy"""

GAMEOVER_SQL = 'SELECT tick, winning_team FROM GameOverEvent'

# Hero bodies, for the minimap and heatmap. One row per tick: thinned like the controllers.
# m_hController links the body to its CCitadelPlayerController (entity index = low 14 bits of the
# handle; 0xFFFFFF = none, e.g. observers).
POS_SQL = """SELECT tick, entity_index, "m_iTeamNum" AS team, "m_hController" AS controller,
 "m_lifeState" AS life,
 "CBodyComponent__m_cellX" AS cx, "CBodyComponent__m_cellY" AS cy,
 "CBodyComponent__m_vecX" AS vx, "CBodyComponent__m_vecY" AS vy
FROM CCitadelPlayerPawn"""

# soul bag picked up after a death; both players are pawn handles (low 14 bits = pawn entity)
BAGS_SQL = "SELECT tick, pickup_player, victim_player, killfeed_gold FROM SoulBagPickupEvent"

# hero kills and the souls the kill paid out (killfeed_gold); scorer and victim are pawn entities
KILLS_SQL = "SELECT tick, entindex_scorer AS scorer, entindex_victim AS victim, killfeed_gold FROM HeroKilledEvent"

# Structures for the minimap, all in one stream. It opens with a "create" row for each structure still
# standing (within a tick of each other), then only sends changes: a quiet structure sends nothing, so
# these rows are never thinned. CCitadel_Destroyable_Building (shrines) has no m_lifeState.
STRUCT_TABLES = [("guardian", "CNPC_TrooperBoss"), ("walker", "CNPC_Boss_Tier2"), ("base", "CNPC_BarrackBoss"),
                 ("shrine", "CCitadel_Destroyable_Building"), ("patron", "CNPC_Boss_Tier3")]
STRUCT_SQL = "\nUNION ALL ".join(
    f"""SELECT tick, entity_index, delta_type, '{kind}' AS kind, "m_iTeamNum" AS team, "m_iHealth" AS hp,
 "m_iMaxHealth" AS maxhp, {'0' if kind == 'shrine' else '"m_lifeState"'} AS life,
 "CBodyComponent__m_cellX" AS cx, "CBodyComponent__m_cellY" AS cy,
 "CBodyComponent__m_vecX" AS vx, "CBodyComponent__m_vecY" AS vy
FROM {table}""" for kind, table in STRUCT_TABLES)

# Every hit. Victim and attacker are entity indexes (a hero's is its pawn). There is no running "damage
# taken" total in the player data, so it is summed from these, starting when we join.
DAMAGE_SQL = "SELECT tick, damage, entindex_victim AS victim, entindex_attacker AS attacker FROM DamageEvent"

# (name, SQL, Room method that receives each row, min ticks between rows per entity)
QUERIES = [
    ("players", players_sql(), "on_player_row", 32),    # at most one row per player every 0.5 s
    ("rules", RULES_SQL, "on_rules_row", 0),
    ("gameover", GAMEOVER_SQL, "on_gameover_row", 0),
    ("positions", POS_SQL, "on_pos_row", 64),           # one position per hero per second
    ("bags", BAGS_SQL, "on_bag_row", 0),
    ("kills", KILLS_SQL, "on_kill_row", 0),
    ("structures", STRUCT_SQL, "on_struct_row", 0),
    ("damage", DAMAGE_SQL, "on_damage_row", 0),
]

# A new structures stream opens with the list still standing, which replaces what we knew: never skip it.
# Every other stream skips the rows it replays: up to the last tick received after a reconnect, up to the
# last tick handled (Room.marks, saved) after a restart.
REPLAYED_IN_FULL = {"structures"}


class MatchFeed(threading.Thread):
    """Resolves the broadcast URL, runs the live queries, hands rows to the Room.

    Every row goes through one queue and reaches the Room once it is Room.delay_s() old, so an operator can hold
    the stats back to match a delayed stream. Ends and stream openings go through the queue too, in order."""

    def __init__(self, room):
        super().__init__(daemon=True, name=f"feed-{room.match_id}")
        self.room = room
        self.match_id = room.match_id
        self.stopped = threading.Event()
        self.broadcast_url = None
        self.queries = []
        self.seen = {}                       # query name -> last demo tick received (see LiveQuery.fresh)
        self.pending = collections.deque()   # (received at, query name, tick, handler, row)
        self.cond = threading.Condition()

    def set_status(self, phase, message=""):
        self.room.set_status(phase, message)

    def run(self):
        delay = 15
        while not self.stopped.is_set():
            try:
                self.broadcast_url = self.resolve_broadcast()
            except urllib.error.HTTPError as e:
                body = e.read().decode(errors="replace")[:400]
                if e.code == 429:  # spectate quota (6/h per IP without a key): wait exactly as told
                    try:
                        delay = max(15, int(json.loads(body)["error"]["next_request_in"]) + 5)
                    except (ValueError, KeyError, TypeError):
                        delay = 600
                    self.set_status("waiting", f"deadlock-api's spectate limit is used up (6 per hour without an API key). Next try in {delay}s")
                else:
                    self.set_status("waiting", f"No broadcast yet (HTTP {e.code}: {body[:200]}). Retrying in {delay}s")
            except Exception as e:
                self.set_status("waiting", f"Could not reach deadlock-api ({e}). Retrying in {delay}s")
            if self.broadcast_url:
                break
            self.stopped.wait(delay)
            delay = min(max(delay, 15) * 2, 600)
        if self.stopped.is_set():
            return
        self.set_status("connecting", "Connecting to the live broadcast...")
        with self.room.lock:
            for name, *_ in QUERIES:
                self.room.marks.setdefault(name, -1)
            self.seen = dict(self.room.marks)
        threading.Thread(target=self.release, daemon=True, name=f"release-{self.match_id}").start()
        self.queries = [LiveQuery(self, name, sql, getattr(self.room, handler), min_ticks=min_ticks,
                                  seen=None if name in REPLAYED_IN_FULL else self.seen)
                        for name, sql, handler, min_ticks in QUERIES]
        for q in self.queries:
            q.start()

    def deliver(self, qname, tick, handler, row=None):
        with self.cond:
            self.pending.append((time.monotonic(), qname, tick, handler, row))
            self.cond.notify()

    def release(self):
        """Hands queued rows to the Room in arrival order, each once it is as old as the delay."""
        marks = self.room.marks
        while not self.stopped.is_set():
            with self.cond:
                if not self.pending:
                    self.cond.wait(0.5)
                    continue
                at, qname, tick, handler, row = self.pending[0]
                wait = at + self.room.delay_s() - time.monotonic()
                if wait > 0:
                    self.cond.wait(min(wait, 0.5))  # re-read the delay: an operator may change it meanwhile
                    continue
                self.pending.popleft()
            try:
                handler(row) if row is not None else handler()
            except Exception:
                traceback.print_exc()
            if tick >= 0 and qname not in REPLAYED_IN_FULL:
                with self.room.lock:
                    marks[qname] = max(marks[qname], tick)

    def resolve_broadcast(self):
        # Registered (--broadcast or POST /api/rooms/<id>/broadcast), or found before this restart.
        if self.room.broadcast_url:
            return self.room.broadcast_url
        url = None
        # Free endpoint next; it lists broadcasts the API already relays.
        with contextlib.suppress(Exception):
            for item in http_json("/v1/matches/live/urls"):
                if int(item.get("match_id", 0)) == self.match_id and item.get("broadcast_url"):
                    url = item["broadcast_url"]
                    break
        # Spectate (rate limited, cached server-side for 1h).
        if not url:
            url = http_json(f"/v1/matches/{self.match_id}/live/url", timeout=60).get("broadcast_url")
        if url:
            with self.room.lock:
                self.room.broadcast_url = url
                self.room.dirty = True
        return url

    def on_open(self, qname):
        if qname == "structures":
            self.deliver(qname, -1, self.room.on_struct_open)

    def on_end(self, qname):
        """True when the stream is done. An end before any player row means the relay gave up waiting for a
        broadcast that has not started yet (e.g. still in the draft): not the end of the match."""
        if self.seen.get("players", -1) < 0:
            self.set_status("waiting", "The broadcast has not started yet. Retrying in 30s")
            return False
        if qname == "players":
            self.deliver(qname, -1, self.room.on_broadcast_end)
        return True

    def stop(self):
        self.stopped.set()
        with self.cond:
            self.cond.notify_all()
        for q in self.queries:
            q.close()
