"""Room: the live state of one match, shared by everyone watching it, plus the push loop."""

import contextlib
import json
import os
import queue
import threading
import time
import traceback

from . import config, events
from .config import (
    CELL_CENTER,
    CELL_UNITS,
    HEAT_GRID,
    HISTORY_STEP_S,
    IDLE_STOP_S,
    MAP_RADIUS,
    MATCHES_DIR,
    MAX_EVENTS,
    PUSH_INTERVAL_S,
    SAVE_INTERVAL_S,
    TEAMS,
    TICK_RATE,
)
from .deadlock_api import clean_text, http_json, num, u32
from .feed import MatchFeed
from .fields import HISTORY_KEYS, history_values, parse_player

# Saved to data/matches/<match_id>.json, so a restart resumes the match instead of losing what only the
# live streams gave (damage taken, heatmap, events). Keys that JSON turns into strings are listed with int.
SAVED = ("status", "players", "rules", "tick", "history", "events", "event_seq", "pos", "pawn_ctrl",
         "heat", "heat_seq", "structs", "taken", "winner", "marks", "broadcast_url", "pinned",
         "delay")
INT_KEYS = ("pawn_ctrl", "structs")


class Room:
    def __init__(self, match_id):
        self.match_id = match_id
        self.lock = threading.RLock()
        self.save_lock = threading.Lock()
        self.clients = set()
        self.feed = None
        self.last_viewer = time.time()
        self.unsaved = False
        self.saved_at = 0
        self.broadcast_url = None  # from --broadcast, POST /api/rooms/<id>/broadcast or deadlock-api
        self.pinned = False        # registered by an operator: followed with or without viewers until it ends
        self.marks = {}            # query name -> last demo tick handled, so a restart skips the backlog
        #                            the streams replay (else damage, heat and events count twice)
        self.delay = None          # seconds the stats are held back; None = the server's --delay
        # match state
        self.status = {"phase": "idle", "message": ""}
        self.players = {}
        self.rules = {}
        self.tick = 0              # latest server tick (m_nTickBase)
        self.dirty = False
        self.history = []          # [{t, players: {entity: [values of HISTORY_KEYS]}}]
        self.events = []           # [{id, t, type, entity, team, ...}] see events.py
        self.event_seq = 0
        self.pos = {}              # controller entity -> [x, y, alive] (world units)
        self.pawn_ctrl = {}        # pawn entity -> controller entity, to name soul bag and kill events
        self.heat = {}             # controller entity -> {grid cell index: samples}
        self.heat_samples = []     # [[seq, controller, cell]] recent samples, for incremental pushes
        self.heat_seq = 0
        self.heat_pushed = 0
        self.structs = None        # structure entity -> [team, kind, x, y, hp, max hp] while it stands; None = not known yet
        self.struct_list = None    # the list a new structures stream opens with, while it is still arriving
        self.struct_tick = None
        self.taken = {}            # controller entity -> {source: damage taken since we joined}; a source is
        #                            an enemy's controller entity, "structures" or "other"
        self.winner = None

    @property
    def dirty(self):
        return self._dirty

    @dirty.setter
    def dirty(self, value):
        self._dirty = value
        if value:
            self.unsaved = True

    # ---- saving
    def path(self):
        return os.path.join(MATCHES_DIR, f"{self.match_id}.json")

    def save(self):
        with self.save_lock:  # one at a time, so an older state never lands after a newer one
            with self.lock:
                if not self.unsaved:
                    return
                self.unsaved = False
                self.saved_at = time.time()
                body = json.dumps({k: getattr(self, k) for k in SAVED}, separators=(",", ":"))
            os.makedirs(MATCHES_DIR, exist_ok=True)
            tmp = self.path() + ".tmp"
            with open(tmp, "w") as f:
                f.write(body)
            os.replace(tmp, self.path())

    @classmethod
    def load(cls, match_id):
        room = cls(match_id)
        try:
            with open(room.path()) as f:
                saved = json.load(f)
        except FileNotFoundError:
            return room
        for k in SAVED:
            if k in saved:
                setattr(room, k, saved[k])
        for k in INT_KEYS:
            if getattr(room, k):
                setattr(room, k, {int(e): v for e, v in getattr(room, k).items()})
        room.heat = {c: {int(cell): n for cell, n in g.items()} for c, g in room.heat.items()}
        room.heat_pushed = room.heat_seq
        room.unsaved = False
        if room.status["phase"] == "ended" and room.winner is None:
            threading.Thread(target=room._winner_from_metadata, daemon=True).start()
        return room

    # ---- feed lifecycle
    def ensure_feed(self):
        with self.lock:
            self.last_viewer = time.time()
            if self.status["phase"] == "ended":
                return
            if self.feed is None or (self.feed.stopped.is_set()):
                self.feed = MatchFeed(self)
                self.status = {"phase": "connecting", "message": "Looking for the live broadcast..."}
                self.feed.start()

    def restart_feed(self):
        with self.lock:
            if self.feed:
                self.feed.stop()
                self.feed = None
            if self.status["phase"] == "ended":
                return
            if self.clients or self.pinned:
                self.ensure_feed()

    def delay_s(self):
        return config.DELAY_S if self.delay is None else self.delay

    def set_delay(self, seconds):
        with self.lock:
            self.delay = seconds
            self.dirty = True

    def register(self, url, delay=None):
        """An operator gave this match's broadcast: follow it until it ends, viewers or not."""
        with self.lock:
            changed = url != self.broadcast_url
            self.broadcast_url, self.pinned = url, True
            if delay is not None:
                self.delay = delay
            self.dirty = True
        if changed:
            self.restart_feed()
        else:
            self.ensure_feed()

    def maybe_stop_feed(self):
        with self.lock:
            if self.clients:
                self.last_viewer = time.time()
            elif self.pinned and self.status["phase"] != "ended":
                self.ensure_feed()
            elif self.feed and time.time() - self.last_viewer > IDLE_STOP_S:
                self.feed.stop()
                self.feed = None
                self.status = {"phase": "idle", "message": "Paused: no viewers"}

    # ---- upstream callbacks (one per entry in feed.QUERIES)
    def set_status(self, phase, message):
        with self.lock:
            if self.status["phase"] == "ended":
                return
            if phase == "waiting" and self.status["phase"] == "live":
                return
            self.status = {"phase": phase, "message": clean_text(message, 300)}
            self.dirty = True

    def on_player_row(self, r):
        p = parse_player(r)
        if p["team"] not in TEAMS or not p["hero_id"]:
            return  # spectators / empty slots
        with self.lock:
            self.tick = max(self.tick, r.get("tick_base") or 0)
            prev = self.players.get(str(p["entity"]))
            if prev and prev["hero_id"] == p["hero_id"]:
                for kind, extra in events.detect(prev, p):
                    self.add_event(kind, p, **extra)
            self.players[str(p["entity"])] = p
            if self.status["phase"] != "live":
                self.status = {"phase": "live", "message": ""}
            self.record_history()
            self.dirty = True

    def on_rules_row(self, r):
        with self.lock:
            self.rules = {
                "game_state": u32(r.get("game_state")),
                "game_start": num(r.get("game_start")),
                "paused_ticks": num(r.get("paused_ticks")),
                "paused": bool(r.get("paused")),
            }
            win = r.get("winning_team")
            self.dirty = True
        if win in TEAMS:
            self.declare_winner(win)

    def on_pos_row(self, r):
        try:
            x = (num(r.get("cx")) - CELL_CENTER) * CELL_UNITS + num(r.get("vx"))
            y = (num(r.get("cy")) - CELL_CENTER) * CELL_UNITS + num(r.get("vy"))
        except TypeError:
            return
        ctrl = str((u32(r.get("controller")) or 0) & 0x3FFF)
        alive = num(r.get("life"), 1) == 0
        with self.lock:
            if ctrl != "16383":
                self.pawn_ctrl[r.get("entity_index")] = ctrl
            if ctrl not in self.players:
                return  # observers, or a body we cannot tie to a hero yet
            self.pos[ctrl] = [round(x), round(y), alive]
            gt = self.game_time()
            if not alive or gt is None or gt < 0 or self.rules.get("paused"):
                return
            gx = int((x + MAP_RADIUS) / (2 * MAP_RADIUS) * HEAT_GRID)
            gy = int((y + MAP_RADIUS) / (2 * MAP_RADIUS) * HEAT_GRID)
            if not (0 <= gx < HEAT_GRID and 0 <= gy < HEAT_GRID):
                return
            cell = gy * HEAT_GRID + gx
            grid = self.heat.setdefault(ctrl, {})
            grid[cell] = grid.get(cell, 0) + 1
            self.heat_seq += 1
            self.heat_samples.append([self.heat_seq, ctrl, cell])
            del self.heat_samples[:-2000]
            self.dirty = True

    def on_bag_row(self, r):
        with self.lock:
            p = self.players.get(self.pawn_ctrl.get(int(num(r.get("pickup_player")) or 0) & 0x3FFF))
            v = self.players.get(self.pawn_ctrl.get(int(num(r.get("victim_player")) or 0) & 0x3FFF))
            if not p:
                return
            # a teammate picking up their own team's bag keeps the souls from the enemy: "saved"
            self.add_event("bag", p, victim=v["entity"] if v else None, souls=num(r.get("killfeed_gold")),
                           own=bool(v and v["team"] == p["team"]))
            self.dirty = True

    def on_kill_row(self, r):
        with self.lock:
            p = self.players.get(self.pawn_ctrl.get(int(num(r.get("scorer")) or 0) & 0x3FFF))
            v = self.players.get(self.pawn_ctrl.get(int(num(r.get("victim")) or 0) & 0x3FFF))
            if not p:
                return  # no hero credited (troopers, structures, ...)
            self.add_event("kill", p, victim=v["entity"] if v else None, souls=num(r.get("killfeed_gold")))
            self.dirty = True

    def on_struct_open(self):
        with self.lock:
            self.struct_list, self.struct_tick = {}, None

    def on_struct_row(self, r):
        """Guardians, walkers, base guardians, shrines and patrons (see feed.STRUCT_SQL). A new stream
        first lists the ones still standing, which replaces what we knew; later rows are changes."""
        ent, tick = r.get("entity_index"), num(r.get("tick"))
        up = r.get("delta_type") in ("create", "update") and num(r.get("hp")) > 0 and num(r.get("life")) == 0
        entry = None
        if up:
            try:
                x = (num(r.get("cx"), None) - CELL_CENTER) * CELL_UNITS + num(r.get("vx"))
                y = (num(r.get("cy"), None) - CELL_CENTER) * CELL_UNITS + num(r.get("vy"))
            except TypeError:
                return
            if r.get("team") not in TEAMS:
                return
            entry = [r["team"], r.get("kind"), round(x), round(y), num(r.get("hp")), num(r.get("maxhp"))]
        with self.lock:
            opening = self.struct_list is not None
            known = self.struct_list if opening else self.structs
            if known is None:
                return
            changed = known.get(ent) != entry
            if entry:
                known[ent] = entry
            else:
                known.pop(ent, None)
            if opening:
                if self.struct_tick is None:
                    self.struct_tick = tick
                if tick >= self.struct_tick + TICK_RATE:  # a second in: the opening list is complete
                    self.structs, self.struct_list = self.struct_list, None
                    self.dirty = True
            elif changed:
                self.dirty = True

    def on_damage_row(self, r):
        dmg = num(r.get("damage"))
        if dmg <= 0:
            return
        with self.lock:
            victim = self.players.get(self.pawn_ctrl.get(r.get("victim")))
            if not victim:
                return  # not a hero, or a body we cannot tie to a hero yet
            attacker = r.get("attacker")
            by = self.players.get(self.pawn_ctrl.get(attacker))
            if by and by["team"] != victim["team"]:
                source = str(by["entity"])
            elif not by and (attacker in (self.structs or {}) or attacker in (self.struct_list or {})):
                source = "structures"
            else:
                source = "other"  # troopers, neutrals, self-inflicted
            row = self.taken.setdefault(str(victim["entity"]), {})
            row[source] = row.get(source, 0) + dmg
            self.dirty = True

    def on_gameover_row(self, r):
        if r.get("winning_team") in TEAMS:
            self.declare_winner(r["winning_team"])

    def on_broadcast_end(self):
        with self.lock:
            self.status = {"phase": "ended", "message": "Broadcast finished"}
            self.dirty = True
        self.save()
        if self.winner is None:
            threading.Thread(target=self._winner_from_metadata, daemon=True).start()

    # ---- winner
    def _winner_from_metadata(self):
        for wait in (30, 120, 600):
            time.sleep(wait)
            with contextlib.suppress(Exception):
                meta = http_json(f"/v1/matches/{self.match_id}/metadata")
                info = meta.get("match_info", meta)
                w = info.get("winning_team")
                if isinstance(w, str):
                    w = {"Team0": 2, "Team1": 3, "k_ECitadelLobbyTeam_Team0": 2,
                         "k_ECitadelLobbyTeam_Team1": 3}.get(w)
                elif isinstance(w, int) and w in (0, 1):
                    w += 2
                if w in TEAMS:
                    self.declare_winner(w)
                    return

    def declare_winner(self, team):
        with self.lock:
            if self.winner is not None:
                return
            self.winner = team
            self.dirty = True
        self.save()

    # ---- events and history
    def add_event(self, kind, p, **extra):
        self.event_seq += 1
        gt = self.game_time()
        self.events.append({"id": self.event_seq, "t": round(gt, 1) if gt is not None else None,
                            "type": kind, "entity": p["entity"], "team": p["team"], **extra})
        del self.events[:-MAX_EVENTS]

    def game_time(self):
        if not self.rules or not self.tick:
            return None
        return (self.tick - self.rules.get("paused_ticks", 0)) / TICK_RATE - self.rules.get("game_start", 0)

    def record_history(self):
        """Called with the lock held after each player row."""
        gt = self.game_time()
        if gt is None or gt < 0 or self.rules.get("paused"):
            return
        step = int(gt // HISTORY_STEP_S) * HISTORY_STEP_S
        if self.history and self.history[-1]["t"] >= step:
            last = self.history[-1]
            if last["t"] != step:
                return
        else:
            last = {"t": step, "players": {}}
            self.history.append(last)
        for e, p in self.players.items():
            last["players"][e] = history_values(p)

    # ---- snapshots
    def snapshot(self, full=False):
        """Full on connect (all history and events), then only the recent tail every second."""
        with self.lock:
            if not full:
                self.dirty = False
            snap = {
                "match_id": self.match_id,
                "status": self.status,
                "tick": self.tick,
                "server_time": self.tick / TICK_RATE if self.tick else None,
                "game_time": self.game_time(),
                "paused": self.rules.get("paused", False),
                "winner": self.winner,
                "delay": self.delay_s(),
                "players": sorted(self.players.values(), key=lambda p: (p["team"], p["slot"] or 0)),
                "history": self.history if full else self.history[-2:],
                "history_full": full,
                "history_fields": HISTORY_KEYS,   # names for the values in each history entry
                "history_step": HISTORY_STEP_S,
                "events": self.events if full else self.events[-30:],
                "pos": self.pos,
                "structures": None if self.structs is None else list(self.structs.values()),
                "damage_taken": self.taken,
                "heat_grid": HEAT_GRID,
                "map_radius": MAP_RADIUS,
            }
            if full:   # whole grids; the client then applies samples with a higher seq
                snap["heat"] = {c: {str(k): v for k, v in g.items()} for c, g in self.heat.items()}
                snap["heat_seq"] = self.heat_seq
            else:
                snap["heat_add"] = [s for s in self.heat_samples if s[0] > self.heat_pushed]
                self.heat_pushed = self.heat_seq
            # detach from live structures before it is serialised outside the lock
            return json.loads(json.dumps(snap))

    def broadcast(self, event, data):
        msg = f"event: {event}\ndata: {json.dumps(data, separators=(',', ':'))}\n\n".encode()
        with self.lock:
            clients = list(self.clients)
        for q in clients:
            try:
                q.put_nowait(msg)
            except queue.Full:
                pass


ROOMS = {}  # match_id -> Room, shared by every viewer of that match
ROOMS_LOCK = threading.Lock()


def get_room(match_id):
    """The match's room, loaded from its saved state (if any) the first time it is asked for."""
    with ROOMS_LOCK:
        room = ROOMS.get(match_id)
        if room is None:
            room = ROOMS[match_id] = Room.load(match_id)
        room.last_viewer = time.time()  # keeps evict() off it while the caller joins or registers
    return room


def resume_pinned():
    """At startup: follow again the registered matches that had not ended."""
    if not os.path.isdir(MATCHES_DIR):
        return
    for name in os.listdir(MATCHES_DIR):
        mid = name.removesuffix(".json")
        if not (name.endswith(".json") and mid.isdigit()):
            continue
        try:
            with open(os.path.join(MATCHES_DIR, name)) as f:
                saved = json.load(f)
        except (OSError, ValueError):
            continue
        if saved.get("pinned") and saved.get("status", {}).get("phase") != "ended":
            get_room(int(mid)).ensure_feed()


def playing():
    """Matches this server follows right now, for the "Currently playing" list."""
    with ROOMS_LOCK:
        rooms = list(ROOMS.values())
    out = []
    for room in rooms:
        with room.lock:
            if room.feed is None or room.status["phase"] == "ended":
                continue
            out.append({"match_id": room.match_id, "phase": room.status["phase"], "game_time": room.game_time(),
                        "viewers": len(room.clients), "pinned": room.pinned, "delay": room.delay_s(),
                        "heroes": {t: [p["hero_id"] for p in room.players.values() if p["team"] == t]
                                   for t in TEAMS}})
    return sorted(out, key=lambda r: (not r["pinned"], -r["viewers"], r["match_id"]))


def save_all():
    with ROOMS_LOCK:
        rooms = list(ROOMS.values())
    for room in rooms:
        try:
            room.save()
        except Exception:
            traceback.print_exc()


def evict(room):
    """Drop a room nobody watches and nothing feeds, once saved; it reloads from disk when asked for."""
    with room.lock:
        if room.clients or time.time() - room.last_viewer <= IDLE_STOP_S:
            return
        if room.feed and room.status["phase"] != "ended":
            return
        feed, room.feed = room.feed, None
    if feed:
        feed.stop()
    room.save()
    with ROOMS_LOCK:
        if ROOMS.get(room.match_id) is room and not room.clients and time.time() - room.last_viewer > IDLE_STOP_S:
            del ROOMS[room.match_id]


def pusher():
    """Pushes match state to browsers at most once a second; stops idle feeds, saves and evicts rooms."""
    while True:
        time.sleep(PUSH_INTERVAL_S)
        with ROOMS_LOCK:
            rooms = list(ROOMS.values())
        for room in rooms:
            try:
                room.maybe_stop_feed()
                if room.unsaved and time.time() - room.saved_at >= SAVE_INTERVAL_S:
                    room.save()
                if room.clients and room.dirty:
                    room.broadcast("match", room.snapshot())
                elif not room.clients:
                    evict(room)
            except Exception:
                traceback.print_exc()
